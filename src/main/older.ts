import type { DatabaseSync } from 'node:sqlite'
import type { EngineEvent, EngineJob, OlderPost, OlderState } from '../shared/types'
import { transaction } from './db'
import type { People } from './people'

const DAY = 86400
/** Bir işte ayrı ayrı aranacak en çok sayfa; küçük parçalar hikâye taramasını bekletmez. */
const GROUPS = 3
const TRIES = 3

type Listed = Extract<EngineEvent, { t: 'older' }>
type PageEnd = Extract<EngineEvent, { t: 'page' }>
type Picked = Extract<EngineEvent, { t: 'picked' }>

/** Paylaşımın arşivde duran öğe sayısı. */
const HERE = '(SELECT count(*) FROM media m WHERE m.person = o.person AND m.post = o.post AND m.gone = 0)'

/**
 * Seçimden önceki paylaşımlar. Kullanıcı kişi kişi "hepsi" der ya da listeden seçer;
 * o istemeden hiçbir eski paylaşım listelenmez ve inmez.
 */
export class Older {
  constructor(
    private readonly db: DatabaseSync,
    private readonly people: People,
    private readonly now: () => number
  ) {}

  private row(id: string) {
    this.db.prepare('INSERT OR IGNORE INTO older (person) VALUES (?)').run(id)
    return this.db.prepare('SELECT * FROM older WHERE person = ?').get(id) as {
      asked: number; listed_at: number | null; list_cursor: string | null; list_ended: number; everything: OlderState['everything']; cursor: string | null
    }
  }

  state(id: string): Omit<OlderState, 'loading' | 'resumesAt'> {
    const row = this.row(id)
    const count = (state: string) =>
      (this.db.prepare('SELECT count(*) AS n FROM older_posts WHERE person = ? AND state = ?').get(id, state) as { n: number }).n
    const { saved } = this.db
      .prepare(`SELECT count(DISTINCT post) AS saved FROM media WHERE person = ? AND kind = 'post' AND gone = 0`)
      .get(id) as { saved: number }
    return {
      asked: !!row.asked, everything: row.everything, queued: count('queued'), failed: count('failed'), saved, total: this.people.postCount(id)
    }
  }

  answered(id: string) {
    this.row(id)
    this.db.prepare('UPDATE older SET asked = 1 WHERE person = ?').run(id)
  }

  /* ---------- Seçim penceresi ---------- */

  /** Bir günden eski liste baştan alınır; sıra ve yeni paylaşımlar eskimiş olur. Liste boşsa true döner. */
  open(id: string): boolean {
    const { listed_at } = this.row(id)
    if (listed_at !== null && this.now() - listed_at < DAY) return false
    this.forget(id)
    return true
  }

  private forget(id: string) {
    transaction(this.db, () => {
      this.db.prepare(`DELETE FROM older_posts WHERE person = ? AND state <> 'queued'`).run(id)
      this.db.prepare('UPDATE older_posts SET listed = 0 WHERE person = ?').run(id)
      this.db.prepare('UPDATE older SET listed_at = NULL, list_cursor = NULL, list_ended = 0 WHERE person = ?').run(id)
    })
  }

  /** Eskimiş listeleri siler; önizlemesi tutulacak görselleri döndürür. */
  expire(): Set<string> {
    for (const { person } of this.db.prepare('SELECT person FROM older WHERE listed_at <= ?').all(this.now() - DAY) as { person: string }[])
      this.forget(person)
    const kept = this.db.prepare('SELECT person, media FROM older_posts WHERE listed = 1').all() as { person: string; media: string }[]
    return new Set(kept.map((r) => `${r.person}_${r.media}`))
  }

  list(id: string): { posts: OlderPost[]; ended: boolean } {
    const rows = this.db
      .prepare(`SELECT o.*, ${HERE} AS here FROM older_posts o WHERE o.person = ? AND o.listed = 1 ORDER BY o.taken_at DESC`)
      .all(id) as unknown as {
        post: string; media: string; taken_at: number; count: number; video: number; caption: string; url: string; preview: number; state: OlderPost['state']; here: number
      }[]
    return {
      ended: !!this.row(id).list_ended,
      posts: rows.map((r) => ({
        post: r.post, person: id, media: r.media, takenAt: r.taken_at, count: r.count, video: !!r.video, caption: r.caption, url: r.url,
        preview: r.preview, state: r.here >= r.count ? 'saved' : r.state
      }))
    }
  }

  listCursor = (id: string) => this.row(id).list_cursor

  listed({ person, post, media, page, date, count, video, caption, url }: Listed) {
    this.db
      .prepare(
        `INSERT INTO older_posts (person, post, media, page, taken_at, count, video, caption, url, listed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(person, post) DO UPDATE SET media = excluded.media, page = excluded.page, taken_at = excluded.taken_at,
           count = excluded.count, video = excluded.video, caption = excluded.caption, url = excluded.url, listed = 1`
      )
      .run(person, post, media, page, date, count, Number(video), caption, url)
  }

  listTurned(id: string, next: string | null) {
    this.row(id)
    this.db
      .prepare('UPDATE older SET list_cursor = ?, list_ended = ?, listed_at = coalesce(listed_at, ?) WHERE person = ?')
      .run(next, Number(next === null), this.now(), id)
  }

  previewed(person: string, media: string, ok: boolean) {
    this.db.prepare('UPDATE older_posts SET preview = ? WHERE person = ? AND media = ?').run(ok ? 1 : -1, person, media)
  }

  /* ---------- İndirme sırası ---------- */

  everything(id: string) {
    this.answered(id)
    this.people.folder(id)
    // Biten arşiv yeniden istenirse baştan geçer; inmiş dosyalar yeniden indirilmez.
    this.db.prepare(`UPDATE older SET cursor = CASE everything WHEN 'done' THEN NULL ELSE cursor END, everything = 'running', at = ? WHERE person = ?`).run(this.now(), id)
  }

  pick(id: string, posts: string[]) {
    this.answered(id)
    this.people.folder(id)
    const queue = this.db.prepare(`UPDATE older_posts SET state = 'queued', tries = 0, at = ? WHERE person = ? AND post = ?`)
    transaction(this.db, () => posts.forEach((post) => queue.run(this.now(), id, post)))
  }

  retry(id: string) {
    this.db.prepare(`UPDATE older_posts SET state = 'queued', tries = 0, at = ? WHERE person = ? AND state = 'failed'`).run(this.now(), id)
  }

  /** Kalan indirmeyi bırakır. "Hepsi" sonra yeniden istenirse kaldığı yerden sürer. */
  stop(id: string) {
    this.db.prepare(`UPDATE older SET everything = 'no' WHERE person = ? AND everything = 'running'`).run(id)
    this.db.prepare(`UPDATE older_posts SET state = 'new' WHERE person = ? AND state = 'queued'`).run(id)
  }

  wants = (id: string) => {
    const { everything, queued } = this.state(id)
    return everything === 'running' || queued > 0
  }

  pending = () => this.next() !== null

  /** Sıradaki parça: önce seçilenler, sonra "hepsi" denen kişiler. */
  next(): NonNullable<EngineJob['people']> | null {
    const pick = this.db
      .prepare(`SELECT o.person FROM older_posts o JOIN people p ON p.id = o.person WHERE o.state = 'queued' AND p.following = 1 ORDER BY o.at, o.taken_at DESC LIMIT 1`)
      .get() as { person: string } | undefined
    if (pick) {
      const pages = new Map<string | null, { post: string; date: number }[]>()
      const rows = this.db
        .prepare(`SELECT post, page, taken_at AS date FROM older_posts WHERE person = ? AND state = 'queued' ORDER BY taken_at DESC`)
        .all(pick.person) as { post: string; page: string | null; date: number }[]
      for (const { post, page, date } of rows) pages.set(page, [...(pages.get(page) ?? []), { post, date }])
      const folder = this.people.folder(pick.person)
      return [...pages].slice(0, GROUPS).map(([cursor, posts]) => ({ id: pick.person, folder, cursor, posts }))
    }
    const all = this.db
      .prepare(`SELECT o.person, o.cursor FROM older o JOIN people p ON p.id = o.person WHERE o.everything = 'running' AND p.following = 1 ORDER BY o.at LIMIT 1`)
      .get() as { person: string; cursor: string | null } | undefined
    return all ? [{ id: all.person, folder: this.people.folder(all.person), cursor: all.cursor }] : null
  }

  /** "Hepsi" bir sayfa ilerledi. İnemeyen dosyanın paylaşımı ayrıca denenmek üzere sıraya girer. */
  turned({ person, start, next, failed }: PageEnd) {
    transaction(this.db, () => {
      this.db.prepare(`UPDATE older SET cursor = ? WHERE person = ?`).run(next, person)
      if (next === null) this.db.prepare(`UPDATE older SET everything = 'done' WHERE person = ? AND everything = 'running'`).run(person)
      const again = this.db.prepare(
        `INSERT INTO older_posts (person, post, page, taken_at, state, at) VALUES (?, ?, ?, ?, 'queued', ?)
         ON CONFLICT(person, post) DO UPDATE SET state = 'queued', tries = 0, page = excluded.page, at = excluded.at`
      )
      for (const { post, date } of failed) again.run(person, post, start, date, this.now())
    })
  }

  picked({ person, got, failed, gone }: Picked) {
    transaction(this.db, () => {
      const done = this.db.prepare(`UPDATE older_posts SET state = ? WHERE person = ? AND post = ? AND state = 'queued'`)
      for (const post of got) done.run('new', person, post)
      for (const post of gone) done.run('gone', person, post)
      const miss = this.db.prepare(
        `UPDATE older_posts SET tries = tries + 1, state = CASE WHEN tries + 1 >= ${TRIES} THEN 'failed' ELSE 'queued' END WHERE person = ? AND post = ? AND state = 'queued'`
      )
      for (const post of failed) miss.run(person, post)
    })
  }

  /** Hesap bulunamadı ya da motor ilerlemedi: aynı iş sonsuza dek yinelenmesin. */
  giveUp(id: string) {
    this.db.prepare(`UPDATE older SET everything = 'no' WHERE person = ? AND everything = 'running'`).run(id)
    this.db.prepare(`UPDATE older_posts SET state = 'failed' WHERE person = ? AND state = 'queued'`).run(id)
  }
}
