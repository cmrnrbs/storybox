import { ChevronLeft, ChevronRight, Clock, ExternalLink, Folder, Pause, Play, Volume2, VolumeX, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Entry } from '../../shared/types'
import { Face, mediaUrl, ViewerTitle } from './bits'
import { ago } from './text'

const PHOTO_MS = 5000

/** Hikâye Instagram'da 24 saat durur; süresi geçince profil açılır. */
const onInstagram = (username: string, item: { media: string; takenAt: number }) => {
  const name = encodeURIComponent(username)
  return Date.now() / 1000 - item.takenAt < 86400 ? `https://www.instagram.com/stories/${name}/${item.media}/` : `https://www.instagram.com/${name}/`
}

export function StoryPlayer({ entries, index, close }: { entries: Entry[]; index: number; close: () => void }) {
  // Açılıştaki liste sabit kalır; izledikçe sıralama değişip gösterileni kaydırmasın.
  const [list] = useState(entries)
  const firstNew = (e: Entry) => Math.max(0, e.items.findIndex((i) => !i.seen))
  const [at, setAt] = useState({ entry: index, item: firstNew(entries[index]) })
  const [paused, setPaused] = useState(false)
  const [muted, setMuted] = useState(false)
  const [failed, setFailed] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const fill = useRef<HTMLElement>(null)
  const entry = list[at.entry]
  const item = entry.items[at.item]

  const move = useCallback((step: 1 | -1) => {
    const next = at.item + step
    if (next >= 0 && next < entry.items.length) return setAt({ ...at, item: next })
    const other = list[at.entry + step]
    if (other) setAt({ entry: at.entry + step, item: step > 0 ? firstNew(other) : other.items.length - 1 })
    else if (step > 0) close()
  }, [at, entry, list, close])
  const jump = (step: 1 | -1) => list[at.entry + step] && setAt({ entry: at.entry + step, item: firstNew(list[at.entry + step]) })

  useEffect(() => {
    dialog.current?.showModal()
    dialog.current?.focus()
  }, [])
  useEffect(() => {
    setFailed(false)
    void window.api.markSeen(item.person, [item.media])
  }, [item])

  // Fotoğraf süresi ve video ilerlemesi aynı çubuğu doldurur.
  useEffect(() => {
    let elapsed = 0
    let last = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      const v = video.current
      if (!paused) elapsed += Math.min(100, now - last)
      last = now
      const part = item.video && !failed ? (v?.duration ? v.currentTime / v.duration : 0) : elapsed / PHOTO_MS
      if (fill.current) fill.current.style.width = `${Math.min(1, part) * 100}%`
      if ((!item.video || failed) && part >= 1) move(1)
      else frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [item, paused, failed, move])
  useEffect(() => {
    if (paused) video.current?.pause()
    else void video.current?.play().catch(() => undefined)
  }, [paused, item])

  return (
    <dialog ref={dialog} tabIndex={-1} className="player" aria-label={`${entry.username} hikâyeleri`} onClose={close}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') move(1)
        else if (e.key === 'ArrowLeft') move(-1)
        else if (e.key === ' ') setPaused((p) => !p)
        else return
        e.preventDefault()
      }}>
      <div className="ambient" aria-hidden>{!item.video && <img key={item.media} src={`ani://thumb/${item.person}/${item.media}`} alt="" />}</div>
      <ViewerTitle>Hikâye izleyici</ViewerTitle>
      <button className="round side" aria-label="Önceki kişi" disabled={!list[at.entry - 1]} onClick={() => jump(-1)}><ChevronLeft aria-hidden /></button>
      <div className="stage">
        {failed ? <p>Bu dosya klasörden silinmiş ya da taşınmış.</p>
          : item.video ? <video key={item.media} ref={video} src={mediaUrl(item)} autoPlay muted={muted} onEnded={() => move(1)} onError={() => setFailed(true)} />
          : <img key={item.media} src={mediaUrl(item)} alt={`${entry.username} hikâyesi`} onError={() => setFailed(true)} />}
        <div className="top">
          <div className="segments">{entry.items.map((x, i) => <span key={x.media}><i key={at.item} ref={i === at.item ? fill : undefined} style={{ width: i < at.item ? '100%' : 0 }} /></span>)}</div>
          <div className="by">
            <Face on id={entry.person} name={entry.username} at={entry.avatar} size={34} /><b>{entry.username}</b><small><Clock size={13} aria-hidden />{ago(item.takenAt)}</small>
            {item.video && <button className="sound" data-on={!muted || undefined} aria-label={muted ? 'Sesi aç' : 'Sesi kapat'} onClick={() => setMuted(!muted)}>{muted ? <VolumeX size={20} aria-hidden /> : <Volume2 size={20} aria-hidden />}</button>}
            <button aria-label={paused ? 'Oynat' : 'Duraklat'} onClick={() => setPaused(!paused)}>{paused ? <Play size={20} fill="currentColor" aria-hidden /> : <Pause size={20} fill="currentColor" aria-hidden />}</button>
          </div>
        </div>
        <button className="zone" tabIndex={-1} aria-hidden onClick={() => move(-1)} />
        <button className="zone next" tabIndex={-1} aria-hidden onClick={() => move(1)} />
        <div className="under">
          <button onClick={() => window.api.reveal(item.person, item.media)}><Folder size={17} aria-hidden />Klasörde göster</button>
          <a href={onInstagram(entry.username, item)} target="_blank" rel="noreferrer"><ExternalLink size={17} aria-hidden />Instagram’da aç</a>
        </div>
      </div>
      <button className="round side" aria-label="Sonraki kişi" disabled={!list[at.entry + 1]} onClick={() => jump(1)}><ChevronRight aria-hidden /></button>
      <button className="round close" aria-label="Kapat" onClick={close}><X aria-hidden /></button>
    </dialog>
  )
}
