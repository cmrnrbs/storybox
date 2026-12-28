import { nativeImage, net, protocol } from 'electron'
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs'
import { readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { Readable } from 'node:stream'
import type { FileEvent } from '../shared/types'
import type { Library } from './library'
import { dataPath } from './paths'
import type { People } from './people'
import { parseRange } from './range'

const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.heic': 'image/heic',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm'
}
const THUMB_WIDTH = 640

const avatarFile = (id: string) => dataPath('profil', `${id}.jpg`)
const olderFile = (person: string, media: string) => dataPath('eski', `${person}_${media}.jpg`)
const thumbFile = (person: string, media: string) => dataPath('onizleme', `${person}_${media}.jpg`)

export function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'ani', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
  ])
}

/** Profil fotoğrafı ve video kapağı yalnızca Instagram'ın medya sunucularından alınır. */
async function save(url: string, file: string): Promise<boolean> {
  const { protocol: scheme, hostname } = new URL(url)
  if (scheme !== 'https:' || !/(^|\.)(cdninstagram\.com|fbcdn\.net)$/.test(hostname)) return false
  const response = await net.fetch(url, { credentials: 'omit' })
  if (!response.ok) return false
  await writeFile(`${file}.part`, Buffer.from(await response.arrayBuffer()))
  await rename(`${file}.part`, file)
  return true
}

export class Assets {
  private fetching = false

  constructor(
    private readonly people: People,
    private readonly library: Library,
    private readonly onAvatars: () => void
  ) {
    mkdirSync(dataPath('profil'), { recursive: true })
    mkdirSync(dataPath('onizleme'), { recursive: true })
    mkdirSync(dataPath('eski'), { recursive: true })
  }

  /** Eksik profil fotoğraflarını sırayla getirir. */
  async fetchAvatars() {
    if (this.fetching) return
    this.fetching = true
    try {
      for (const { id, url } of this.people.avatarsToFetch()) {
        const ok = await save(url, avatarFile(id)).catch(() => false)
        if (!ok) continue
        this.people.avatarSaved(id)
        this.onAvatars()
      }
    } finally {
      this.fetching = false
    }
  }

  fetchPoster(event: FileEvent) {
    if (event.video && event.poster) void save(event.poster, thumbFile(event.person, event.media)).catch(() => false)
  }

  /** Seçim penceresindeki küçük görsel; paylaşımın kendisi inmez. */
  async fetchOlder(person: string, media: string, url: string | null): Promise<boolean> {
    if (existsSync(olderFile(person, media))) return true
    return url ? save(url, olderFile(person, media)).catch(() => false) : false
  }

  /** Listesi eskimiş önizlemeleri siler. */
  async clearOlder(kept: Set<string>) {
    for (const name of await readdir(dataPath('eski')))
      if (!kept.has(name.replace(/\.jpg.*$/, ''))) await rm(dataPath('eski', name), { force: true })
  }

  serve() {
    protocol.handle('ani', async (request) => {
      const { host, pathname } = new URL(request.url)
      const [person, media] = pathname.slice(1).split('/')
      if (!/^\d+$/.test(person ?? '') || (media !== undefined && !/^\w+$/.test(media))) return notFound()
      if (host === 'avatar') return file(avatarFile(person), request)
      if (host === 'older') return media ? file(olderFile(person, media), request) : notFound()
      const found = media ? this.library.file(person, media) : null
      if (!found) return notFound()
      if (host === 'thumb') return this.thumb(person, media, found, request)
      return host === 'media' ? file(found.path, request) : notFound()
    })
  }

  private async thumb(person: string, media: string, source: { path: string; video: boolean }, request: Request) {
    const cached = thumbFile(person, media)
    if (existsSync(cached)) return file(cached, request)
    if (source.video) return notFound()
    const image = nativeImage.createFromBuffer(await readFile(source.path).catch(() => Buffer.alloc(0)))
    // Electron'un çözemediği biçimlerde (ör. webp) özgün dosya gösterilir.
    if (image.isEmpty() || image.getSize().width <= THUMB_WIDTH) return file(source.path, request)
    await writeFile(cached, image.resize({ width: THUMB_WIDTH, quality: 'good' }).toJPEG(82))
    return file(cached, request)
  }
}

const notFound = () => new Response(null, { status: 404 })

/** Videolarda ileri geri sarma için parça parça okuma desteklenir. */
function file(path: string, request: Request): Response {
  let size: number
  try {
    size = statSync(path).size
  } catch {
    return notFound()
  }
  const headers: Record<string, string> = {
    'Content-Type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache'
  }
  const range = parseRange(request.headers.get('range'), size)
  const { start, end } = range ?? { start: 0, end: size - 1 }
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  headers['Content-Length'] = String(end - start + 1)
  const body = size ? (Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream) : null
  return new Response(body, { status: range ? 206 : 200, headers })
}
