import { Check, CircleAlert, Clock, Download, ExternalLink, Hand, History, ImageOff, Images, Layers, Play, RotateCw, Square, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { AppState, OlderPost, OlderState, Person } from '../../shared/types'
import { Face, ViewerTitle } from './bits'
import { useLive } from './live'
import { Bar } from './Shell'
import { count, duration, longDate, olderMinutes, STOPPED, upcoming } from './text'

const inArchive = ({ saved }: OlderState) => (saved ? `${count(saved)} tanesi arşivinde` : 'hiçbiri arşivinde değil')
const howMany = (older: OlderState) =>
  older.total === null ? null : `Instagram’da ${count(older.total)} paylaşımı var, ${inArchive(older)}.`

/** İndirme şu an ilerleyemiyorsa nedeni. */
const stuck = (state: AppState) =>
  !state.loggedIn ? 'Devam etmek için Instagram’a yeniden giriş yap.'
    : state.halt ? `${STOPPED[state.halt.reason].title}. ${STOPPED[state.halt.reason].body}`
    : state.paused ? 'İndirme duraklatıldı, “Devam et” deyince sürer.'
    : null

/** Kişinin sayfası ilk açıldığında sorulan soru. */
export function OlderAsk({ person, older, state, all, pick, close }: {
  person: Person; older: OlderState; state: AppState; all: () => void; pick: () => void; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  // Elle taramada profil açmak Instagram'a istek göndermez; sayı, indirme seçilince öğrenilir.
  const manual = state.settings.storyHours === 0
  useEffect(() => {
    dialog.current?.showModal()
    dialog.current?.focus()
    if (older.total === null && !manual) void window.api.olderCount(person.id)
  }, [])
  const left = older.total === null ? null : Math.max(0, older.total - older.saved)
  return (
    <dialog ref={dialog} tabIndex={-1} className="ask" aria-labelledby="ask-title" onClose={close} onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="in-ask">
        <Face on id={person.id} name={person.username} at={person.avatar} size={64} />
        <h2 id="ask-title">Eski paylaşımları da indirelim mi?</h2>
        <p><b>{person.username}</b> {older.total !== null ? `hesabında ${count(older.total)} paylaşım var, ${inArchive(older)}.` : manual ? 'hesabının eskiden yaptığı paylaşımları da arşivine ekleyebilirsin.' : stuck(state) ? 'hesabındaki paylaşım sayısı henüz bilinmiyor.' : 'hesabındaki paylaşım sayısına bakılıyor…'}</p>
        <div className="choices">
          <button onClick={all}>
            <Images size={24} strokeWidth={1.8} aria-hidden />
            <strong>Hepsini indir</strong>
            <span>{left ? `En az ${duration(olderMinutes(left))} sürer. ` : ''}Arka planda, kendiliğinden iner.</span>
          </button>
          <button onClick={pick}>
            <Hand size={24} strokeWidth={1.8} aria-hidden />
            <strong>Seçerek indir</strong>
            <span>Paylaşımlarını gör, yalnızca işaretlediklerin insin.</span>
          </button>
        </div>
        <button className="later" onClick={close}>Şimdi değil</button>
        {/* Bu yanıt yeni paylaşımların inmesini değiştirmez. */}
        <small>{!person.posts ? 'Yeni paylaşımlarının inmesi kapalı; bu seçim onu değiştirmez.' : manual ? 'Yeni paylaşımları zaten her taramada iniyor.' : 'Yeni paylaşımları zaten kendiliğinden iniyor.'}</small>
      </div>
    </dialog>
  )
}

/** Kişi sayfasındaki kalıcı satır: durum ve düğmeler. */
export function OlderPanel({ person, older, state, all, pick }: {
  person: Person; older: OlderState; state: AppState; all: () => void; pick: () => void
}) {
  const running = older.everything === 'running'
  const busy = running || older.queued > 0
  const held = busy ? stuck(state) : null
  let title = 'Eski paylaşımlar'
  let body: ReactNode = howMany(older) ?? 'Seçim gününden önceki paylaşımları da arşivine ekleyebilirsin.'
  if (busy) {
    title = running ? 'Eski paylaşımların hepsi iniyor' : `Seçtiğin ${count(older.queued)} paylaşım iniyor`
    if (state.activity?.task !== 'older') title = title.replace('iniyor', 'sırada')
    body = held ?? (older.resumesAt ? `Hesabını yormamak için ara verildi, ${upcoming(older.resumesAt)} kendiliğinden sürecek.`
      : running && older.total ? `${count(Math.min(older.saved, older.total))} / ${count(older.total)} paylaşım arşivde.` : 'Bu sayfadan çıkabilirsin, arka planda sürer.')
  } else if (older.everything === 'done') {
    title = 'Eski paylaşımların hepsi indi'
    body = `Arşivinde ${count(older.saved)} paylaşımı var.`
  }
  return (
    <section className="older" data-busy={busy || undefined} aria-label="Eski paylaşımlar">
      <i>{held ? <CircleAlert size={20} aria-hidden /> : older.resumesAt && busy ? <Clock size={20} aria-hidden /> : <History size={20} aria-hidden />}</i>
      <div>
        <strong>{title}</strong>
        <span>{body}</span>
        {running && !held && older.total ? <Bar value={Math.min(1, older.saved / older.total)} /> : null}
        {older.failed > 0 && <span className="bad">{count(older.failed)} paylaşım inemedi.</span>}
      </div>
      <div className="acts">
        {older.failed > 0 && <button onClick={() => window.api.olderRetry(person.id)}><RotateCw size={16} aria-hidden />Yeniden dene</button>}
        {busy && <button onClick={() => window.api.olderStop(person.id)}><Square size={14} fill="currentColor" aria-hidden />Durdur</button>}
        {!running && <button onClick={pick}>Seçerek indir</button>}
        {!busy && older.everything !== 'done' && <button onClick={all}>Hepsini indir</button>}
      </div>
    </section>
  )
}

const MARK: Record<OlderPost['state'], string | null> = { new: null, queued: 'Sırada', saved: 'Arşivde', failed: 'İnemedi', gone: 'Kaldırılmış' }
const free = (p: OlderPost) => p.state === 'new' || p.state === 'failed'

/** Paylaşımların göründüğü seçim penceresi. Liste kaydırdıkça uzar; seçilmeden hiçbiri inmez. */
export function OlderPicker({ person, state, close }: { person: Person; state: AppState; close: () => void }) {
  const list = useLive(['older', 'library'], () => window.api.olderList(person.id), [person.id])
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const dialog = useRef<HTMLDialogElement>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
    dialog.current?.focus()
    void window.api.olderOpen(person.id)
    return () => void window.api.olderClose()
  }, [])

  const held = stuck(state)
  const posts = list?.posts ?? []
  const more = !!list && !list.ended && !list.loading && !list.error && !held && posts.length > 0
  // Sona yaklaşınca devamı istenir; hata olunca kendiliğinden yinelenmez.
  useEffect(() => {
    if (!more) return
    const observer = new IntersectionObserver(([e]) => e.isIntersecting && void window.api.olderMore(person.id), { root: dialog.current?.querySelector('.scroll'), rootMargin: '300px' })
    observer.observe(end.current!)
    return () => observer.disconnect()
  }, [more, posts.length])

  const open = posts.filter(free)
  const picked = open.filter((p) => chosen.has(p.post))
  const files = picked.reduce((n, p) => n + p.count, 0)
  const every = open.length > 0 && picked.length === open.length
  const toggle = (post: string) => setChosen((old) => {
    const next = new Set(old)
    if (!next.delete(post)) next.add(post)
    return next
  })
  const download = async () => {
    await window.api.olderPick(person.id, picked.map((p) => p.post))
    close()
  }
  const failure = list?.error ? STOPPED[list.error] : null

  return (
    <dialog ref={dialog} tabIndex={-1} className="picker" aria-label={`${person.username}, eski paylaşımlardan seç`} onClose={close}>
      <ViewerTitle>Eski paylaşımlar</ViewerTitle>
      <div className="scroll">
        <header>
          <Face on id={person.id} name={person.username} at={person.avatar} size={56} />
          <div>
            <h1>İndireceklerini seç</h1>
            <p>{person.username}{posts.length ? `, ${count(posts.length)} paylaşım gösteriliyor` : ''}{list?.ended && posts.length ? '. Hepsi bu kadar.' : ''}</p>
          </div>
          {open.length > 0 && (
            <button onClick={() => setChosen(every ? new Set() : new Set(open.map((p) => p.post)))}>{every ? 'Seçimi temizle' : 'Gösterilenlerin hepsini seç'}</button>
          )}
        </header>
        <ul className="picks">
          {posts.map((p) => <Pick key={p.post} post={p} on={free(p) && chosen.has(p.post)} toggle={toggle} />)}
          {list?.loading && !held && Array.from({ length: posts.length ? 6 : 12 }, (_, i) => <li key={i} className="wait" aria-hidden />)}
        </ul>
        <div ref={end} className="end" role="status">
          {held ? <>{held}{state.paused && !state.halt && state.loggedIn && <button onClick={() => window.api.pause(false)}><Play size={16} aria-hidden />Devam et</button>}</>
            : list?.loading ? 'Paylaşımlar geliyor. Hesabını yormamak için sayfalar arasında birkaç saniye bekleniyor.'
            : failure ? <>{failure.title}. <button onClick={() => window.api.olderMore(person.id)}><RotateCw size={16} aria-hidden />Yeniden dene</button></>
            : list?.ended && !posts.length ? 'Görünen paylaşımı yok.'
            : null}
        </div>
      </div>
      <footer>
        <div aria-live="polite">
          <strong>{picked.length ? `${count(picked.length)} paylaşım seçildi` : 'Henüz seçim yapmadın'}</strong>
          <span>{picked.length ? `${count(files)} fotoğraf ve video inecek` : 'İstediğin paylaşımlara tıkla.'}</span>
        </div>
        <button className="primary large" disabled={!picked.length} onClick={download}><Download size={18} aria-hidden />{picked.length ? `${count(picked.length)} paylaşımı indir` : 'İndir'}</button>
      </footer>
      <button className="round close" aria-label="Kapat" onClick={close}><X aria-hidden /></button>
    </dialog>
  )
}

function Pick({ post: p, on, toggle }: { post: OlderPost; on: boolean; toggle: (post: string) => void }) {
  const [failed, setFailed] = useState(false)
  const mark = MARK[p.state]
  const what = p.count > 1 ? `${p.count} öğe` : p.video ? 'video' : 'fotoğraf'
  return (
    <li>
      <button aria-pressed={on} disabled={!free(p)} title={p.caption || undefined} onClick={() => toggle(p.post)}
        aria-label={`${longDate(p.takenAt)}, ${what}${mark ? `, ${mark.toLocaleLowerCase('tr')}` : ''}${p.caption ? `, ${p.caption.slice(0, 80)}` : ''}`}>
        <span className="in">
          {p.preview === 1 && !failed ? <img src={`ani://older/${p.person}/${p.media}`} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} />
            : p.preview === 0 && !failed ? <span className="blank" />
            : <span className="blank"><ImageOff size={24} strokeWidth={1.6} aria-hidden />{p.caption && <em>{p.caption}</em>}</span>}
          <span className="shade" />
          {p.count > 1 ? <span className="badge"><Layers size={14} aria-hidden />{p.count}</span> : p.video ? <span className="badge"><Play size={14} fill="currentColor" aria-hidden /></span> : null}
        </span>
        {mark ? <b data-state={p.state}>{mark}</b> : <i>{on && <Check size={16} strokeWidth={3.5} aria-hidden />}</i>}
        <small>{longDate(p.takenAt)}</small>
      </button>
      {p.url && <a href={p.url} target="_blank" rel="noreferrer" title="Instagram’da aç" aria-label={`${longDate(p.takenAt)} tarihli paylaşımı Instagram’da aç`}><ExternalLink size={15} aria-hidden /></a>}
    </li>
  )
}
