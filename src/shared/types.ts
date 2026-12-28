export type StopReason =
  | 'login' | 'challenge' | 'limit' | 'blocked' | 'network' | 'engine' | 'disk' | 'crash' | 'cancelled'

/* ---------- Motor protokolü ---------- */

export interface IgUser {
  id: string
  username?: string
  full_name?: string
  is_private?: boolean
  is_verified?: boolean
  is_business?: boolean
  account_type?: number | null
  category?: string | null
  profile_pic_url?: string
  follower_count?: number | null
  latest_reel_media?: number | null
  media_count?: number | null
}

export type MediaKind = 'story' | 'post'

export interface FileEvent {
  t: 'file'
  person: string
  kind: MediaKind
  fresh: boolean
  post: string
  media: string
  num: number
  count: number
  path: string
  date: number | null
  video: boolean
  poster?: string | null
  width: number | null
  height: number | null
  caption: string
  author: string | null
  url: string | null
}

export type EngineEvent =
  | FileEvent
  | { t: 'user'; user: IgUser }
  | { t: 'tray'; person: string; latest: number | null }
  | { t: 'begin'; person: string; kind: MediaKind }
  | { t: 'post'; person: string; post: string; count: number }
  | { t: 'failed'; person: string; media: string }
  | { t: 'missing'; person: string; message: string }
  | { t: 'end'; person: string; kind: MediaKind; complete: boolean }
  | {
      t: 'older'; person: string; post: string; media: string; page: string | null; date: number; count: number
      video: boolean; pinned: boolean; caption: string; url: string; preview: string | null
    }
  /** Bir paylaşım sayfası bitti; next boşsa başka sayfa yok. */
  | { t: 'page'; person: string; start: string | null; next: string | null; failed: { post: string; date: number }[] }
  | { t: 'picked'; person: string; got: string[]; failed: string[]; gone: string[] }
  | { t: 'stop'; reason: StopReason; message: string }
  | { t: 'done' }
  | { t: 'clock'; last_request: number }
  | { t: 'exit'; seconds: number }
  | { t: 'version'; version: string }

export interface EngineJob {
  mode: 'following' | 'info' | 'tray' | 'stories' | 'posts' | 'browse' | 'older' | 'version'
  people?: { id: string; folder?: string; since?: number; cursor?: string | null; posts?: { post: string; date: number }[] }[]
  /** browse ve older: bu işte istenecek en çok sayfa (12 paylaşım). */
  pages?: number
  root?: string
  archive?: string
}

export type EngineResult = { ok: true } | { ok: false; reason: StopReason; message: string }

/* ---------- Arayüzün gördüğü veriler ---------- */

export type AccountKind = 'personal' | 'creator' | 'business' | 'unknown'

export interface Person {
  id: string
  username: string
  name: string
  private: boolean
  verified: boolean
  kind: AccountKind
  followers: number | null
  stories: boolean
  posts: boolean
  isNew: boolean
  /** Seçildi ama henüz ilk kez bakılmadı. */
  waiting: boolean
  /** Onaydan sonra kişisel olduğu anlaşılan, henüz karar verilmemiş kişi. */
  suggested: boolean
  following: boolean
  avatar: number | null
  /** Takip sırası: 0 en son takip edilen. Liste yenilenene kadar boş olabilir. */
  rank: number | null
  files: number
  /** Kartta görünen son dosyalar; yalnızca listede dolu gelir. */
  recent: { person: string; media: string; video: boolean; seen: boolean }[]
}

/** Seçiliyken takip listesinden düşen kişi. */
export interface Lost {
  id: string
  username: string
}

export interface MediaItem {
  person: string
  media: string
  num: number
  video: boolean
  width: number | null
  height: number | null
  takenAt: number
  seen: boolean
}

/** Bir paylaşımın tamamı ya da bir kişinin hikâyeleri. */
export interface Entry {
  key: string
  kind: MediaKind
  person: string
  username: string
  name: string
  avatar: number | null
  takenAt: number
  caption: string
  author: string | null
  url: string | null
  /** Instagram'daki öğe sayısı; items daha kısaysa indirme eksiktir. */
  expected: number
  items: MediaItem[]
}

/** Seçim penceresinde görünen eski paylaşım. */
export interface OlderPost {
  person: string
  post: string
  media: string
  takenAt: number
  count: number
  video: boolean
  caption: string
  url: string
  /** 0 geliyor, 1 hazır, -1 alınamadı */
  preview: number
  state: 'new' | 'queued' | 'saved' | 'failed' | 'gone'
}

export interface OlderState {
  /** Kullanıcı bu kişi için soruyu yanıtladı mı? */
  asked: boolean
  everything: 'no' | 'running' | 'done'
  queued: number
  failed: number
  /** Arşivdeki ve Instagram'daki paylaşım sayısı. */
  saved: number
  total: number | null
  /** Liste ya da paylaşım sayısı isteniyor. */
  loading: boolean
  /** Saatlik sınır doldu; indirmenin süreceği an. */
  resumesAt: number | null
}

export interface OlderList {
  posts: OlderPost[]
  ended: boolean
  loading: boolean
  error: StopReason | null
}

export type Task = 'people' | 'types' | 'stories' | 'posts' | 'browse' | 'older'

export interface Activity {
  task: Task
  done: number
  total: number | null
  /** Bu taramada inen yeni dosya sayısı. */
  files: number
}

export interface Run {
  task: Task
  at: number
  files: number
  result: 'ok' | StopReason
}

export interface AppState {
  loggedIn: boolean
  /** Kişi seçimi onaylandı mı? Onaydan önce içerik indirilmez. */
  confirmed: boolean
  paused: boolean
  halt: { reason: StopReason; at: number } | null
  activity: Activity | null
  nextAt: number | null
  lastScanAt: number | null
  peopleLoaded: boolean
  untyped: number
  suggested: number
  selected: { stories: number; posts: number; people: number }
  /** Seçiliyken listeden düşen, kullanıcının henüz "Tamam" demediği kişiler. */
  lost: Lost[]
  archive: { files: number; bytes: number; today: number }
  /** Bugün sayfasındaki izlenmemiş hikâye sayısı. */
  unseen: number
  /** storyHours sıfırsa tarama elle yapılır. */
  settings: { folder: string; storyHours: number; openAtLogin: boolean }
  /** Uygulamanın kendi sürümü. */
  version: string
  engine: { version: string | null; updated: boolean }
  runs: Run[]
}

export type Topic = 'state' | 'people' | 'library' | 'older'

export interface MonthDay {
  day: number
  count: number
  cover: { person: string; media: string; video: boolean }
}

export interface Api {
  platform: string
  state(): Promise<AppState>
  login(): Promise<void>
  logout(): Promise<void>
  people(): Promise<Person[]>
  select(ids: string[], change: { stories?: boolean; posts?: boolean }): Promise<void>
  confirm(): Promise<void>
  refreshPeople(): Promise<void>
  dismissLost(): Promise<void>
  scanNow(): Promise<void>
  pause(paused: boolean): Promise<void>
  resume(): Promise<void>
  recentStories(): Promise<Entry[]>
  feed(before: number | null): Promise<Entry[]>
  person(id: string): Promise<{ person: Person; entries: Entry[]; older: OlderState } | null>
  /** Paylaşım sayısını öğrenir; liste istemez. */
  olderCount(id: string): Promise<void>
  olderAnswered(id: string): Promise<void>
  olderList(id: string): Promise<OlderList>
  olderOpen(id: string): Promise<void>
  /** Listeyi bir parça daha uzatır. */
  olderMore(id: string): Promise<void>
  olderClose(): Promise<void>
  olderAll(id: string): Promise<void>
  olderPick(id: string, posts: string[]): Promise<void>
  olderRetry(id: string): Promise<void>
  olderStop(id: string): Promise<void>
  month(year: number, month: number): Promise<MonthDay[]>
  day(year: number, month: number, day: number): Promise<Entry[]>
  memories(): Promise<Entry[]>
  markSeen(person: string, media: string[]): Promise<void>
  reveal(person: string, media: string): Promise<void>
  openFolder(): Promise<void>
  chooseFolder(): Promise<void>
  setStoryHours(hours: number): Promise<void>
  setOpenAtLogin(open: boolean): Promise<void>
  updateEngine(): Promise<{ status: 'current' | 'updated' | 'failed'; version: string | null }>
  onChange(listener: (topics: Topic[]) => void): () => void
}
