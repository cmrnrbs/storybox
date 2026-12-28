// Gerçek motorun yerine geçer: aynı protokol, ağ yok. Senaryo FAKE_ENGINE ile seçilir.
import { createInterface } from 'node:readline'
const emit = (t, data = {}) => process.stdout.write(JSON.stringify({ t, ...data }) + '\n')
const [line] = await new Promise((resolve) => createInterface({ input: process.stdin }).once('line', (l) => resolve([l])))
const job = JSON.parse(line)
const scenario = process.env.FAKE_ENGINE ?? 'ok'
emit('begin', { person: '1', kind: 'story', echo: job, at: Date.now() })
if (scenario === 'hang') setInterval(() => {}, 1000)
else if (scenario === 'crash') {
  process.stderr.write('Traceback: bozuldu')
  process.exit(3)
} else {
  await new Promise((r) => setTimeout(r, 40))
  if (scenario === 'app') await play()
  if (scenario === 'app' && process.env.FAKE_STOP === job.mode) {
    emit('stop', { reason: 'limit', message: '429' })
    process.exit(0)
  }
  if (scenario === 'limit') emit('stop', { reason: 'limit', message: '429' })
  else emit('done')
  emit('clock', { last_request: (job.last_request ?? 0) + 100 })
  emit('exit', { seconds: 0, at: Date.now() })
}

/** Uygulama testleri: 60 kişilik uydurma takip listesi, çizilmiş görseller. */
async function play() {
  const { copyFileSync, mkdirSync } = await import('node:fs')
  const { join } = await import('node:path')
  const fixtures = join(import.meta.dirname, 'fixtures')
  const first = ['Ayşe', 'Mehmet', 'Zeynep', 'İpek', 'Can', 'Elif', 'Burak', 'Deniz', 'Selin', 'Oğuz', 'Naz', 'Kerem', 'Derya', 'Umut', 'Ece']
  const last = ['Yıldız', 'Kaya', 'Şahin', 'Çelik']
  const ascii = (t) => t.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, '')
  const users = Array.from({ length: 60 }, (_, i) => {
    const shop = i % 10 === 7
    const name = shop ? `${last[i % 4]} Kahve` : `${first[i % 15]} ${last[(i >> 2) % 4]}`
    return { id: String(101 + i), username: shop ? `${ascii(last[i % 4])}kahve${i}` : `${ascii(first[i % 15])}.${ascii(last[(i >> 2) % 4])}${i > 14 ? i : ''}`, full_name: name, is_private: i % 3 === 0 && !shop && i % 10 !== 4, is_verified: i % 20 === 4 }
  })
  const type = (id) => {
    const i = Number(id) - 101
    return i % 10 === 7 ? { is_business: true, account_type: 2, follower_count: 18400 } : i % 10 === 4 ? { account_type: 3, follower_count: 231000 } : { account_type: 1, follower_count: 420 }
  }
  const now = Math.floor(Date.now() / 1000)
  if (job.mode === 'following') for (const user of users) if (user.username !== process.env.FAKE_MISSING) emit('user', { user })
  if (job.mode === 'tray') for (const u of users.slice(0, 24)) emit('tray', { person: u.id, latest: now - 600 })
  if (job.mode === 'browse' || job.mode === 'older') return old()
  for (const person of job.people ?? []) {
    const i = Number(person.id) - 101
    const user = users[i]
    if (job.mode === 'info') emit('user', { user: { ...user, ...type(person.id) } })
    if (job.mode !== 'stories' && job.mode !== 'posts') continue
    const story = job.mode === 'stories'
    const file = (post, num, count, source, date, caption, saved = true) => {
      const video = source.endsWith('.mp4')
      const dir = join(job.root, person.folder, story ? 'hikayeler' : 'paylasimlar', story ? 'gun' : post)
      const media = `${person.id}${post}${num}`
      const path = join(dir, `${story ? media : num}.${video ? 'mp4' : 'jpg'}`)
      mkdirSync(dir, { recursive: true })
      copyFileSync(join(fixtures, source), path)
      const [width, height] = { story: [720, 1280], tall: [720, 900], square: [720, 720], wide: [720, 540] }[source.split(/[-.]/)[1]] ?? [360, 640]
      if (saved) emit('file', { person: person.id, kind: story ? 'story' : 'post', fresh: true, post, media, num, count, path, date, video, poster: null, width, height, caption, author: user.username, url: `https://www.instagram.com/p/${post}/` })
    }
    if (story) for (let n = 0; n <= i % 4; n++) file('9', n, 1, i === 0 && n === 0 ? 'clip.mp4' : `${(i + n * 3) % 8}-story.jpg`, now - 900 * (i + 1) - n * 300, '')
    else if (i % 2 === 0 || i < 9) {
      const shape = (k) => `${k % 8}-${k % 2 ? 'square' : k % 4 ? 'tall' : 'wide'}.jpg`
      const captions = ['Hafta sonu kaçamağı', '', 'Uzun zamandır beklediğimiz gün.\nİyi ki geldiniz!', 'Akşamüstü']
      const count = [3, 1, 10, 1, 2][i % 5]
      emit('post', { person: person.id, post: `1${i}`, count })
      for (let n = 1; n <= count; n++) if (!(i === 5 && n === 2)) file(`1${i}`, n, count, i === 2 && n === 2 ? 'clip.mp4' : shape(i + n - 1), now - 2400 * (i + 1), captions[i % 4])
      if (i < 6) {
        const date = new Date(now * 1000)
        file(`2${i}`, 1, 1, shape(i + 3), now - 86400 * (3 * i + 2), 'Geçen haftadan')
        if (i < 3) file(`3${i}`, 1, 1, shape(i + 5), Math.floor(date.setFullYear(date.getFullYear() - 1) / 1000), 'Geçen yıl')
      }
    }
    if (process.env.FAKE_DELAY) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_DELAY)))
    emit('end', { person: person.id, kind: story ? 'story' : 'post', complete: true })
  }

  /** Eski paylaşımlar: kişi başına 40 tane, 12'şerlik sayfalarda. Önizlemeler gerçekte Instagram'dan gelir, burada yerine konur. */
  async function old() {
    const wait = () => new Promise((r) => setTimeout(r, Number(process.env.FAKE_DELAY ?? 0)))
    const all = Array.from({ length: 40 }, (_, n) => ({
      post: `E${n}`, date: now - 86400 * (20 + n * 9), count: [1, 4, 1, 1, 7][n % 5], source: n === 3 ? 'clip.mp4' : `${n % 8}-${n % 2 ? 'square' : n % 4 ? 'tall' : 'wide'}.jpg`,
      caption: ['Yaz sonu', '', 'Uzun bir yolun ardından nihayet deniz. Bir haftalık tatilin en güzel günü buydu.'][n % 3]
    }))
    for (const person of job.people) {
      const user = users[Number(person.id) - 101]
      const save = (p) => {
        const dir = join(job.root, person.folder, 'paylasimlar', p.post)
        mkdirSync(dir, { recursive: true })
        for (let num = 1; num <= p.count; num++) {
          const source = num === 1 ? p.source : `${num % 8}-${num % 2 ? 'square' : num % 4 ? 'tall' : 'wide'}.jpg`
          const video = source.endsWith('.mp4')
          const path = join(dir, `${num}.${video ? 'mp4' : 'jpg'}`)
          copyFileSync(join(fixtures, source), path)
          emit('file', { person: person.id, kind: 'post', fresh: true, post: p.post, media: `${person.id}${p.post}${num}`, num, count: p.count, path, date: p.date, video, poster: null, width: 720, height: 720, caption: p.caption, author: user.username, url: '' })
        }
        emit('post', { person: person.id, post: p.post, count: p.count })
      }
      if (job.mode === 'browse') emit('user', { user: { ...user, ...type(person.id), media_count: all.length } })
      if (person.posts) {
        const asked = person.posts.map((p) => p.post)
        for (const p of all) if (asked.includes(p.post)) save(p)
        emit('picked', { person: person.id, got: asked, failed: [], gone: [] })
        await wait()
        continue
      }
      let at = Number(person.cursor ?? 0)
      for (let left = job.pages; left > 0 && at < all.length; left--, at += 12) {
        const start = at ? String(at) : null
        for (const p of all.slice(at, at + 12)) {
          if (job.mode === 'older') save(p)
          else {
            const media = `${person.id}9${p.post.slice(1)}`
            const has = p.post !== 'E7'
            if (has) copyFileSync(join(fixtures, p.source === 'clip.mp4' ? '3-square.jpg' : p.source), join(process.env.STORYBOX_DATA, 'eski', `${person.id}_${media}.jpg`))
            emit('older', { person: person.id, post: p.post, media, page: start, date: p.date, count: p.count, video: p.source === 'clip.mp4', pinned: false, caption: p.caption, url: `https://www.instagram.com/p/${p.post}/`, preview: null })
          }
        }
        await wait()
        emit('page', { person: person.id, start, next: at + 12 < all.length ? String(at + 12) : null, failed: [] })
      }
    }
  }
}
