import type { DatabaseSync } from 'node:sqlite'
import type { AccountKind, IgUser, Lost, Person } from '../shared/types'
import { transaction, type Settings } from './db'

interface Row {
  id: string
  username: string
  name: string
  private: number
  verified: number
  business: number
  account_type: number | null
  followers: number | null
  typed_at: number | null
  avatar_at: number | null
  following: number
  is_new: number
  decided: number
  stories: number
  posts: number
  folder: string | null
  latest_reel: number | null
  story_until: number
  posts_since: number | null
  posts_at: number | null
  posts_tried_at: number
  story_due: number
  follow_rank: number | null
  files?: number
}

export interface Target {
  id: string
  folder: string
}

/** Gizli hesaplar işletme ya da içerik üretici olamaz; ek sorgu gerekmez. */
export function kindOf(row: Pick<Row, 'private' | 'typed_at' | 'business' | 'account_type'>): AccountKind {
  if (row.private) return 'personal'
  if (row.typed_at === null) return 'unknown'
  if (row.business || row.account_type === 2) return 'business'
  if (row.account_type === 3) return 'creator'
  if (row.account_type === 1) return 'personal'
  return 'unknown'
}

/** Mac ve Windows'ta geçerli, kullanıcı adından türeyen klasör adı. */
export function folderName(username: string, id: string): string {
  const name = username.normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '')
  return !name || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? `kisi_${id}` : name
}

/** Kişi kartında görünen son dosya sayısı. */
const RECENT = 6

export const startOfDay = (seconds: number) => Math.floor(new Date(seconds * 1000).setHours(0, 0, 0, 0) / 1000)

export class People {
  constructor(
    private readonly db: DatabaseSync,
    private readonly settings: Settings,
    private readonly now: () => number
  ) {}

  private get confirmed() {
    return this.settings.get('confirmedAt') !== null
  }

  /** Karar verilmemiş kişi, onaya kadar öneriye göre açık ya da kapalı görünür. */
  private selection(row: Row) {
    if (row.decided || this.confirmed) return { stories: !!row.stories, posts: !!row.posts }
    const on = kindOf(row) === 'personal'
    return { stories: on, posts: on }
  }

  private present(row: Row): Person {
    const kind = kindOf(row)
    const chosen = this.selection(row)
    return {
      id: row.id,
      username: row.username,
      name: row.name,
      private: !!row.private,
      verified: !!row.verified,
      kind,
      followers: row.followers,
      ...chosen,
      isNew: !!row.is_new,
      suggested: this.confirmed && !row.decided && !!row.following && kind === 'personal' && !chosen.stories && !chosen.posts,
      following: !!row.following,
      waiting:
        this.confirmed && !!row.following &&
        ((chosen.stories && !!row.story_due) || (chosen.posts && row.posts_tried_at === 0)),
      avatar: row.avatar_at,
      rank: row.follow_rank,
      files: row.files ?? 0,
      recent: []
    }
  }

  private rows(where = '1', ...params: (string | number)[]): Row[] {
    return this.db
      .prepare(`SELECT p.*, (SELECT count(*) FROM media m WHERE m.person = p.id AND m.gone = 0) AS files FROM people p WHERE ${where}`)
      .all(...params) as unknown as Row[]
  }

  list(): Person[] {
    const recent = new Map<string, Person['recent']>()
    const latest = this.db.prepare(
      `SELECT person, media, video, seen FROM (
         SELECT *, row_number() OVER (PARTITION BY person ORDER BY taken_at DESC, num) AS n FROM media WHERE gone = 0
       ) WHERE n <= ${RECENT} ORDER BY person, n`
    ).all() as { person: string; media: string; video: number; seen: number }[]
    for (const { person, media, video, seen } of latest)
      recent.set(person, [...(recent.get(person) ?? []), { person, media, video: !!video, seen: !!seen }])
    return this.rows('following = 1 OR EXISTS (SELECT 1 FROM media m WHERE m.person = p.id AND m.gone = 0)')
      .map((r) => ({ ...this.present(r), recent: recent.get(r.id) ?? [] }))
  }

  get(id: string): Person | null {
    const [row] = this.rows('id = ?', id)
    return row ? this.present(row) : null
  }

  /** Takip listesinden gelen kişi; sıra 0 en son takip edilendir. Var olan seçimlere dokunmaz. */
  saveFollowee(user: IgUser, rank: number) {
    this.db
      .prepare(
        `INSERT INTO people (id, username, name, private, verified, avatar_url, is_new, follow_rank)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET username = excluded.username, name = excluded.name,
           private = excluded.private, verified = excluded.verified, avatar_url = excluded.avatar_url, following = 1,
           missing = 0, follow_rank = excluded.follow_rank`
      )
      .run(
        user.id, user.username ?? user.id, user.full_name ?? '', Number(!!user.is_private), Number(!!user.is_verified),
        user.profile_pic_url ?? null, Number(this.confirmed), rank
      )
  }

  /**
   * Liste sonuna kadar alındığında çağrılır. Instagram arada bir kişiyi atlayabildiği için kişi ancak
   * art arda iki yenilemede yoksa taramadan çıkar; arşivi ve seçimi kalır. Bu kez düşen seçili kişileri döndürür.
   */
  finishFollowees(ids: Set<string>): Lost[] {
    const before = new Set(this.lost().map((p) => p.id))
    transaction(this.db, () => {
      const miss = this.db.prepare('UPDATE people SET missing = missing + 1, following = (missing + 1 < 2) WHERE id = ?')
      for (const { id } of this.db.prepare('SELECT id FROM people WHERE following = 1').all() as { id: string }[])
        if (!ids.has(id)) miss.run(id)
    })
    return this.lost().filter((p) => !before.has(p.id))
  }

  /** Oturum başka hesaba geçti: eski hesabın kişileri ilk yenilemede de bulunamazsa ikinci hak tanınmaz. */
  accountChanged() {
    this.db.exec('UPDATE people SET missing = 1 WHERE following = 1')
  }

  /** Seçili olduğu hâlde listeden düşen ve kullanıcının henüz görmediği kişiler. */
  lost(): Lost[] {
    if (!this.confirmed) return []
    return this.db
      .prepare('SELECT id, username FROM people WHERE following = 0 AND missing > 0 AND (stories = 1 OR posts = 1) ORDER BY username')
      .all() as unknown as Lost[]
  }

  dismissLost() {
    this.db.exec('UPDATE people SET missing = 0 WHERE following = 0')
  }

  saveType(user: IgUser) {
    this.db
      .prepare(
        `UPDATE people SET account_type = ?, business = ?, followers = ?, private = ?, latest_reel = ?, typed_at = ?, post_count = coalesce(?, post_count) WHERE id = ?`
      )
      .run(
        user.account_type ?? null, Number(!!user.is_business), user.follower_count ?? null, Number(!!user.is_private),
        user.latest_reel_media ?? null, this.now(), user.media_count ?? null, user.id
      )
  }

  /** Instagram'daki paylaşım sayısı; profil bilgisi okunana kadar bilinmez. */
  postCount(id: string): number | null {
    return (this.db.prepare('SELECT post_count AS n FROM people WHERE id = ?').get(id) as { n: number | null } | undefined)?.n ?? null
  }

  /** Kişinin arşiv klasörü; yoksa adı şimdi sabitlenir. */
  folder(id: string): string {
    const [row] = this.rows('id = ?', id)
    this.prepare(row, false)
    return this.rows('id = ?', id)[0].folder!
  }

  /** Bulunamayan hesap yeniden yeniden sorgulanmasın. */
  markTyped(id: string) {
    this.db.prepare('UPDATE people SET typed_at = ? WHERE id = ?').run(this.now(), id)
  }

  untyped(limit = -1): string[] {
    const rows = this.db
      .prepare('SELECT id FROM people WHERE following = 1 AND private = 0 AND typed_at IS NULL ORDER BY rowid LIMIT ?')
      .all(limit) as { id: string }[]
    return rows.map((r) => r.id)
  }

  select(ids: string[], change: { stories?: boolean; posts?: boolean }) {
    transaction(this.db, () => {
      for (const id of ids) {
        const [row] = this.rows('id = ?', id)
        if (!row) continue
        const before = this.selection(row)
        const next = { ...before, ...change }
        this.db
          .prepare('UPDATE people SET stories = ?, posts = ?, decided = 1, is_new = 0 WHERE id = ?')
          .run(Number(next.stories), Number(next.posts), id)
        if (!this.confirmed) continue
        this.prepare(row, next.posts)
        this.enqueue(id, next.stories && !before.stories, next.posts && !before.posts)
      }
    })
  }

  /** Sonradan açılan kişi günlük sırayı beklemez, en öne geçer. Son bir saatte bakılan paylaşımlar yinelenmez. */
  private enqueue(id: string, stories: boolean, posts: boolean) {
    const now = this.now()
    if (stories || posts) this.db.prepare('UPDATE people SET added_at = ? WHERE id = ?').run(now, id)
    if (stories) this.db.prepare('UPDATE people SET story_due = 1 WHERE id = ?').run(id)
    if (posts) this.db.prepare('UPDATE people SET posts_tried_at = 0 WHERE id = ? AND posts_tried_at < ?').run(id, now - 3600)
  }

  /** Kişi bu iş için hâlâ seçili mi? */
  wants(id: string, task: 'stories' | 'posts'): boolean {
    const [row] = this.rows('id = ? AND following = 1', id)
    return !!row && this.selection(row)[task]
  }

  /** Klasörü ve paylaşım başlangıç tarihini ilk açılışta sabitler. */
  private prepare(row: Row, posts: boolean) {
    if (!row.folder) {
      let name = folderName(row.username, row.id)
      if (this.db.prepare('SELECT 1 FROM people WHERE folder = ?').get(name)) name += `_${row.id}`
      this.db.prepare('UPDATE people SET folder = ? WHERE id = ?').run(name, row.id)
    }
    if (posts && row.posts_since === null)
      this.db.prepare('UPDATE people SET posts_since = ? WHERE id = ?').run(startOfDay(this.now()), row.id)
  }

  /** Kullanıcının onayı: görünen seçim kalıcı olur ve indirme bundan sonra başlayabilir. */
  confirm() {
    transaction(this.db, () => {
      for (const row of this.rows('following = 1')) {
        const { stories, posts } = this.selection(row)
        if (!stories && !posts) continue
        this.db.prepare('UPDATE people SET stories = ?, posts = ? WHERE id = ?').run(Number(stories), Number(posts), row.id)
        this.prepare(row, posts)
      }
      this.settings.set('confirmedAt', this.now())
    })
  }

  counts() {
    const list = this.list().filter((p) => p.following)
    return {
      stories: list.filter((p) => p.stories).length,
      posts: list.filter((p) => p.posts).length,
      people: list.filter((p) => p.stories || p.posts).length,
      suggested: list.filter((p) => p.suggested).length
    }
  }

  /**
   * Yeni hikâyesi olabilecek seçili kişiler. Tepsi listesine ek olarak, profil
   * bilgisinde yeni hikâye görünüp tepside çıkmayanlar da alınır. En son eklenen öndedir.
   */
  storyTargets(tray: Map<string, number | null>, onlyAdded = false): (Target & { latest: number })[] {
    if (!this.confirmed) return []
    const recent = this.now() - 86400
    const added = onlyAdded ? 'AND story_due = 1' : ''
    return this.rows(`following = 1 AND stories = 1 AND folder IS NOT NULL ${added} ORDER BY added_at DESC, rowid`).flatMap((row) => {
      const inTray = tray.has(row.id)
      const latest = Math.max(tray.get(row.id) ?? 0, row.latest_reel ?? 0)
      const wanted = (inTray && !latest) || (latest > row.story_until && (inTray || latest > recent))
      return wanted ? [{ id: row.id, folder: row.folder!, latest }] : []
    })
  }

  storiesSaved(id: string, latest: number) {
    this.db.prepare('UPDATE people SET story_until = max(story_until, ?), story_due = 0 WHERE id = ?').run(latest, id)
  }

  /** Hikâyesine bakılmayı bekleyen, sonradan eklenmiş kişi var mı? */
  storyDue(): boolean {
    return this.confirmed && !!this.db.prepare('SELECT 1 FROM people WHERE following = 1 AND stories = 1 AND story_due = 1 LIMIT 1').get()
  }

  storiesChecked() {
    this.db.prepare('UPDATE people SET story_due = 0 WHERE story_due = 1').run()
  }

  /** Paylaşım sırası gelen kişiler. Üç günlük pay, sonradan görünen gönderileri de yakalar. */
  postTargets(limit: number, everySeconds = 86400): (Target & { since: number })[] {
    if (!this.confirmed) return []
    return this.rows(
      `following = 1 AND posts = 1 AND folder IS NOT NULL AND posts_tried_at <= ? ORDER BY posts_tried_at, added_at DESC, rowid LIMIT ?`,
      this.now() - everySeconds, limit
    ).map((row) => ({
      id: row.id,
      folder: row.folder!,
      since: Math.max(row.posts_since ?? 0, (row.posts_at ?? 0) - 3 * 86400)
    }))
  }

  countPostTargets = (everySeconds = 86400) => this.postTargets(-1, everySeconds).length

  /** Eksik biten taramada tarih ilerlemez; kaçan dosya sonraki taramada tamamlanır. */
  postsSaved(id: string, complete: boolean) {
    const now = this.now()
    this.db.prepare('UPDATE people SET posts_tried_at = ? WHERE id = ?').run(now, id)
    if (complete) this.db.prepare('UPDATE people SET posts_at = ? WHERE id = ?').run(now, id)
  }

  nextPostsAt(): number | null {
    const row = this.db
      .prepare('SELECT min(posts_tried_at) AS at FROM people WHERE following = 1 AND posts = 1 AND folder IS NOT NULL')
      .get() as { at: number | null }
    return this.confirmed && row.at !== null ? row.at + 86400 : null
  }

  /** Kullanıcı "şimdi tara" deyince, bu süre içinde bakılmamış herkesin sırası gelir. */
  makePostsDue(fresh: number) {
    this.db.prepare('UPDATE people SET posts_tried_at = 0 WHERE posts_tried_at <= ?').run(this.now() - fresh)
  }

  avatarsToFetch(): { id: string; url: string }[] {
    return this.db
      .prepare(
        'SELECT id, avatar_url AS url FROM people WHERE following = 1 AND avatar_url IS NOT NULL AND (avatar_at IS NULL OR avatar_at < ?)'
      )
      .all(this.now() - 30 * 86400) as { id: string; url: string }[]
  }

  avatarSaved(id: string) {
    this.db.prepare('UPDATE people SET avatar_at = ? WHERE id = ?').run(this.now(), id)
  }
}
