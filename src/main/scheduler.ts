import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Activity, EngineEvent, EngineJob, EngineResult, FileEvent, Lost, Run, StopReason, Task, Topic } from '../shared/types'
import type { Settings } from './db'
import type { Engine } from './engine'
import type { Library } from './library'
import type { Older } from './older'
import type { People } from './people'

const WEEK = 7 * 86400
/** Küçük gruplar, tarama sırasında eklenen kişinin en çok bir dakika kadar beklemesini sağlar. */
const TYPE_BATCH = 5
const BATCH = 3
const TRAY_AGE = 10 * 60
const NETWORK_WAIT = 15 * 60
/** "Şimdi tara" bu kadar yakında bakılmış paylaşımları yinelemez. Elle taramada her basış kullanıcının isteği olduğu için süre kısadır. */
const POSTS_FRESH = 6 * 3600
const POSTS_FRESH_MANUAL = 3600
/** Eski paylaşımlar her işte bu kadar sayfa ister; araya hikâye taraması girebilir. */
const OLDER_PAGES = 3
/** Hesabı yormamak için eski paylaşımlara saatte en çok bu kadar sayfa (720 paylaşım). */
const OLDER_HOURLY = 60
const BROWSE_PAGES = 2

export interface SchedulerDeps {
  engine: Pick<Engine, 'run'>
  db: DatabaseSync
  settings: Settings
  people: People
  library: Library
  older: Older
  now: () => number
  account: () => Promise<string | null>
  root: () => string
  archive: string
  onChange: (...topics: Topic[]) => void
  onFile?: (event: FileEvent) => void
  onPeople?: () => void
  /** Seçim penceresine gelen paylaşımın önizlemesi getirilsin. */
  onPreview?: (person: string, media: string, url: string | null) => void
  /** Seçili kişiler takip listesinden düştü; artık taranmıyorlar. */
  onLost?: (people: Lost[]) => void
}

/**
 * Sıradaki işi seçer ve tek tek yürütür. Kullanıcı seçimini onaylamadan içerik
 * indiren hiçbir iş başlamaz; engel yanıtında "resume" çağrılana kadar durur.
 *
 * Elle taramada (storyHours = 0) yalnızca kullanıcının başlattığı işler çalışır.
 * İstekler bilerek kaydedilmez: uygulama yeniden açılınca hiçbir tarama sürmez.
 */
export class Scheduler {
  activity: Activity | null = null
  private running: Promise<void> | null = null
  private again = false
  private retryAt = 0
  private closed = false
  /** Süren işin geçmişe yazılmış dosya sayısı. */
  private recorded = 0
  private current: { abort: AbortController; mode: EngineJob['mode']; people: Set<string> } | null = null
  /** Kimde hikâye olduğunun listesi; arka arkaya kişi eklenince yeniden istenmez. */
  private tray: { at: number; latest: Map<string, number | null> } | null = null

  /** Kullanıcının baktığı eski paylaşım listesi. Sayfa sayısı sıfırsa yalnızca paylaşım sayısı öğrenilir. */
  private browsing: { id: string; pages: number } | null = null
  private browseError: { id: string; reason: StopReason } | null = null
  /** Eski paylaşımların saatlik sayfa sınırı. */
  private hour = { from: 0, pages: 0 }

  /** Elle taramada istenen ve henüz bitmeyen tarama. */
  private asked: { stories: boolean } | null = null
  /** Takip listesini kullanıcı istedi. */
  private listAsked = false
  /** Liste bu oturumda alındı; yeni gelenlerin türleri de okunur. */
  private typing = false

  constructor(private readonly d: SchedulerDeps) {
    this.dropPause()
  }

  private get manual() {
    return this.d.settings.get('storyHours') === 0
  }

  /** Elle taramada bekletilecek bir tarama yoktur; duraklatma yalnızca sıradaki eski paylaşımlar için anlamlıdır. */
  private dropPause() {
    if (this.manual && this.d.settings.get('paused') && !this.d.older.pending()) this.d.settings.set('paused', false)
  }

  /** Bekleyen işleri bitene kadar yürütür. Çalışırken gelen çağrı kaybolmaz, sıra yeniden okunur. */
  tick(): Promise<void> {
    this.again = true
    this.running ??= this.loop().finally(() => (this.running = null))
    return this.running
  }

  private async loop() {
    while (this.again) {
      this.again = false
      for (let task = await this.next(); task; task = await this.next()) {
        if (this.activity?.task !== task) {
          this.activity = { task, done: 0, total: this.total(task), files: 0 }
          this.recorded = 0
        }
        this.d.onChange('state')
        const result = await this.perform(task).catch((error): EngineResult => {
          console.error(error)
          return { ok: false, reason: 'crash', message: String(error) }
        })
        this.record(task, result)
        if (result.ok || result.reason === 'cancelled') continue
        if (result.reason === 'network') this.retryAt = this.d.now() + NETWORK_WAIT
        else this.d.settings.set('halt', { reason: result.reason, at: this.d.now() })
      }
      this.activity = null
      this.d.onChange('state')
    }
  }

  async next(): Promise<Task | null> {
    const { settings, people, now } = this.d
    if (this.closed || settings.get('paused') || settings.get('halt') || now() < this.retryAt) return null
    const account = await this.d.account()
    if (!account) return null
    if (settings.get('account') !== account) {
      if (settings.get('account') !== null) people.accountChanged()
      settings.set('account', account)
      settings.set('peopleAt', null)
      this.listAsked = true
    }
    const confirmed = settings.get('confirmedAt') !== null
    const scanning = !this.manual || this.asked !== null
    // Kullanıcı ekranda bekliyor.
    if (this.browsing && confirmed) return 'browse'
    if ((scanning || this.listAsked || !confirmed) && now() - (settings.get('peopleAt') ?? 0) >= WEEK) return 'people'
    if (confirmed) {
      if (scanning) {
        if (this.storiesDue() || people.storyDue()) return 'stories'
        if (people.postTargets(1).length) return 'posts'
        this.asked = null
      }
      if (!this.olderResumesAt() && this.d.older.pending()) return 'older'
    }
    return (!this.manual || this.typing || !confirmed) && people.untyped(1).length ? 'types' : null
  }

  private storiesDue(): boolean {
    const { settings, people, now } = this.d
    if (!people.counts().stories) return false
    if (this.manual) return this.asked?.stories === true
    return now() - (settings.get('storiesAt') ?? 0) >= settings.get('storyHours') * 3600
  }

  /** Saatlik sınır dolduysa eski paylaşımların süreceği an. */
  olderResumesAt(): number | null {
    const until = this.hour.from + 3600
    return this.hour.pages >= OLDER_HOURLY && this.d.now() < until ? until : null
  }

  private spend() {
    if (this.d.now() - this.hour.from >= 3600) this.hour = { from: this.d.now(), pages: 0 }
    this.hour.pages++
  }

  /** Eski paylaşım listesini ister. Kullanıcı istediği için ağ beklemesi atlanır. */
  browse(id: string, pages = BROWSE_PAGES) {
    if (this.browsing?.id === id && this.browsing.pages >= pages) return
    this.browsing = { id, pages }
    this.browseError = null
    this.retryAt = 0
    this.d.onChange('older')
    this.wake()
  }

  /** Pencere kapandı; başlamamış istek düşer, süren sayfa biter. */
  endBrowse() {
    this.browsing = null
    this.d.onChange('older')
  }

  isBrowsing = (id: string) => this.browsing?.id === id
  browseFailure = (id: string) => (this.browseError?.id === id ? this.browseError.reason : null)

  /** Kişinin eski paylaşımları bırakıldı; iniyorsa hemen kesilir. */
  olderStopped(id: string) {
    if (this.current?.mode === 'older' && this.current.people.has(id)) this.stop()
    this.d.onChange('older')
    this.wake()
  }

  nextAt(): number | null {
    const { settings, people, now } = this.d
    if (settings.get('confirmedAt') === null || settings.get('paused') || settings.get('halt')) return null
    const older = this.d.older.pending() ? this.olderResumesAt() ?? now() : Infinity
    const stories = people.counts().stories ? (settings.get('storiesAt') ?? 0) + settings.get('storyHours') * 3600 : Infinity
    const scan = this.manual ? (this.asked ? now() : Infinity) : Math.min(stories, people.nextPostsAt() ?? Infinity)
    const at = Math.max(Math.min(scan, older), this.retryAt)
    return Number.isFinite(at) ? at : null
  }

  lastScanAt(): number | null {
    const row = this.d.db.prepare(`SELECT max(at) AS at FROM runs WHERE task IN ('stories', 'posts') AND result = 'ok'`).get()
    return (row as { at: number | null }).at
  }

  /** Elle taramada durdurulan iş bırakılır; "Devam et" yalnızca sıradaki eski paylaşımları bekletir. */
  pause(paused: boolean) {
    this.d.settings.set('paused', paused)
    if (paused) {
      if (this.manual) this.forget()
      this.dropPause()
      this.stop()
    }
    this.wake()
  }

  /** Kullanıcının elle başlattığı ve bitmeyen işler artık sürmez. */
  forget() {
    this.asked = null
    this.listAsked = false
    this.typing = false
  }

  /** Tarama aralığı; sıfır elle taramadır. O an süren tarama yarıda kalmaz. */
  setStoryHours(hours: number) {
    const task = this.activity?.task
    const running = !this.manual && (task === 'stories' || task === 'posts') ? { stories: this.storiesDue() } : null
    this.d.settings.set('storyHours', hours)
    this.asked = hours === 0 ? this.asked ?? running : null
    this.dropPause()
    this.wake()
  }

  /** Kullanıcı engeli gördü ve devam etmek istiyor. */
  resume() {
    this.d.settings.set('halt', null)
    this.retryAt = 0
    this.wake()
  }

  scanNow() {
    if (this.manual) this.asked = { stories: true }
    else this.d.settings.set('storiesAt', null)
    this.d.people.makePostsDue(this.manual ? POSTS_FRESH_MANUAL : POSTS_FRESH)
    this.retryAt = 0
    this.tray = null
    this.wake()
  }

  refreshPeople() {
    this.d.settings.set('peopleAt', null)
    this.listAsked = true
    this.wake()
  }

  /**
   * Kapatılan kişi o anki grupta bekliyor ya da iniyorsa iş hemen kesilir; geri kalanlar
   * kaldığı yerden sürer. Açılan kişi sıradaki grubun başına geçer.
   */
  selectionChanged(ids: string[]) {
    const job = this.current
    if (job && (job.mode === 'stories' || job.mode === 'posts')) {
      const { mode, people } = job
      if (ids.some((id) => people.has(id) && !this.d.people.wants(id, mode))) this.stop()
    }
    this.wake()
  }

  stop() {
    this.current?.abort.abort()
  }

  /** Uygulama kapanıyor: süren iş kesilir, yenisi başlamaz. Motorun durması beklenmediği için inenler hemen yazılır. */
  close() {
    this.closed = true
    this.stop()
    if (this.activity) this.record(this.activity.task, { ok: false, reason: 'cancelled', message: '' })
  }

  wake() {
    this.d.onChange('state')
    void this.tick()
  }

  runs(): Run[] {
    return this.d.db.prepare('SELECT task, at, files, result FROM runs ORDER BY rowid DESC LIMIT 8').all() as unknown as Run[]
  }

  private total(task: Task): number | null {
    return task === 'types' ? this.d.people.untyped().length : null
  }

  private perform(task: Task): Promise<EngineResult> {
    if (task === 'people') return this.loadPeople()
    if (task === 'types') return this.loadTypes()
    if (task === 'stories') return this.loadStories()
    if (task === 'browse') return this.loadBrowse()
    if (task === 'older') return this.loadOlder()
    return this.loadPosts()
  }

  private async run(job: Parameters<Engine['run']>[0], onEvent: (event: EngineEvent) => void): Promise<EngineResult> {
    const abort = new AbortController()
    const current = (this.current = { abort, mode: job.mode, people: new Set(job.people?.map((p) => p.id)) })
    try {
      const result = await this.d.engine.run(job, (event) => {
        if (event.t === 'end') current.people.delete(event.person)
        onEvent(event)
      }, abort.signal)
      if (!result.ok && result.reason === 'cancelled' && (job.mode === 'stories' || job.mode === 'posts' || job.mode === 'older'))
        await this.clearPartials(job.mode, job.people ?? [])
      return result
    } finally {
      this.current = null
    }
  }

  /** Çıkarılan kişinin yarım kalan indirmesi klasöründe durmasın. Seçili kalanlarınki kaldığı yerden sürer. */
  private async clearPartials(mode: 'stories' | 'posts' | 'older', targets: { id: string; folder?: string }[]) {
    for (const { id, folder } of targets) {
      if (!folder || (mode === 'older' ? this.d.older.wants(id) : this.d.people.wants(id, mode))) continue
      const dir = join(this.d.root(), folder, mode === 'stories' ? 'hikayeler' : 'paylasimlar')
      const files = await readdir(dir, { recursive: true }).catch(() => [])
      for (const file of files) if (file.endsWith('.part')) await rm(join(dir, file), { force: true }).catch(() => undefined)
    }
  }

  private step(...topics: Topic[]) {
    this.activity!.done++
    this.d.onChange('state', ...topics)
  }

  private async loadPeople(): Promise<EngineResult> {
    const seen = new Set<string>()
    const result = await this.run({ mode: 'following' }, (event) => {
      if (event.t !== 'user') return
      if (seen.has(event.user.id)) return
      this.d.people.saveFollowee(event.user, seen.size)
      seen.add(event.user.id)
      this.step('people')
      if (seen.size % 12 === 0) this.d.onPeople?.()
    })
    if (result.ok) {
      const lost = this.d.people.finishFollowees(seen)
      if (lost.length) this.d.onLost?.(lost)
      this.d.settings.set('peopleAt', this.d.now())
      this.listAsked = false
      this.typing = true
      this.d.onChange('people')
    }
    this.d.onPeople?.()
    return result
  }

  private async loadTypes(): Promise<EngineResult> {
    const ids = this.d.people.untyped(TYPE_BATCH)
    const result = await this.run({ mode: 'info', people: ids.map((id) => ({ id })) }, (event) => {
      if (event.t === 'user') this.d.people.saveType(event.user)
      else if (event.t === 'missing') this.d.people.markTyped(event.person)
      else return
      this.step('people')
    })
    // Yanıtı gelmeyen kişi aynı işi sonsuza dek tekrarlatmasın.
    if (result.ok) {
      const left = new Set(this.d.people.untyped())
      for (const id of ids) if (left.has(id)) this.d.people.markTyped(id)
    }
    return result
  }

  /** Her grupta hedefler yeniden seçilir; böylece tarama sürerken eklenen ve çıkarılan kişiler hemen dikkate alınır. */
  private async loadStories(): Promise<EngineResult> {
    const { people, settings, now } = this.d
    const everyone = this.storiesDue()
    if (!this.tray || now() - this.tray.at >= TRAY_AGE) {
      const latest = new Map<string, number | null>()
      const listed = await this.run({ mode: 'tray' }, (event) => {
        if (event.t === 'tray') latest.set(event.person, event.latest)
      })
      if (!listed.ok) return listed
      this.tray = { at: now(), latest }
    }
    const { latest } = this.tray
    const tried = new Set<string>()
    for (;;) {
      const left = people.storyTargets(latest, !everyone).filter((t) => !tried.has(t.id))
      this.activity!.total = this.activity!.done + left.length
      this.d.onChange('state')
      if (!left.length) break
      const batch = left.slice(0, BATCH)
      const until = new Map(batch.map((t) => [t.id, t.latest]))
      const result = await this.run({ mode: 'stories', people: batch, ...this.place() }, (event) => {
        this.keep(event)
        if (event.t !== 'end') return
        if (event.complete) people.storiesSaved(event.person, until.get(event.person) ?? 0)
        this.step('library', 'people')
      })
      if (!result.ok) return result
      for (const { id } of batch) tried.add(id)
      // Uzun taramada bile seçim penceresini açan kullanıcı en çok bir grup bekler.
      if (this.browsing) {
        const listed = await this.loadBrowse()
        if (!listed.ok && listed.reason !== 'cancelled') return listed
        if (settings.get('paused')) return { ok: false, reason: 'cancelled', message: '' }
      }
    }
    people.storiesChecked()
    if (everyone) settings.set('storiesAt', now())
    if (everyone && this.asked) this.asked.stories = false
    this.d.onChange('people')
    return { ok: true }
  }

  private async loadPosts(): Promise<EngineResult> {
    const { people } = this.d
    const targets = people.postTargets(BATCH)
    this.activity!.total = this.activity!.done + people.countPostTargets()
    const left = new Set(targets.map((t) => t.id))
    const result = await this.run({ mode: 'posts', people: targets, ...this.place() }, (event) => {
      this.keep(event)
      if (event.t !== 'end') return
      left.delete(event.person)
      people.postsSaved(event.person, event.complete)
      this.step('library', 'people')
    })
    if (result.ok) for (const id of left) people.postsSaved(id, false)
    return result
  }

  private async loadBrowse(): Promise<EngineResult> {
    const { older, people } = this.d
    const asked = this.browsing!
    const { id, pages } = asked
    const result = await this.run({ mode: 'browse', people: [{ id, cursor: older.listCursor(id) }], pages }, (event) => {
      if (event.t === 'user') people.saveType(event.user)
      else if (event.t === 'older') {
        older.listed(event)
        this.d.onPreview?.(id, event.media, event.preview)
        if (this.activity!.task === 'browse') this.step('older')
      } else if (event.t === 'page') older.listTurned(id, event.next)
      else if (event.t === 'missing') this.browseError = { id, reason: 'blocked' }
      else return
      this.d.onChange('older')
    })
    // Hata da olsa istek düşer; pencere yeniden denemeyi kullanıcıya bırakır.
    if (this.browsing === asked) this.browsing = null
    if (!result.ok && result.reason !== 'cancelled') this.browseError = { id, reason: result.reason }
    this.d.onChange('older')
    return result
  }

  private async loadOlder(): Promise<EngineResult> {
    const { older } = this.d
    const targets = older.next()!
    let moved = false
    const result = await this.run({ mode: 'older', people: targets, pages: OLDER_PAGES, ...this.place() }, (event) => {
      this.keep(event)
      if (event.t === 'post') return this.step('older')
      if (event.t === 'page') older.turned(event)
      else if (event.t === 'picked') older.picked(event)
      else if (event.t === 'missing') older.giveUp(event.person)
      else return
      moved = true
      this.spend()
      this.d.onChange('older', 'people')
    })
    if (result.ok && !moved) older.giveUp(targets[0].id)
    this.d.onChange('older')
    return result
  }

  private place = () => ({ root: this.d.root(), archive: this.d.archive })

  private keep(event: EngineEvent) {
    if (event.t !== 'file') return
    if (this.d.library.add(event)) {
      this.activity!.files++
      this.d.onFile?.(event)
      this.d.onChange('library', 'state')
    }
  }

  private record(task: Task, result: EngineResult) {
    const files = this.activity!.files - this.recorded
    this.recorded = this.activity!.files
    const outcome: 'ok' | StopReason = result.ok ? 'ok' : result.reason
    // Kesilen iş yalnızca dosya indirdiyse kayda değer.
    if ((outcome === 'cancelled' && !files) || (outcome === 'ok' && (task === 'types' || task === 'browse'))) return
    const { db, now } = this.d
    const last = db.prepare('SELECT rowid AS id, task, at, result FROM runs ORDER BY rowid DESC LIMIT 1').get() as
      | { id: number; task: Task; at: number; result: string }
      | undefined
    // Paylaşımlar gruplar hâlinde taranır; art arda gelen gruplar tek satır olsun.
    const joins = outcome === 'ok' || outcome === 'cancelled'
    if (last && joins && last.task === task && last.result === outcome && now() - last.at < 1800)
      db.prepare('UPDATE runs SET files = files + ?, at = ? WHERE rowid = ?').run(files, now(), last.id)
    else db.prepare('INSERT INTO runs VALUES (?, ?, ?, ?)').run(task, now(), files, outcome)
    db.prepare('DELETE FROM runs WHERE rowid <= (SELECT max(rowid) FROM runs) - 50').run()
  }
}
