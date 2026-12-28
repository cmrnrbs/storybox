import { DatabaseSync } from 'node:sqlite'

const SCHEMA = [
  `CREATE TABLE people (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    private INTEGER NOT NULL DEFAULT 0,
    verified INTEGER NOT NULL DEFAULT 0,
    business INTEGER NOT NULL DEFAULT 0,
    account_type INTEGER,
    followers INTEGER,
    typed_at INTEGER,
    avatar_url TEXT,
    avatar_at INTEGER,
    following INTEGER NOT NULL DEFAULT 1,
    is_new INTEGER NOT NULL DEFAULT 0,
    decided INTEGER NOT NULL DEFAULT 0,
    stories INTEGER NOT NULL DEFAULT 0,
    posts INTEGER NOT NULL DEFAULT 0,
    folder TEXT UNIQUE COLLATE NOCASE,
    latest_reel INTEGER,
    story_until INTEGER NOT NULL DEFAULT 0,
    posts_since INTEGER,
    posts_at INTEGER,
    posts_tried_at INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE media (
    person TEXT NOT NULL REFERENCES people(id),
    media TEXT NOT NULL,
    kind TEXT NOT NULL,
    post TEXT NOT NULL,
    num INTEGER NOT NULL,
    count INTEGER NOT NULL,
    path TEXT NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    taken_at INTEGER NOT NULL,
    saved_at INTEGER NOT NULL,
    video INTEGER NOT NULL DEFAULT 0,
    width INTEGER,
    height INTEGER,
    caption TEXT NOT NULL DEFAULT '',
    author TEXT,
    url TEXT,
    seen INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (person, media)
  );
  CREATE INDEX media_time ON media(kind, taken_at);
  CREATE INDEX media_post ON media(person, post);
  CREATE TABLE runs (task TEXT NOT NULL, at INTEGER NOT NULL, files INTEGER NOT NULL, result TEXT NOT NULL);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  `ALTER TABLE media ADD COLUMN gone INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE people ADD COLUMN added_at INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE people ADD COLUMN story_due INTEGER NOT NULL DEFAULT 0;`,
  // Takip sırası listeyle birlikte gelir; var olan listeler bir kez yeniden alınır.
  `ALTER TABLE people ADD COLUMN follow_rank INTEGER;
  DELETE FROM kv WHERE key = 'peopleAt';`,
  // Kişinin art arda kaç liste yenilemesinde bulunamadığı.
  `ALTER TABLE people ADD COLUMN missing INTEGER NOT NULL DEFAULT 0;`,
  // Seçimden önceki paylaşımlar: kişinin durumu ve listelenen ya da sıradaki paylaşımlar.
  `ALTER TABLE people ADD COLUMN post_count INTEGER;
  CREATE TABLE older (
    person TEXT PRIMARY KEY REFERENCES people(id),
    asked INTEGER NOT NULL DEFAULT 0,
    listed_at INTEGER,
    list_cursor TEXT,
    list_ended INTEGER NOT NULL DEFAULT 0,
    everything TEXT NOT NULL DEFAULT 'no',
    cursor TEXT,
    at INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE older_posts (
    person TEXT NOT NULL REFERENCES people(id),
    post TEXT NOT NULL,
    media TEXT NOT NULL DEFAULT '',
    page TEXT,
    taken_at INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 1,
    video INTEGER NOT NULL DEFAULT 0,
    caption TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    listed INTEGER NOT NULL DEFAULT 0,
    preview INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'new',
    tries INTEGER NOT NULL DEFAULT 0,
    at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (person, post)
  );`
]

export function openDatabase(file: string): DatabaseSync {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  for (let version = user_version; version < SCHEMA.length; version++) {
    transaction(db, () => db.exec(`${SCHEMA[version]} PRAGMA user_version = ${version + 1};`))
  }
  return db
}

export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN')
  try {
    const value = work()
    db.exec('COMMIT')
    return value
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export interface Stored {
  confirmedAt: number | null
  paused: boolean
  halt: { reason: import('../shared/types').StopReason; at: number } | null
  folder: string | null
  /** Hikâyelere kaç saatte bir bakılacağı. Sıfır: elle, yalnızca kullanıcı isteyince. */
  storyHours: number
  peopleAt: number | null
  storiesAt: number | null
  /** Oturumun hangi hesaba ait olduğu; hesap değişirse kişi listesi yenilenir. */
  account: string | null
  /** Pencere kapanınca arka planda çalıştığı bir kez söylendi mi? */
  hideNoticed: boolean
}

const DEFAULTS: Stored = {
  confirmedAt: null, paused: false, halt: null, folder: null, storyHours: 0, peopleAt: null, storiesAt: null, account: null,
  hideNoticed: false
}

export class Settings {
  private readonly values: Stored
  constructor(private readonly db: DatabaseSync) {
    const rows = db.prepare('SELECT key, value FROM kv').all() as { key: string; value: string }[]
    this.values = { ...DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)])) }
  }
  get<K extends keyof Stored>(key: K): Stored[K] {
    return this.values[key]
  }
  set<K extends keyof Stored>(key: K, value: Stored[K]) {
    this.values[key] = value
    this.db.prepare('INSERT OR REPLACE INTO kv VALUES (?, ?)').run(key, JSON.stringify(value))
  }
}
