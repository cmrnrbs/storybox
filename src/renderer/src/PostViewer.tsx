import { ChevronLeft, ChevronRight, ExternalLink, FolderOpen, Play, Video, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Entry } from '../../shared/types'
import { Face, mediaUrl, Thumb, ViewerTitle } from './bits'
import { clock, count, longDate } from './text'

export function PostViewer({ entries, index, close, person }: {
  entries: Entry[]; index: number; close: () => void; person: (id: string) => void
}) {
  const [list] = useState(entries)
  const [at, setAt] = useState({ entry: index, item: 0 })
  const [failed, setFailed] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const entry = list[at.entry]
  const item = entry.items[at.item]
  const missing = entry.expected - entry.items.length

  useEffect(() => {
    dialog.current?.showModal()
    dialog.current?.focus()
  }, [])
  useEffect(() => setFailed(false), [item])
  const slide = (step: 1 | -1) => entry.items[at.item + step] && setAt({ ...at, item: at.item + step })
  const post = (step: 1 | -1) => list[at.entry + step] && setAt({ entry: at.entry + step, item: 0 })

  return (
    <dialog ref={dialog} tabIndex={-1} className="viewer" aria-label={`${entry.username} paylaşımı`} onClose={close}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') slide(1)
        else if (e.key === 'ArrowLeft') slide(-1)
        else if (e.key === 'ArrowDown') post(1)
        else if (e.key === 'ArrowUp') post(-1)
        else return
        e.preventDefault()
      }}>
      <ViewerTitle>Paylaşım görüntüleyici</ViewerTitle>
      <div className="stage">
        <button className="round" aria-label="Önceki öğe" disabled={at.item === 0} hidden={entry.items.length < 2} onClick={() => slide(-1)}><ChevronLeft aria-hidden /></button>
        <div className="shown">
          {failed ? <p>Bu dosya klasörden silinmiş ya da taşınmış.</p>
            : item.video ? <video key={item.media} src={mediaUrl(item)} controls autoPlay loop onError={() => setFailed(true)} />
            : <img key={item.media} src={mediaUrl(item)} alt={`${entry.username} paylaşımı, ${at.item + 1}. öğe`} onError={() => setFailed(true)} />}
          {entry.items.length > 1 && !failed && (
            <>
              <div className="segments">{entry.items.map((x, i) => <span key={x.media}><i style={{ width: i <= at.item ? '100%' : 0, opacity: i < at.item ? 0.6 : 1 }} /></span>)}</div>
              {!item.video && <span className="where">{at.item + 1} / {entry.items.length}<i />{clock(entry.takenAt)}</span>}
            </>
          )}
        </div>
        <button className="round" aria-label="Sonraki öğe" disabled={at.item === entry.items.length - 1} hidden={entry.items.length < 2} onClick={() => slide(1)}><ChevronRight aria-hidden /></button>
      </div>
      <aside>
        <button className="by" onClick={() => person(entry.person)}>
          <Face on id={entry.person} name={entry.username} at={entry.avatar} size={44} /><b>{entry.username}</b><small>{longDate(entry.takenAt)}, {clock(entry.takenAt)}</small>
        </button>
        {entry.author && entry.author !== entry.username && <p className="muted">{entry.author} ile ortak paylaşım</p>}
        {entry.caption && <p className="caption">{entry.caption}</p>}
        {entry.items.length > 1 && <h3>İndirilen öğeler <span>{count(entry.items.length)}</span></h3>}
        {entry.items.length > 1 && (
          <div className="strip" role="group" aria-label="Paylaşımdaki öğeler">
            {entry.items.map((x, i) => <button key={x.media} aria-pressed={i === at.item} aria-label={`${i + 1}. öğe`} onClick={() => setAt({ ...at, item: i })}><span className="in"><Thumb item={x} />{x.video && (i === at.item ? <Play size={13} fill="currentColor" aria-hidden /> : <Video size={14} aria-hidden />)}</span></button>)}
          </div>
        )}
        {missing > 0 && <p className="missing">{count(entry.expected)} öğeden {count(entry.items.length)} tanesi indi. Kalanı sonraki taramada denenecek.</p>}
        <div className="acts wide">
          <button onClick={() => window.api.reveal(item.person, item.media)}><FolderOpen size={17} aria-hidden />Klasörde göster</button>
          {entry.url && <a href={entry.url} target="_blank" rel="noreferrer"><ExternalLink size={17} aria-hidden />Instagram’da aç</a>}
        </div>
        <div className="acts turn">
          <button disabled={!list[at.entry - 1]} onClick={() => post(-1)}><ChevronLeft size={17} aria-hidden />Önceki paylaşım</button>
          <button disabled={!list[at.entry + 1]} onClick={() => post(1)}>Sonraki paylaşım<ChevronRight size={17} aria-hidden /></button>
        </div>
      </aside>
      <button className="round close" aria-label="Kapat" onClick={close}><X aria-hidden /></button>
    </dialog>
  )
}
