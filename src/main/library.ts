import { statSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Entry, FileEvent, MediaItem, MediaKind, MonthDay } from '../shared/types'
import { transaction } from './db'

interface Row {
  person: string
  media: string
  kind: MediaKind
  post: string
  num: number
  count: number
  path: string
  taken_at: number
  video: number
  width: number | null
  height: number | null
  caption: string
  author: string | null
  url: string | null
  seen: number
  username: string
  name: string
  avatar_at: number | null
  deleted: number
}

// Kullanıcının klasörden sildiği dosyalar hiçbir ekranda görünmez.
const SELECT = `SELECT m.*, p.username, p.name, p.avatar_at,
  (SELECT count(*) FROM media g WHERE g.person = m.person AND g.post = m.post AND g.gone = 1) AS deleted
  FROM (SELECT * FROM media WHERE gone = 0) m JOIN people p ON p.id = m.person`
const PAGE = 24
const RECENT = 2 * 86400

export class Library {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number
  ) {}

  /** Dosyayı kaydeder; daha önce kayıtlı değilse true döndürür. */
  add(event: FileEvent): boolean {
    let size = 0
    try {
      size = statSync(event.path).size
    } catch {
      return false
    }
    const known = this.db.prepare('SELECT 1 FROM media WHERE person = ? AND media = ?').get(event.person, event.media)
    this.db
      .prepare(
        `INSERT INTO media (person, media, kind, post, num, count, path, size, taken_at, saved_at, video, width, height, caption, author, url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(person, media) DO UPDATE SET path = excluded.path, size = excluded.size, count = excluded.count, gone = 0`
      )
      .run(
        event.person, event.media, event.kind, event.post, event.num, event.count, event.path, size,
        event.date ?? this.now(), this.now(), Number(event.video), event.width, event.height, event.caption, event.author, event.url
      )
    return !known
  }

  /**
   * Klasörden silinen dosyaları gizler, geri konanları yeniden gösterir. Arşiv klasörünün
   * kendisi yoksa (ör. çıkarılmış disk) hiçbir şeye dokunmaz. Değişen dosya sayısını döndürür.
   */
  async checkFiles(): Promise<number> {
    const rows = this.db.prepare('SELECT person, media, path, gone FROM media').all() as unknown as
      { person: string; media: string; path: string; gone: number }[]
    const roots = new Map<string, Promise<boolean | null>>()
    const changed: typeof rows = []
    for (let i = 0; i < rows.length; i += 100)
      await Promise.all(rows.slice(i, i + 100).map(async (row) => {
        // <arşiv>/<kişi>/<tür>/<gün>/<dosya>
        const root = dirname(dirname(dirname(dirname(row.path))))
        if (!roots.has(root)) roots.set(root, present(root))
        if (!(await roots.get(root))) return
        const here = await present(row.path)
        if (here !== null && here === !!row.gone) changed.push({ ...row, gone: Number(!here) })
      }))
    if (changed.length)
      transaction(this.db, () => {
        const update = this.db.prepare('UPDATE media SET gone = ? WHERE person = ? AND media = ? AND path = ?')
        for (const row of changed) update.run(row.gone, row.person, row.media, row.path)
      })
    return changed.length
  }

  file(person: string, media: string): { path: string; video: boolean } | null {
    const row = this.db.prepare('SELECT path, video FROM media WHERE person = ? AND media = ?').get(person, media) as
      | { path: string; video: number }
      | undefined
    return row ? { path: row.path, video: !!row.video } : null
  }

  totals() {
    return this.db
      .prepare('SELECT count(*) AS files, coalesce(sum(size), 0) AS bytes, count(*) FILTER (WHERE saved_at >= ?) AS today FROM media WHERE gone = 0')
      .get(new Date(this.now() * 1000).setHours(0, 0, 0, 0) / 1000) as { files: number; bytes: number; today: number }
  }

  unseen(): number {
    const row = this.db.prepare(`SELECT count(*) AS n FROM media WHERE kind = 'story' AND gone = 0 AND seen = 0 AND taken_at > ?`)
    return (row.get(this.now() - RECENT) as { n: number }).n
  }

  markSeen(person: string, media: string[]) {
    const update = this.db.prepare('UPDATE media SET seen = 1 WHERE person = ? AND media = ?')
    for (const id of media) update.run(person, id)
  }

  /** Son iki günün hikâyeleri kişi kişi; izlenmemişler önde. */
  recentStories(): Entry[] {
    const entries = this.group(
      this.rows(`WHERE m.kind = 'story' AND m.taken_at > ? ORDER BY m.taken_at, m.num`, this.now() - RECENT),
      (r) => r.person
    )
    const fresh = (e: Entry) => Number(e.items.some((i) => !i.seen))
    return entries.sort((a, b) => fresh(b) - fresh(a) || b.takenAt - a.takenAt)
  }

  feed(before: number | null): Entry[] {
    const keys = this.db
      .prepare(
        `SELECT person, post, max(taken_at) AS at FROM media WHERE kind = 'post' AND gone = 0
         GROUP BY person, post HAVING at < ? ORDER BY at DESC LIMIT ?`
      )
      .all(before ?? Number.MAX_SAFE_INTEGER, PAGE) as { person: string; post: string }[]
    return keys.flatMap(({ person, post }) =>
      this.group(this.rows('WHERE m.person = ? AND m.post = ? ORDER BY m.num', person, post), (r) => r.post)
    )
  }

  /** Kişinin bütün arşivi: her paylaşım ve her günün hikâyeleri birer kayıt. */
  ofPerson(id: string): Entry[] {
    return this.byEntry(this.rows('WHERE m.person = ? ORDER BY m.taken_at, m.num', id))
  }

  month(year: number, month: number): MonthDay[] {
    const rows = this.rows(
      'WHERE m.taken_at >= ? AND m.taken_at < ? ORDER BY m.taken_at',
      seconds(year, month, 1), seconds(year, month + 1, 1)
    )
    const days = new Map<number, MonthDay>()
    for (const row of rows) {
      const day = new Date(row.taken_at * 1000).getDate()
      const cover = { person: row.person, media: row.media, video: !!row.video }
      const found = days.get(day)
      if (!found) days.set(day, { day, count: 1, cover })
      else {
        found.count++
        if (found.cover.video && !row.video) found.cover = cover
      }
    }
    return [...days.values()]
  }

  day(year: number, month: number, day: number): Entry[] {
    return this.byEntry(
      this.rows(
        'WHERE m.taken_at >= ? AND m.taken_at < ? ORDER BY m.taken_at, m.num',
        seconds(year, month, day), seconds(year, month, day + 1)
      )
    )
  }

  /** Önceki yılların bugünü. */
  memories(): Entry[] {
    const today = new Date(this.now() * 1000)
    const key = `${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    return this.byEntry(
      this.rows(
        `WHERE strftime('%m-%d', m.taken_at, 'unixepoch', 'localtime') = ? AND m.taken_at < ? ORDER BY m.taken_at, m.num`,
        key, seconds(today.getFullYear(), today.getMonth() + 1, 1)
      )
    )
  }

  private rows(tail: string, ...params: (string | number)[]): Row[] {
    return this.db.prepare(`${SELECT} ${tail}`).all(...params) as unknown as Row[]
  }

  private byEntry(rows: Row[]): Entry[] {
    return this.group(rows, (r) =>
      r.kind === 'post' ? `${r.person}/${r.post}` : `${r.person}/${new Date(r.taken_at * 1000).toDateString()}`
    ).sort((a, b) => b.takenAt - a.takenAt)
  }

  private group(rows: Row[], keyOf: (row: Row) => string): Entry[] {
    const entries = new Map<string, Entry>()
    for (const row of rows) {
      const key = `${row.kind}:${keyOf(row)}`
      let entry = entries.get(key)
      if (!entry) {
        entry = {
          key, kind: row.kind, person: row.person, username: row.username, name: row.name, avatar: row.avatar_at,
          takenAt: row.taken_at, caption: row.caption, author: row.author, url: row.url,
          expected: row.kind === 'post' ? row.count - row.deleted : 0, items: []
        }
        entries.set(key, entry)
      }
      entry.takenAt = Math.max(entry.takenAt, row.taken_at)
      entry.items.push(item(row))
    }
    for (const entry of entries.values()) if (entry.kind === 'story') entry.expected = entry.items.length
    return [...entries.values()]
  }
}

/** Var mı? Yalnızca "yok" yanıtı kesindir; izin gibi hatalarda null döner. */
const present = (path: string): Promise<boolean | null> =>
  stat(path).then(() => true, (error: NodeJS.ErrnoException) => (error.code === 'ENOENT' || error.code === 'ENOTDIR' ? false : null))

const seconds = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day).getTime() / 1000)

const item = (row: Row): MediaItem => ({
  person: row.person, media: row.media, num: row.num, video: !!row.video, width: row.width, height: row.height,
  takenAt: row.taken_at, seen: !!row.seen
})
