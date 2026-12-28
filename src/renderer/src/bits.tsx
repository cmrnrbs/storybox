import { Check, Images, Layers, Play } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Entry, MediaItem } from '../../shared/types'
import logo from './logo.png'

export const mediaUrl = (item: { person: string; media: string }) => `ani://media/${item.person}/${item.media}`
const thumbUrl = (item: { person: string; media: string }) => `ani://thumb/${item.person}/${item.media}`

const HUES = ['#2f3cf0', '#e4572e', '#117a65', '#b3271e', '#8a4fff', '#0b7fab', '#a85a00', '#c02f7a']

export function Avatar({ id, name, at, size = 40 }: { id: string; name: string; at: number | null; size?: number }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [at])
  const style = { width: size, height: size, fontSize: size * 0.4 }
  if (at && !failed)
    return <img className="avatar" src={`ani://avatar/${id}?${at}`} alt="" style={style} loading="lazy" onError={() => setFailed(true)} />
  return (
    <span className="avatar letter" aria-hidden style={{ ...style, background: HUES[Number(id.slice(-3)) % HUES.length] }}>
      {[...name][0]?.toLocaleUpperCase('tr')}
    </span>
  )
}

/** Renkli halkalı profil fotoğrafı; açıkken sağ altta onay işareti taşır. */
export const Face = ({ on, check, ...avatar }: { id: string; name: string; at: number | null; size: number; on?: boolean; check?: boolean }) => (
  <span className="face" data-on={on || undefined}>
    <Avatar {...avatar} />{check && on && <i><Check size={Math.round(avatar.size / 4.4)} strokeWidth={3.5} aria-hidden /></i>}
  </span>
)

/** Küçük görsel; kapağı olmayan videoda ilk kare gösterilir. */
export function Thumb({ item }: { item: { person: string; media: string; video: boolean } }) {
  const [state, setState] = useState<'image' | 'video' | 'gone'>('image')
  if (state === 'gone') return <span className="gone">Dosya bulunamadı</span>
  if (state === 'video')
    return <video src={`${mediaUrl(item)}#t=0.1`} preload="metadata" muted onError={() => setState('gone')} />
  return <img src={thumbUrl(item)} alt="" loading="lazy" draggable={false} onError={() => setState(item.video ? 'video' : 'gone')} />
}

export function Badge({ entry }: { entry: Entry }) {
  const [first] = entry.items
  if (entry.expected > 1)
    return <span className="badge" title={`${entry.expected} öğe`}><Layers size={14} aria-hidden />{entry.expected}</span>
  return first?.video ? <span className="badge" title="Video"><Play size={14} fill="currentColor" aria-hidden /></span> : null
}

export const ratioOf = (item: MediaItem | undefined) =>
  item?.width && item.height ? Math.min(1.6, Math.max(0.5625, item.width / item.height)) : 0.8

/** Sırayı bozmadan, her kartı o an en kısa olan sütuna koyar. */
export function Masonry<T>({ list, ratio, min = 270, gap = 20, children }: {
  list: T[]; ratio: (item: T) => number; min?: number; gap?: number; children: (item: T) => ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState(3)
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setColumns(Math.max(1, Math.floor((e.contentRect.width + gap) / (min + gap)))))
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [min, gap])
  const split = useMemo(() => {
    const out = Array.from({ length: columns }, () => ({ height: 0, items: [] as T[] }))
    for (const item of list) {
      const shortest = out.reduce((a, b) => (b.height < a.height - 0.01 ? b : a))
      shortest.items.push(item)
      shortest.height += 1 / ratio(item) + 0.22
    }
    return out
  }, [list, columns, ratio])
  return (
    <div ref={ref} className="masonry" style={{ gap }}>
      {split.map((column, i) => <div key={i} style={{ gap }}>{column.items.map(children)}</div>)}
    </div>
  )
}

export function Switch({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  return <button role="switch" aria-checked={on} aria-label={label} className="switch" disabled={disabled} onClick={() => onChange(!on)}><i /></button>
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Prints />
      <h2>{title}</h2>
      {children}
    </div>
  )
}

export const PostsIcon = Images

/** Uygulama simgesindeki kutu. */
export const Logo = ({ size = 48 }: { size?: number }) => <img className="logo" src={logo} width={size} height={size} alt="" />

export const Brand = () => (
  <p className="brand"><Logo /><span><b>StoryBox</b><small>Story Downloader</small></span></p>
)

/** Tam ekran oynatıcıların sol üstündeki başlık. */
export const ViewerTitle = ({ children }: { children: string }) => (
  <p className="viewer-title"><Logo size={34} /><b>StoryBox</b><span>{children}</span></p>
)

export const CameraIcon = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" /><circle cx="12" cy="12" r="4.4" /><circle cx="17.3" cy="6.7" r=".6" fill="currentColor" />
  </svg>
)

const cloud = (x: number, y: number, w: number) =>
  `M${x} ${y}q${w * 0.06} ${-w * 0.16} ${w * 0.24} ${-w * 0.13}q${w * 0.1} ${-w * 0.2} ${w * 0.3} ${-w * 0.08}q${w * 0.16} ${-w * 0.08} ${w * 0.22} ${w * 0.08}q${w * 0.2} ${-w * 0.02} ${w * 0.24} ${w * 0.13}Z`

/** Üst üste duran üç baskı fotoğraf: karşılama ve boş ekranların çizimi. */
export function Prints() {
  return (
    <svg className="prints" viewBox="0 0 664 494" role="img" aria-label="Üst üste duran üç fotoğraf baskısı">
      <defs>
        <linearGradient id="p-dawn" x2="0" y2="1"><stop stopColor="#a9dfd6" /><stop offset=".6" stopColor="#e4f2d2" /><stop offset="1" stopColor="#f4f6d4" /></linearGradient>
        <linearGradient id="p-hill1" x2="0" y2="1"><stop stopColor="#b5dc9e" /><stop offset="1" stopColor="#6fba8b" /></linearGradient>
        <linearGradient id="p-hill2" x2="0" y2="1"><stop stopColor="#86c46c" /><stop offset="1" stopColor="#1d7a58" /></linearGradient>
        <linearGradient id="p-hill3" x2="0" y2="1"><stop stopColor="#8cbf57" /><stop offset="1" stopColor="#0f6b54" /></linearGradient>
        <linearGradient id="p-tree" x2=".6" y2="1"><stop stopColor="#5fae62" /><stop offset="1" stopColor="#1b6b4c" /></linearGradient>
        <linearGradient id="p-night" x2="0" y2="1"><stop stopColor="#27307f" /><stop offset=".55" stopColor="#6a3f8f" /><stop offset="1" stopColor="#c9578c" /></linearGradient>
        <linearGradient id="p-sky" x2="0" y2="1"><stop stopColor="#f28a96" /><stop offset=".5" stopColor="#fba27a" /><stop offset="1" stopColor="#ffd07c" /></linearGradient>
        <linearGradient id="p-sun" x2="0" y2="1"><stop stopColor="#ff4b68" /><stop offset="1" stopColor="#ff9a62" /></linearGradient>
        <linearGradient id="p-sea" x2="0" y2="1"><stop stopColor="#e98676" /><stop offset=".35" stopColor="#8f7c9b" /><stop offset="1" stopColor="#1685a8" /></linearGradient>
        <linearGradient id="p-sail" x2="1" y2="1"><stop stopColor="#fff" /><stop offset="1" stopColor="#ffd9cc" /></linearGradient>
        <clipPath id="p-side"><rect width="233" height="264" rx="9" /></clipPath>
        <clipPath id="p-front"><rect width="286" height="316" rx="10" /></clipPath>
      </defs>
      <g className="print a"><g transform="translate(-24 84) rotate(-11)">
        <rect className="frame" width="273" height="347" rx="18" />
        <circle cx="136" cy="315" r="13" className="hole" />
        <g transform="translate(20 20)" clipPath="url(#p-side)">
          <rect width="233" height="264" fill="url(#p-dawn)" />
          <circle cx="178" cy="78" r="34" fill="#ffe9a8" opacity=".4" /><circle cx="178" cy="78" r="23" fill="#ffe9b0" />
          <path d={cloud(8, 100, 84)} fill="#fff" opacity=".6" /><path d={cloud(130, 150, 100)} fill="#fff" opacity=".5" />
          <path d="M-6 180Q60 118 128 148T240 150V270H-6Z" fill="url(#p-hill1)" />
          <path d="M-6 214Q50 176 120 196T240 172V270H-6Z" fill="url(#p-hill2)" />
          <path d="M70 226l7-82" stroke="#7b4a35" strokeWidth="6" strokeLinecap="round" /><ellipse cx="78" cy="142" rx="25" ry="35" fill="url(#p-tree)" />
          <path d="M77 176V136m0 22l-10-12m10 6l9-11" stroke="#7b4a35" strokeWidth="3" strokeLinecap="round" fill="none" />
          <path d="M-6 262Q80 204 240 220V270H-6Z" fill="url(#p-hill3)" />
        </g>
      </g></g>
      <g className="print b"><g transform="translate(414 4) rotate(9)">
        <rect className="frame" width="273" height="347" rx="18" />
        <circle cx="136" cy="315" r="13" className="hole" />
        <g transform="translate(20 20)" clipPath="url(#p-side)">
          <rect width="233" height="264" fill="url(#p-night)" />
          <g fill="#fff"><circle cx="24" cy="24" r="1.3" /><circle cx="92" cy="30" r="1.6" /><circle cx="150" cy="22" r="1.2" /><circle cx="206" cy="26" r="1.5" /><circle cx="124" cy="62" r="1.2" /><circle cx="196" cy="84" r="1.7" /><circle cx="140" cy="104" r="1.2" />
            <path d="M176 48l2.4 6.6 6.6 2.4-6.6 2.4-2.4 6.6-2.4-6.6-6.6-2.4 6.6-2.4Z" opacity=".85" /></g>
          <path d="M52 40a14 14 0 1 0 12 20a11 11 0 0 1-12-20Z" fill="#fff" opacity=".9" />
          <g fill="#151849"><path d="M22 118h66v150H22ZM58 96h4v26h-4Z" /><rect x="94" y="156" width="40" height="112" /><path d="M142 122h90v146h-90ZM178 110h11v14h-11Z" /></g>
          <g fill="#ffc957"><rect x="66" y="140" width="13" height="14" rx="1" /><rect x="34" y="176" width="13" height="14" rx="1" /><rect x="107" y="180" width="13" height="14" rx="1" /><rect x="156" y="142" width="13" height="14" rx="1" /><rect x="190" y="142" width="13" height="14" rx="1" /><rect x="173" y="180" width="13" height="14" rx="1" /></g>
        </g>
      </g></g>
      <g className="print c"><g transform="translate(164 73) rotate(-1)">
        <rect className="frame" width="330" height="412" rx="20" />
        <g transform="translate(22 22)" clipPath="url(#p-front)">
          <rect width="286" height="316" fill="url(#p-sky)" />
          <g fill="#fff" opacity=".28"><path d={cloud(-14, 82, 122)} /><path d={cloud(180, 60, 128)} /><path d="M-6 176V120q34-14 58 12 26-4 40 22l36 22Z" /><path d="M292 176v-84q-34-12-54 10-24-2-32 22l-36 52Z" /></g>
          <circle cx="149" cy="160" r="54" fill="url(#p-sun)" />
          <rect y="176" width="286" height="150" fill="url(#p-sea)" />
          <g fill="#ffc06f" opacity=".85"><rect x="92" y="180" width="82" height="5" rx="2.5" /><rect x="110" y="191" width="62" height="5" rx="2.5" /><rect x="124" y="202" width="40" height="5" rx="2.5" /><rect x="118" y="213" width="58" height="5" rx="2.5" /><rect x="138" y="224" width="30" height="5" rx="2.5" /></g>
          <path d="M170 196l24 40 2-40Zm30 0l2 34 32-34Z" fill="#7b3f63" opacity=".28" />
          <path d="M196 178V112" stroke="#8a3140" strokeWidth="3.5" /><path d="M199 176V112Q222 142 238 172Z" fill="url(#p-sail)" /><path d="M193 176V126Q178 148 168 176Z" fill="url(#p-sail)" />
          <path d="M162 181Q204 187 247 179L235 197H176Z" fill="#6e2350" />
          <g fill="none" stroke="#fff" strokeOpacity=".3" strokeWidth="3" strokeLinecap="round"><path d="M0 204q26 8 58 0M212 230q34 10 74 0M2 246q50-12 118 4M176 260q34-10 84 2" /></g>
          <path d="M-6 288Q70 254 146 282T292 276V330H-6Z" fill="#7cc0c6" /><path d="M-6 296Q70 264 146 292T292 286V330H-6Z" fill="#f2cd93" />
        </g>
        <circle cx="165" cy="375" r="18" fill="#6a63f0" opacity=".3" /><circle cx="165" cy="375" r="13.5" fill="#4a41e6" />
      </g></g>
    </svg>
  )
}
