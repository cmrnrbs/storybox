import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, Settings } from '../src/main/db'
import { newer } from '../src/main/engine-update'
import { Library } from '../src/main/library'
import { Older } from '../src/main/older'
import { folderName, People, startOfDay } from '../src/main/people'
import { parseRange } from '../src/main/range'
import { Scheduler } from '../src/main/scheduler'
import { SORTS } from '../src/renderer/src/sort'
import { nameList } from '../src/shared/names'
import type { EngineEvent, EngineJob, EngineResult, IgUser, StopReason } from '../src/shared/types'

const DAY = 86400
const START = Math.floor(new Date(2026, 11, 28, 14, 0).getTime() / 1000)

const FOLLOWEES: IgUser[] = [
  { id: '1', username: 'gizli', is_private: true },
  { id: '2', username: 'kisisel', is_private: false },
  { id: '3', username: 'uretici', is_private: false },
  { id: '4', username: 'dukkan', is_private: false }
]
const TYPES: Record<string, Partial<IgUser>> = {
  '2': { account_type: 1, is_business: false },
  '3': { account_type: 3, is_business: false },
  '4': { account_type: 2, is_business: true }
}

class FakeEngine {
  jobs: EngineJob[] = []
  followees = FOLLOWEES
  tray: [string, number][] = []
  incomplete = new Set<string>()
  stop: { mode: EngineJob['mode']; reason: StopReason } | null = null
  hold: ((job: EngineJob) => Promise<void>) | null = null
  /** Bir kişi bitip sıradakine geçilirken çalışır. */
  between: ((job: EngineJob, id: string) => void) | null = null
  /** Eski paylaşımlar sayfa sayfa; ikinci sayfanın imleci "c1". */
  pages: string[][] = []
  broken = new Set<string>()
  constructor(private readonly dir: string, private readonly now: () => number) {}

  modes = () => this.jobs.map((j) => j.mode)
  downloads = () => this.jobs.filter((j) => j.mode === 'stories' || j.mode === 'posts')

  run = async (job: EngineJob, emit: (e: EngineEvent) => void, signal?: AbortSignal): Promise<EngineResult> => {
    this.jobs.push(job)
    await this.hold?.(job)
    if (signal?.aborted) return { ok: false, reason: 'cancelled', message: '' }
    if (this.stop?.mode === job.mode) return { ok: false, reason: this.stop.reason, message: '' }
    if (job.mode === 'following') for (const user of this.followees) emit({ t: 'user', user })
    if (job.mode === 'tray') for (const [person, latest] of this.tray) emit({ t: 'tray', person, latest })
    if (job.mode === 'browse' || job.mode === 'older') return this.old(job, emit, signal)
    for (const { id } of job.people ?? []) {
      if (job.mode === 'info') emit({ t: 'user', user: { id, ...TYPES[id] } })
      if (job.mode !== 'stories' && job.mode !== 'posts') continue
      const kind = job.mode === 'stories' ? 'story' : 'post'
      const path = join(this.dir, `${kind}-${id}.jpg`)
      writeFileSync(path, 'x')
      emit({
        t: 'file', person: id, kind, fresh: true, post: `P${id}`, media: `${kind}${id}`, num: 1, count: 1, path, date: this.now(),
        video: false, width: 1, height: 1, caption: '', author: null, url: null
      })
      emit({ t: 'end', person: id, kind, complete: !this.incomplete.has(id) })
      this.between?.(job, id)
      if (signal?.aborted) return { ok: false, reason: 'cancelled', message: '' }
    }
    return { ok: true }
  }

  private old = (job: EngineJob, emit: (e: EngineEvent) => void, signal?: AbortSignal): EngineResult => {
    const date = (post: string) => this.now() - DAY * (10 + this.pages.flat().indexOf(post))
    const file = (id: string, post: string) => {
      const path = join(this.dir, `${post}.jpg`)
      writeFileSync(path, 'x')
      emit({
        t: 'file', person: id, kind: 'post', fresh: true, post, media: `m${post}`, num: 1, count: 1, path, date: date(post),
        video: false, width: 1, height: 1, caption: '', author: null, url: null
      })
    }
    if (job.mode === 'browse') emit({ t: 'user', user: { id: job.people![0].id, media_count: this.pages.flat().length } })
    for (const { id, cursor, posts } of job.people!) {
      if (posts) {
        const has = (p: string) => this.pages.flat().includes(p)
        const got = posts.map((p) => p.post).filter((p) => has(p) && !this.broken.has(p))
        for (const post of got) file(id, post)
        emit({ t: 'picked', person: id, got, failed: posts.map((p) => p.post).filter((p) => this.broken.has(p)), gone: posts.map((p) => p.post).filter((p) => !has(p)) })
        continue
      }
      const from = Number(cursor?.slice(1) ?? 0)
      for (let i = from; i < Math.min(from + job.pages!, this.pages.length); i++) {
        const start = i ? `c${i}` : null
        for (const post of this.pages[i]) {
          if (job.mode === 'older' && !this.broken.has(post)) file(id, post)
          if (job.mode === 'browse')
            emit({ t: 'older', person: id, post, media: `m${post}`, page: start, date: date(post), count: 1, video: false, pinned: false, caption: '', url: '', preview: null })
        }
        const failed = job.mode === 'older' ? this.pages[i].filter((p) => this.broken.has(p)).map((post) => ({ post, date: date(post) })) : []
        emit({ t: 'page', person: id, start, next: i + 1 < this.pages.length ? `c${i + 1}` : null, failed })
        this.between?.(job, id)
        if (signal?.aborted) return { ok: false, reason: 'cancelled', message: '' }
      }
    }
    return { ok: true }
  }
}

let dir: string
let time: number
let account: string | null
let engine: FakeEngine
let settings: Settings
let people: People
let library: Library
let older: Older
let scheduler: Scheduler
/** Uygulama kapanıp yeniden açılmış gibi yeni bir zamanlayıcı kurar. */
let reopen: () => Scheduler
let lost: string[][]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ani-'))
  time = START
  account = '99'
  lost = []
  const now = () => time
  const db = openDatabase(':memory:')
  settings = new Settings(db)
  people = new People(db, settings, now)
  library = new Library(db, now)
  older = new Older(db, people, now)
  // Aralıklı tarama; elle tarama aşağıda ayrıca denenir.
  settings.set('storyHours', 8)
  engine = new FakeEngine(dir, now)
  reopen = () => new Scheduler({
    engine, db, settings, people, library, older, now, account: async () => account, root: () => dir, archive: 'a', onChange: () => {},
    onLost: (list) => lost.push(list.map((p) => p.username))
  })
  scheduler = reopen()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const chosen = () => people.list().filter((p) => p.stories || p.posts).map((p) => p.username)

describe('Kişi seçimi', () => {
  it('kişiseli açık, işletmeyi kapalı, içerik üreticiyi kararsız önerir', async () => {
    await scheduler.tick()
    expect(Object.fromEntries(people.list().map((p) => [p.username, [p.kind, p.stories]]))).toEqual({
      gizli: ['personal', true], kisisel: ['personal', true], uretici: ['creator', false], dukkan: ['business', false]
    })
  })

  it('onaydan önce hiçbir içerik indirmez, onaydan sonra yalnızca seçilenleri indirir', async () => {
    engine.tray = [['1', time], ['2', time], ['3', time], ['4', time]]
    await scheduler.tick()
    scheduler.scanNow()
    await scheduler.tick()
    expect(engine.downloads()).toEqual([])

    people.select(['1'], { stories: false, posts: false })
    people.select(['3'], { stories: true })
    people.confirm()
    await scheduler.tick()
    const got = (mode: string) => engine.jobs.filter((j) => j.mode === mode).flatMap((j) => j.people!.map((p) => p.id)).sort()
    expect(got('stories')).toEqual(['2', '3'])
    expect(got('posts')).toEqual(['2'])
  })

  it('kullanıcının seçimini tür bilgisi ve liste yenilemesi değiştirmez', async () => {
    engine.followees.forEach((u, i) => people.saveFollowee(u, i))
    people.select(['2'], { stories: false, posts: false })
    people.select(['4'], { stories: true, posts: true })
    await scheduler.tick()
    people.confirm()
    scheduler.refreshPeople()
    await scheduler.tick()
    expect(chosen()).toEqual(['gizli', 'dukkan'])
  })

  it('tek anahtarı değiştirmek önerilen diğer anahtarı korur', () => {
    people.saveFollowee(FOLLOWEES[0], 0)
    people.select(['1'], { stories: false })
    expect(people.get('1')).toMatchObject({ stories: false, posts: true })
  })

  it('onaydan sonra gelen yeni kişi kapalıdır, takibi bırakılan iki yenileme sonra taranmaz ama arşivi kalır', async () => {
    await scheduler.tick()
    people.confirm()
    await scheduler.tick()
    engine.followees = [...FOLLOWEES.slice(1), { id: '5', username: 'yeni', is_private: true }]
    engine.jobs = []
    time += 2 * DAY
    engine.tray = [['1', time], ['5', time]]
    scheduler.refreshPeople()
    await scheduler.tick()
    expect(people.get('5')).toMatchObject({ stories: false, posts: false, isNew: true, suggested: true })
    const downloaded = () => engine.downloads().flatMap((j) => j.people!.map((p) => p.id))
    expect(people.get('1')).toMatchObject({ following: true })
    expect(new Set(downloaded())).toEqual(new Set(['1', '2']))

    engine.jobs = []
    time += 2 * DAY
    engine.tray = [['1', time], ['5', time]]
    scheduler.refreshPeople()
    await scheduler.tick()
    expect(people.get('1')).toMatchObject({ following: false, files: 2 })
    expect(downloaded()).toEqual(['2'])
  })

  const refresh = async (followees: IgUser[]) => {
    engine.followees = followees
    scheduler.refreshPeople()
    await scheduler.tick()
  }

  it('listede bir kez atlanan ya da listesi yarım kalan kişi düşmez, görülünce sayım sıfırlanır', async () => {
    await scheduler.tick()
    people.confirm()
    await refresh(FOLLOWEES.slice(1))
    engine.stop = { mode: 'following', reason: 'network' }
    await refresh(FOLLOWEES.slice(1))
    engine.stop = null
    time += DAY
    expect(people.get('1')).toMatchObject({ following: true, stories: true })
    await refresh(FOLLOWEES)
    await refresh(FOLLOWEES.slice(1))
    expect(people.get('1')).toMatchObject({ following: true })
    expect(people.lost()).toEqual([])
    await refresh(FOLLOWEES.slice(1))
    expect(people.get('1')).toMatchObject({ following: false })
  })

  it('yalnızca seçili kişi düşünce ve bir kez haber verir; geri gelince seçimi sürer', async () => {
    await scheduler.tick()
    people.confirm()
    for (let i = 0; i < 4; i++) await refresh(FOLLOWEES.slice(1, 3))
    expect(people.get('4')).toMatchObject({ following: false, stories: false })
    expect(lost).toEqual([['gizli']])
    expect(people.lost()).toEqual([{ id: '1', username: 'gizli' }])
    people.dismissLost()
    expect(people.lost()).toEqual([])
    await refresh(FOLLOWEES.slice(1, 3))
    expect(people.lost()).toEqual([])
    await refresh(FOLLOWEES)
    expect(people.get('1')).toMatchObject({ following: true, stories: true, posts: true })
    await refresh(FOLLOWEES.slice(1))
    await refresh(FOLLOWEES.slice(1))
    expect(lost).toEqual([['gizli'], ['gizli']])
  })
})

describe('Zamanlama', () => {
  const ready = async () => {
    await scheduler.tick()
    people.confirm()
    engine.jobs = []
  }

  it('hikâyeyi aralıkla, paylaşımı günde bir tarar ve sonra bekler', async () => {
    engine.tray = [['1', time]]
    await ready()
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray', 'stories', 'posts'])
    expect(scheduler.nextAt()).toBe(time + 8 * 3600)
    engine.jobs = []
    await scheduler.tick()
    expect(engine.jobs).toEqual([])
    time += 8 * 3600
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray'])
    time += 16 * 3600
    await scheduler.tick()
    expect(engine.modes().slice(1)).toEqual(['tray', 'posts'])
  })

  it('paylaşımlara onay gününden başlar, sonra son başarılı taramadan üç gün geriye bakar', async () => {
    await ready()
    await scheduler.tick()
    const since = () => engine.jobs.filter((j) => j.mode === 'posts').at(-1)!.people!.find((p) => p.id === '1')!.since
    expect(since()).toBe(startOfDay(START))
    engine.incomplete.add('1')
    time += 10 * DAY
    settings.set('peopleAt', time)
    await scheduler.tick()
    expect(since()).toBe(START - 3 * DAY < startOfDay(START) ? startOfDay(START) : START - 3 * DAY)
    time += DAY
    await scheduler.tick()
    expect(since(), 'eksik biten tarama tarihi ilerletmemeli').toBe(startOfDay(START))
  })

  it.each(['login', 'challenge', 'limit', 'blocked', 'engine', 'disk', 'crash'] as const)(
    '%s yanıtında durur ve kullanıcı devam deyene kadar denemez', async (reason) => {
      await ready()
      engine.stop = { mode: 'tray', reason }
      await scheduler.tick()
      time += 3 * DAY
      await scheduler.tick()
      expect(engine.modes()).toEqual(['tray'])
      expect(settings.get('halt')).toMatchObject({ reason })
      engine.stop = null
      settings.set('peopleAt', time)
      settings.set('halt', null)
      await scheduler.tick()
      expect(engine.modes()).toEqual(['tray', 'tray', 'posts'])
    })

  it('internet kesilince 15 dakika sonra kendiliğinden dener', async () => {
    await ready()
    engine.stop = { mode: 'tray', reason: 'network' }
    await scheduler.tick()
    engine.stop = null
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray'])
    time += 15 * 60
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray', 'tray', 'posts'])
  })

  it('duraklatınca süren işi keser ve yenisini başlatmaz', async () => {
    await ready()
    engine.hold = async () => scheduler.pause(true)
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray'])
    expect(settings.get('halt')).toBeNull()
  })

  it('taranırken kapatılan kişiyi işten çıkarır', async () => {
    await ready()
    engine.hold = async (job) => {
      if (job.mode !== 'posts') return
      engine.hold = null
      people.select(['1'], { stories: false, posts: false })
      scheduler.selectionChanged(['1'])
    }
    await scheduler.tick()
    const posts = engine.jobs.filter((j) => j.mode === 'posts').map((j) => j.people!.map((p) => p.id))
    expect(posts).toEqual([['1', '2'], ['2']])
  })

  it('oturum kapalıyken çalışmaz, hesap değişince listeyi yeniler', async () => {
    account = null
    await scheduler.tick()
    expect(engine.jobs).toEqual([])
    account = '99'
    await scheduler.tick()
    engine.jobs = []
    account = '77'
    engine.followees = FOLLOWEES.slice(0, 3)
    await scheduler.tick()
    expect(engine.modes()).toEqual(['following'])
    expect(people.list().map((p) => p.id)).toEqual(['1', '2', '3']) // eski hesabın kişisi beklemeden düşer
  })

  it('tepside çıkmayan yeni hikâyeyi profil bilgisinden yakalar, eskisini yeniden istemez', async () => {
    await ready()
    people.saveType({ id: '2', account_type: 1, latest_reel_media: time - 60 })
    expect(people.storyTargets(new Map()).map((t) => t.id)).toEqual(['2'])
    people.storiesSaved('2', time - 60)
    expect(people.storyTargets(new Map([['2', time - 60]]))).toEqual([])
    expect(people.storyTargets(new Map([['2', time]])).map((t) => t.id)).toEqual(['2'])
  })
})

describe('Elle tarama', () => {
  beforeEach(async () => {
    scheduler.setStoryHours(0)
    await scheduler.tick()
    people.select(['1'], { stories: true, posts: true })
    people.select(['2'], { stories: false, posts: false })
    people.confirm()
    engine.tray = [['1', time], ['2', time]]
    engine.jobs = []
  })
  const add = (id: string) => {
    people.select([id], { stories: true, posts: true })
    scheduler.selectionChanged([id])
  }

  it('varsayılandır, aralık seçmiş olanın seçimi kalır', () => {
    const db = openDatabase(':memory:')
    expect(new Settings(db).get('storyHours')).toBe(0)
    new Settings(db).set('storyHours', 12)
    expect(new Settings(db).get('storyHours')).toBe(12)
  })

  it('istenmeden, haftalar geçse ve kişi eklense de hiçbir istek göndermez', async () => {
    await scheduler.tick()
    add('2')
    time += 30 * DAY
    await scheduler.tick()
    scheduler = reopen()
    await scheduler.tick()
    expect(engine.jobs).toEqual([])
    expect(scheduler.nextAt()).toBeNull()
  })

  it('istenince bir kez tarar, sonra yine bekler', async () => {
    expect(scheduler.lastScanAt()).toBeNull()
    scheduler.scanNow()
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray', 'stories', 'posts'])
    expect([scheduler.lastScanAt(), scheduler.nextAt()]).toEqual([time, null])
    time += 3 * DAY
    await scheduler.tick()
    expect(engine.modes()).toHaveLength(3)
    engine.tray = [['1', time]]
    scheduler.scanNow()
    await scheduler.tick()
    expect(engine.modes().slice(3)).toEqual(['tray', 'stories', 'posts'])
  })

  it('art arda basınca son bir saatte bakılan paylaşımları yinelemez', async () => {
    scheduler.scanNow()
    await scheduler.tick()
    engine.jobs = []
    time += 1800
    scheduler.scanNow()
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray'])
    time += 1800
    scheduler.scanNow()
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray', 'tray', 'posts'])
  })

  it('bir haftayı geçen listeyi ve yeni gelenin türünü yalnızca taramayla birlikte yeniler', async () => {
    engine.followees = [{ id: '5', username: 'yeni', is_private: false }, ...FOLLOWEES]
    time += 8 * DAY
    await scheduler.tick()
    expect(engine.jobs).toEqual([])
    scheduler.scanNow()
    await scheduler.tick()
    expect(engine.modes()).toEqual(['following', 'tray', 'stories', 'posts', 'info'])
  })

  it('tarama sürerken eklenen kişi aynı taramaya girer', async () => {
    engine.hold = async (job) => {
      if (job.mode !== 'posts') return
      engine.hold = null
      add('2')
    }
    scheduler.scanNow()
    await scheduler.tick()
    expect(engine.downloads().map((j) => `${j.mode} ${j.people!.map((p) => p.id).join()}`)).toEqual(['stories 1', 'posts 1', 'stories 2', 'posts 2'])
  })

  it.each(['tray', 'stories', 'posts'] as const)('%s sırasında durdurulan tarama bırakılır; zamanla da yeniden açılınca da sürmez', async (mode) => {
    engine.hold = async (job) => {
      if (job.mode === mode) scheduler.pause(true)
    }
    scheduler.scanNow()
    await scheduler.tick()
    const ran = engine.jobs.length
    expect(engine.modes().at(-1)).toBe(mode)
    expect([settings.get('paused'), scheduler.nextAt()]).toEqual([false, null])
    time += 2 * DAY
    await scheduler.tick()
    await reopen().tick()
    expect(engine.jobs).toHaveLength(ran)
  })

  it('durdurulan liste yenilemesi kendiliğinden yinelenmez', async () => {
    engine.hold = async () => scheduler.pause(true)
    scheduler.refreshPeople()
    await scheduler.tick()
    time += DAY
    await scheduler.tick()
    expect(engine.modes()).toEqual(['following'])
    engine.hold = null
    scheduler.refreshPeople()
    await scheduler.tick()
    expect(engine.modes()).toEqual(['following', 'following'])
  })

  it('yarıda kalan hesap türlerini kendiliğinden okumayı sürdürmez', async () => {
    engine.followees = [{ id: '5', username: 'yeni', is_private: false }, ...FOLLOWEES]
    engine.hold = async (job) => {
      if (job.mode === 'info') scheduler.pause(true)
    }
    scheduler.refreshPeople()
    await scheduler.tick()
    expect(engine.modes()).toEqual(['following', 'info'])
    engine.hold = null
    time += DAY
    await scheduler.tick()
    scheduler = reopen()
    await scheduler.tick()
    expect(engine.modes()).toEqual(['following', 'info'])
  })

  it('seçilen eski paylaşımlar iner, sırası bekletilir ve sürdürülür; yeni içerik taranmaz', async () => {
    engine.pages = [['A', 'B'], ['C'], ['D'], ['E']]
    engine.between = () => scheduler.pause(true)
    older.everything('1')
    await scheduler.tick()
    expect(settings.get('paused')).toBe(true)
    expect(older.state('1').everything).toBe('running')
    engine.between = null
    scheduler.pause(false)
    await scheduler.tick()
    expect(older.state('1').everything).toBe('done')
    expect(new Set(engine.modes())).toEqual(new Set(['older']))
  })

  it('internet kesilince istenen taramayı sürdürür', async () => {
    engine.stop = { mode: 'tray', reason: 'network' }
    scheduler.scanNow()
    await scheduler.tick()
    engine.stop = null
    expect(scheduler.nextAt()).toBe(time + 15 * 60)
    time += 15 * 60
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray', 'tray', 'stories', 'posts'])
  })

  it('engelde durur; yalnızca kullanıcı devam deyince kaldığı taramayı bitirir', async () => {
    engine.stop = { mode: 'tray', reason: 'limit' }
    scheduler.scanNow()
    await scheduler.tick()
    engine.stop = null
    time += DAY
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray'])
    scheduler.resume()
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray', 'tray', 'stories', 'posts'])
  })

  it('duraklatılmış eski kurulum elle taramada "Devam et"e takılmaz ve kendiliğinden başlamaz', async () => {
    settings.set('paused', true)
    scheduler = reopen()
    await scheduler.tick()
    expect(settings.get('paused')).toBe(false)
    expect(engine.jobs).toEqual([])
  })

  it('aralıktan elle taramaya geçince süren tarama biter, yenisi başlamaz', async () => {
    scheduler.setStoryHours(4)
    engine.hold = async (job) => {
      if (job.mode === 'stories') scheduler.setStoryHours(0)
    }
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray', 'stories', 'posts'])
    time += 5 * DAY
    await scheduler.tick()
    expect(engine.modes()).toHaveLength(3)
  })

  it('aralık seçilince geciken tarama başlar', async () => {
    scheduler.setStoryHours(12)
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray', 'stories', 'posts'])
    expect(scheduler.nextAt()).toBe(time + 12 * 3600)
  })
})

describe('Tarama sürerken seçim', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ id: String(i + 11), username: `kisi${i + 11}`, is_private: true }))
  /** İçerik indiren işler: "hikaye 11,12" gibi. */
  const order = () => engine.downloads().map((j) => `${j.mode} ${j.people!.map((p) => p.id).join()}`)
  const toggle = (id: string, on: boolean) => {
    people.select([id], { stories: on, posts: on })
    scheduler.selectionChanged([id])
  }
  /** 11-18 açık, 19 kapalı; onay verildi, tarama başlamadı. */
  beforeEach(async () => {
    engine.followees = many
    engine.tray = many.map((u) => [u.id, START - 60])
    await scheduler.tick()
    people.select(['19'], { stories: false, posts: false })
    people.confirm()
    engine.jobs = []
  })

  it('eklenen kişi süren grubun hemen ardından, hikâyesi ve paylaşımıyla öne geçer', async () => {
    engine.between = (job, id) => {
      if (job.mode !== 'posts' || id !== '11') return
      engine.between = null
      toggle('19', true)
      expect(people.get('19')!.waiting).toBe(true)
    }
    await scheduler.tick()
    expect(order()).toEqual([
      'stories 11,12,13', 'stories 14,15,16', 'stories 17,18',
      'posts 11,12,13', 'stories 19', 'posts 19,14,15', 'posts 16,17,18'
    ])
    expect(engine.modes().filter((m) => m === 'tray')).toHaveLength(1)
    expect(people.list().some((p) => p.waiting)).toBe(false)
  })

  it('hikâye taraması sırasında eklenen kişi sıradaki grupta ilk olur', async () => {
    engine.between = (_, id) => void (id === '11' && (engine.between = null, toggle('19', true)))
    await scheduler.tick()
    expect(order().slice(0, 3)).toEqual(['stories 11,12,13', 'stories 19,14,15', 'stories 16,17,18'])
  })

  it('çıkarılan kişi hemen kesilir, bitenler yinelenmez', async () => {
    engine.between = (_, id) => void (id === '11' && (engine.between = null, toggle('12', false)))
    await scheduler.tick()
    expect(order().slice(0, 3)).toEqual(['stories 11,12,13', 'stories 13,14,15', 'stories 16,17,18'])
    expect(library.ofPerson('12')).toEqual([])
    expect(engine.modes().filter((m) => m === 'tray')).toHaveLength(1)
  })

  it('işi bitmiş kişiyi ya da yalnızca diğer türü kapatmak süren işi kesmez', async () => {
    engine.between = (job, id) => {
      if (job.mode !== 'stories' || id !== '11') return
      toggle('11', false)
      people.select(['12'], { posts: false })
      scheduler.selectionChanged(['12'])
    }
    await scheduler.tick()
    expect(order().slice(0, 4)).toEqual(['stories 11,12,13', 'stories 14,15,16', 'stories 17,18', 'posts 13,14,15'])
  })

  it('kapatıp hemen açmak paylaşımları yeniden taratmaz', async () => {
    await scheduler.tick()
    engine.jobs = []
    time += 600
    toggle('11', false)
    toggle('11', true)
    await scheduler.tick()
    expect(engine.downloads()).toEqual([])
    time += 3600
    toggle('11', false)
    toggle('11', true)
    await scheduler.tick()
    expect(order()).toEqual(['posts 11'])
  })

  it('çıkarılan kişinin yarım dosyasını temizler, bitmiş dosyalara dokunmaz', async () => {
    const folder = (id: string) => join(dir, `kisi${id}`, 'hikayeler', 'gun')
    for (const id of ['12', '13']) {
      mkdirSync(folder(id), { recursive: true })
      for (const name of ['a.mp4.part', 'b.jpg']) writeFileSync(join(folder(id), name), 'x')
    }
    engine.between = (_, id) => void (id === '11' && (engine.between = null, toggle('12', false)))
    await scheduler.tick()
    expect(['a.mp4.part', 'b.jpg'].map((n) => existsSync(join(folder('12'), n)))).toEqual([false, true])
    expect(existsSync(join(folder('13'), 'a.mp4.part'))).toBe(true)
  })

  it('yarıda kesilen tarama inen dosya sayısıyla geçmişe yazılır', async () => {
    engine.between = (_, id) => void (id === '12' && (engine.between = null, scheduler.pause(true)))
    await scheduler.tick()
    expect(scheduler.runs()[0]).toMatchObject({ task: 'stories', files: 2, result: 'cancelled' })
    scheduler.pause(false)
    await scheduler.tick()
    expect(scheduler.runs().map((r) => [r.task, r.files, r.result]).slice(0, 3)).toEqual([
      ['posts', 8, 'ok'], ['stories', 6, 'ok'], ['stories', 2, 'cancelled']
    ])
  })

  it('uygulama tarama sırasında kapanırsa inenler hemen ve bir kez yazılır', async () => {
    engine.between = (_, id) => {
      if (id !== '11') return
      scheduler.close()
      expect(scheduler.runs()[0]).toMatchObject({ files: 1, result: 'cancelled' })
    }
    await scheduler.tick()
    expect(scheduler.runs().filter((r) => r.result === 'cancelled')).toHaveLength(1)
  })
})

describe('Eski paylaşımlar', () => {
  const jobs = () => engine.jobs.filter((j) => j.mode === 'older')
  const listing = () => engine.jobs.filter((j) => j.mode === 'browse')
  const states = (id: string) => Object.fromEntries(older.list(id).posts.map((p) => [p.post, p.state]))

  beforeEach(async () => {
    engine.pages = [['A', 'B'], ['C', 'D'], ['E'], ['F'], ['G']]
    await scheduler.tick()
    people.select(['1', '2', '3', '4'], { stories: false, posts: false })
    people.confirm()
    await scheduler.tick()
    engine.jobs = []
  })

  it('istenmeden hiçbir eski paylaşımı listelemez ve indirmez', async () => {
    scheduler.scanNow()
    await scheduler.tick()
    expect([...jobs(), ...listing()]).toEqual([])
    expect(older.state('1')).toMatchObject({ asked: false, everything: 'no', queued: 0 })
  })

  it('seçim onaylanmadan eski paylaşım da inmez', async () => {
    settings.set('confirmedAt', null)
    older.everything('1')
    scheduler.browse('1')
    await scheduler.tick()
    expect([...jobs(), ...listing()]).toEqual([])
  })

  it('"hepsi" sonuna kadar parça parça iner ve kişinin otomatik seçimini değiştirmez', async () => {
    older.everything('1')
    await scheduler.tick()
    expect(jobs().map((j) => j.people![0].cursor)).toEqual([null, 'c3'])
    expect(jobs()[0].people![0].folder).toBe('gizli')
    expect(older.state('1')).toMatchObject({ asked: true, everything: 'done', saved: 7 })
    expect(people.get('1')).toMatchObject({ stories: false, posts: false })
    engine.jobs = []
    await scheduler.tick()
    expect(jobs()).toEqual([])
  })

  it('durdurulunca hemen kesilir, yeniden istenince kaldığı sayfadan sürer', async () => {
    engine.between = (job) => {
      if (job.mode !== 'older') return
      older.stop('1')
      scheduler.olderStopped('1')
    }
    older.everything('1')
    await scheduler.tick()
    expect(older.state('1')).toMatchObject({ everything: 'no', saved: 2 })
    engine.between = null
    older.everything('1')
    await scheduler.tick()
    expect(jobs().map((j) => j.people![0].cursor)).toEqual([null, 'c1', 'c4'])
    expect(older.state('1')).toMatchObject({ everything: 'done', saved: 7 })
  })

  it('duraklatma ve engel sırayı silmez, devam edince sürer', async () => {
    engine.between = () => scheduler.pause(true)
    older.everything('1')
    await scheduler.tick()
    expect(older.state('1')).toMatchObject({ everything: 'running', saved: 2 })
    engine.between = null
    engine.stop = { mode: 'older', reason: 'limit' }
    scheduler.pause(false)
    await scheduler.tick()
    expect(settings.get('halt')?.reason).toBe('limit')
    const tried = jobs().length
    await scheduler.tick()
    expect(jobs()).toHaveLength(tried)
    engine.stop = null
    scheduler.resume()
    await scheduler.tick()
    expect(older.state('1')).toMatchObject({ everything: 'done', saved: 7 })
  })

  it('saatte 60 sayfadan sonra ara verir, sonra kendiliğinden sürer', async () => {
    engine.pages = Array.from({ length: 70 }, (_, i) => [`P${i}`])
    older.everything('1')
    await scheduler.tick()
    expect(older.state('1')).toMatchObject({ everything: 'running', saved: 60 })
    expect([scheduler.olderResumesAt(), scheduler.nextAt()]).toEqual([START + 3600, START + 3600])
    time += 3600
    await scheduler.tick()
    expect(older.state('1')).toMatchObject({ everything: 'done', saved: 70 })
  })

  it('hikâye taraması eski paylaşımların arasına girer', async () => {
    people.select(['2'], { stories: true })
    await scheduler.tick()
    engine.jobs = []
    engine.between = (job) => { if (job.mode === 'older') time = Math.max(time, START + 9 * 3600) }
    older.everything('1')
    await scheduler.tick()
    expect(engine.modes().slice(0, 3)).toEqual(['older', 'tray', 'older'])
  })

  it('liste parça parça gelir; yalnızca seçilenler, bulundukları sayfadan iner', async () => {
    expect(older.open('1')).toBe(true)
    scheduler.browse('1')
    await scheduler.tick()
    expect(older.list('1')).toMatchObject({ ended: false })
    expect(states('1')).toEqual({ A: 'new', B: 'new', C: 'new', D: 'new' })
    expect(library.ofPerson('1')).toEqual([])
    expect(older.state('1').total).toBe(7)
    scheduler.browse('1')
    await scheduler.tick()
    expect(listing().map((j) => j.people![0].cursor)).toEqual([null, 'c2'])
    older.pick('1', ['B', 'D', 'C'])
    expect(older.state('1').queued).toBe(3)
    await scheduler.tick()
    expect(jobs().map((j) => j.people!.map((p) => [p.cursor, p.posts!.map((x) => x.post)]))).toEqual([[[null, ['B']], ['c1', ['C', 'D']]]])
    expect(states('1')).toEqual({ A: 'new', B: 'saved', C: 'saved', D: 'saved', E: 'new', F: 'new' })
    expect(older.state('1')).toMatchObject({ everything: 'no', queued: 0, saved: 3 })
  })

  it('liste bir gün geçerlidir; sonra baştan alınır, sıradaki seçim korunur', async () => {
    older.open('1')
    scheduler.browse('1')
    await scheduler.tick()
    expect(older.open('1')).toBe(false)
    scheduler.pause(true)
    older.pick('1', ['A'])
    time += DAY
    expect(older.open('1')).toBe(true)
    expect(older.list('1').posts).toEqual([])
    expect(older.state('1').queued).toBe(1)
    expect(older.expire()).toEqual(new Set())
  })

  it('inemeyen seçimi üç kez dener, silinmiş olanı bırakır', async () => {
    older.open('1')
    scheduler.browse('1')
    await scheduler.tick()
    engine.broken.add('A')
    engine.pages[0] = ['A']
    older.pick('1', ['A', 'B'])
    await scheduler.tick()
    expect(jobs()).toHaveLength(3)
    expect(states('1')).toMatchObject({ A: 'failed', B: 'gone' })
    engine.broken.clear()
    older.retry('1')
    await scheduler.tick()
    expect(states('1').A).toBe('saved')
    expect(older.state('1').failed).toBe(0)
  })

  it('"hepsi" sırasında inemeyen paylaşımı ayrıca dener, takılıp kalmaz', async () => {
    engine.broken.add('C')
    older.everything('1')
    await scheduler.tick()
    expect(older.state('1')).toMatchObject({ everything: 'done', queued: 0, failed: 1, saved: 6 })
  })

  it('kapanan pencerenin başlamamış isteğini düşürür, ağ hatasını pencereye söyler', async () => {
    scheduler.pause(true)
    scheduler.browse('1')
    expect(scheduler.isBrowsing('1')).toBe(true)
    scheduler.endBrowse()
    scheduler.pause(false)
    await scheduler.tick()
    expect(listing()).toEqual([])
    engine.stop = { mode: 'browse', reason: 'network' }
    scheduler.browse('1')
    await scheduler.tick()
    expect([scheduler.isBrowsing('1'), scheduler.browseFailure('1')]).toEqual([false, 'network'])
    engine.stop = null
    scheduler.browse('1')
    await scheduler.tick()
    expect([older.list('1').posts.length, scheduler.browseFailure('1')]).toEqual([4, null])
  })

  it('uzun hikâye taramasında açılan pencere bütün taramayı beklemez', async () => {
    engine.followees = Array.from({ length: 9 }, (_, i) => ({ id: String(20 + i), username: `k${i}`, is_private: true }))
    scheduler.refreshPeople()
    await scheduler.tick()
    people.select(engine.followees.map((u) => u.id), { stories: true })
    engine.tray = engine.followees.map((u) => [u.id, time])
    engine.jobs = []
    let asked = false
    engine.between = (job) => {
      if (job.mode === 'stories' && !asked) (asked = true), scheduler.browse('20')
    }
    await scheduler.tick()
    expect(engine.modes()).toEqual(['tray', 'stories', 'browse', 'stories', 'stories'])
  })

  it('takibi bırakılan kişinin sırasını bekletir', async () => {
    scheduler.pause(true)
    older.everything('1')
    engine.followees = FOLLOWEES.slice(1)
    scheduler.pause(false)
    people.finishFollowees(new Set(['2', '3', '4']))
    people.finishFollowees(new Set(['2', '3', '4']))
    expect(older.pending()).toBe(false)
  })
})

describe('Arşiv', () => {
  const add = (over: Partial<Extract<EngineEvent, { t: 'file' }>>) => {
    const path = join(dir, 'arsiv', 'gizli', 'paylasimlar', over.post ?? 'A', `${over.media}.jpg`)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, 'abc')
    return library.add({
      t: 'file', person: '1', kind: 'post', fresh: true, post: 'A', media: 'm', num: 1, count: 1, path, date: time, video: false,
      width: 1, height: 1, caption: '', author: null, url: null, ...over
    })
  }
  beforeEach(() => people.saveFollowee(FOLLOWEES[0], 0))

  it('çoklu paylaşımı sırasıyla tek kayıt yapar ve eksiği gösterir', () => {
    for (const num of [3, 1]) add({ media: `m${num}`, num, count: 3 })
    const [entry] = library.feed(null)
    expect(entry.items.map((i) => i.num)).toEqual([1, 3])
    expect(entry.expected).toBe(3)
    expect(library.totals()).toEqual({ files: 2, bytes: 6, today: 2 })
  })

  it('aynı dosyayı ikinci kez yeni saymaz, izlendi bilgisini korur', () => {
    expect(add({ media: 's1', kind: 'story' })).toBe(true)
    library.markSeen('1', ['s1'])
    expect(add({ media: 's1', kind: 'story' })).toBe(false)
    expect(library.recentStories()[0].items[0].seen).toBe(true)
  })

  it('klasörden silinen dosyayı her ekrandan kaldırır, geri konanı gösterir', async () => {
    for (const num of [1, 2, 3]) add({ media: `m${num}`, num, count: 3 })
    add({ media: 's1', post: 'S', kind: 'story' })
    const folder = join(dir, 'arsiv', 'gizli', 'paylasimlar')
    rmSync(join(folder, 'S'), { recursive: true })
    renameSync(join(folder, 'A', 'm2.jpg'), join(dir, 'm2.jpg'))
    expect(await library.checkFiles()).toBe(2)
    const [entry] = library.feed(null)
    expect([entry.items.map((i) => i.num), entry.expected]).toEqual([[1, 3], 2])
    expect(library.recentStories()).toEqual([])
    expect(library.totals()).toEqual({ files: 2, bytes: 6, today: 2 })
    expect(library.month(2026, 12)).toMatchObject([{ day: 28, count: 2 }])
    expect(people.get('1')!.files).toBe(2)
    renameSync(join(dir, 'm2.jpg'), join(folder, 'A', 'm2.jpg'))
    expect(await library.checkFiles()).toBe(1)
    expect(library.feed(null)[0].items).toHaveLength(3)
    expect(await library.checkFiles()).toBe(0)
  })

  it('arşiv diski takılı değilken hiçbir şeyi silinmiş saymaz', async () => {
    add({ media: 'm1' })
    renameSync(join(dir, 'arsiv'), join(dir, 'cikarildi'))
    expect(await library.checkFiles()).toBe(0)
    expect(library.totals().files).toBe(1)
  })

  it('bugün inenleri, izlenmemiş hikâyeleri ve kişinin son dosyalarını sayar', () => {
    for (let n = 0; n < 8; n++) add({ media: `s${n}`, post: 'S', kind: 'story', date: time - n * 60 })
    add({ media: 'eski', post: 'E', kind: 'story', date: time - 5 * DAY })
    library.markSeen('1', ['s0'])
    expect(library.unseen()).toBe(7)
    expect(library.totals().today).toBe(9)
    expect(people.list()[0].recent.map((r) => [r.media, r.seen])).toEqual([
      ['s0', true], ['s1', false], ['s2', false], ['s3', false], ['s4', false], ['s5', false]
    ])
    time += DAY
    expect(library.totals().today).toBe(0)
  })

  it('geçen yılın bugününü ve ay takvimini bulur', () => {
    const lastYear = Math.floor(new Date(2025, 11, 28, 23, 30).getTime() / 1000)
    add({ media: 'eski', post: 'E', date: lastYear })
    add({ media: 'bugun', post: 'B' })
    expect(library.memories().map((e) => e.items[0].media)).toEqual(['eski'])
    expect(library.month(2026, 12)).toMatchObject([{ day: 28, count: 1, cover: { media: 'bugun' } }])
    expect(library.day(2025, 12, 28)).toHaveLength(1)
  })
})

describe('Kişi sıralaması', () => {
  const order = (sort: keyof typeof SORTS) => people.list().sort(SORTS[sort].compare).map((p) => p.username)

  it('ada ve takip sırasına göre iki yönde dizer', async () => {
    await scheduler.tick()
    expect(order('az')).toEqual(['dukkan', 'gizli', 'kisisel', 'uretici'])
    expect(order('za')).toEqual(['uretici', 'kisisel', 'gizli', 'dukkan'])
    expect(order('newest')).toEqual(['gizli', 'kisisel', 'uretici', 'dukkan'])
    expect(order('oldest')).toEqual(['dukkan', 'uretici', 'kisisel', 'gizli'])
  })

  it('liste yenilenince yeni takip edilen en öne geçer', async () => {
    await scheduler.tick()
    engine.followees = [{ id: '5', username: 'yeni', is_private: true }, ...FOLLOWEES]
    scheduler.refreshPeople()
    await scheduler.tick()
    expect(order('newest')).toEqual(['yeni', 'gizli', 'kisisel', 'uretici', 'dukkan'])
  })

  it('önceki sürümün veritabanını seçimlere dokunmadan yükseltir ve sırayı almak için listeyi bir kez yeniler', async () => {
    const file = join(dir, 'eski.sqlite3')
    openDatabase(file).close()
    const old = new DatabaseSync(file)
    old.exec(`DROP TABLE older; DROP TABLE older_posts; ALTER TABLE people DROP COLUMN post_count; ALTER TABLE people DROP COLUMN follow_rank; ALTER TABLE people DROP COLUMN missing; PRAGMA user_version = 2;
      INSERT INTO kv VALUES ('peopleAt', '${time}'), ('confirmedAt', '5'), ('account', '"99"');
      INSERT INTO people (id, username, private, stories, posts, decided) VALUES ('1', 'gizli', 1, 1, 0, 1), ('9', 'sirasiz', 1, 0, 0, 1);`)
    old.close()
    const db = openDatabase(file)
    const upgraded = new Settings(db)
    expect([upgraded.get('peopleAt'), upgraded.get('confirmedAt')]).toEqual([null, 5])
    people = new People(db, upgraded, () => time)
    expect(people.get('1')).toMatchObject({ stories: true, posts: false, rank: null })
    people.saveFollowee(FOLLOWEES[0], 0)
    expect([order('newest'), order('oldest')]).toEqual([['gizli', 'sirasiz'], ['gizli', 'sirasiz']])
    db.close()
  })

  it('0.2.1 veritabanını listeyi yeniden istemeden, sıraya ve seçimlere dokunmadan yükseltir', () => {
    const file = join(dir, 'eski.sqlite3')
    openDatabase(file).close()
    const old = new DatabaseSync(file)
    old.exec(`DROP TABLE older; DROP TABLE older_posts; ALTER TABLE people DROP COLUMN post_count;
      ALTER TABLE people DROP COLUMN missing; PRAGMA user_version = 3;
      INSERT INTO kv VALUES ('peopleAt', '${time}'), ('confirmedAt', '5');
      INSERT INTO people (id, username, private, stories, posts, decided, follow_rank) VALUES ('1', 'gizli', 1, 1, 0, 1, 7);`)
    old.close()
    const db = openDatabase(file)
    const upgraded = new Settings(db)
    expect(upgraded.get('peopleAt')).toBe(time)
    people = new People(db, upgraded, () => time)
    expect(people.get('1')).toMatchObject({ stories: true, posts: false, rank: 7, following: true })
    expect(people.lost()).toEqual([])
    db.close()
  })
})

describe('Yardımcılar', () => {
  it('her iki sistemde geçerli klasör adı üretir', () => {
    expect(folderName('ayse.', '1')).toBe('ayse')
    expect(folderName('con', '7')).toBe('kisi_7')
    expect(folderName('a/b:c', '1')).toBe('a_b_c')
  })
  it('uzun ad listesini kısaltır', () => {
    expect(nameList(['ayse'])).toBe('ayse')
    expect(nameList(['ayse', 'can', 'ece'])).toBe('ayse, can ve ece')
    expect(nameList(['ayse', 'can', 'ece', 'naz'])).toBe('ayse, can ve 2 kişi daha')
  })
  it('video aralığını doğru okur', () => {
    expect(parseRange('bytes=0-', 10)).toEqual({ start: 0, end: 9 })
    expect(parseRange('bytes=5-99', 10)).toEqual({ start: 5, end: 9 })
    expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 })
    expect(parseRange('bytes=20-', 10)).toBeNull()
    expect(parseRange(null, 10)).toBeNull()
  })
  it('sürümleri sayısal karşılaştırır', () => {
    expect(newer('1.33.0', '1.32.23')).toBe(true)
    expect(newer('1.32.9', '1.32.23')).toBe(false)
  })
})
