import { ChevronLeft, ChevronRight, Eye } from 'lucide-react'
import { useState } from 'react'
import type { PageProps } from './App'
import { Badge, Face, Thumb } from './bits'
import { useLive } from './live'
import { Tiles } from './PersonPage'
import { count, longDate, monthYear } from './text'

const WEEKDAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz']
const seconds = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime() / 1000

export function Memories({ open }: PageProps) {
  const today = new Date()
  const [{ year, month }, setMonth] = useState({ year: today.getFullYear(), month: today.getMonth() + 1 })
  const [picked, setPicked] = useState<number | null>(today.getDate())
  const past = useLive(['library'], () => window.api.memories())
  const days = useLive(['library'], () => window.api.month(year, month), [year, month])
  const entries = useLive(['library'], () => (picked ? window.api.day(year, month, picked) : Promise.resolve([])), [year, month, picked])

  const move = (step: number) => {
    const next = new Date(year, month - 1 + step, 1)
    setMonth({ year: next.getFullYear(), month: next.getMonth() + 1 })
    setPicked(null)
  }
  const lead = (new Date(year, month - 1, 1).getDay() + 6) % 7
  const length = new Date(year, month, 0).getDate()
  const latest = year === today.getFullYear() && month === today.getMonth() + 1
  const stories = entries?.filter((e) => e.kind === 'story') ?? []
  const posts = entries?.filter((e) => e.kind === 'post') ?? []

  return (
    <div className="page memories">
      <header>
        <div>
          <h1>Anılar{past && past.length > 0 && <span className="total" data-new>{count(past.length)} anı</span>}</h1>
          <p>{past?.length ? 'Önceki yıllarda bugün ne olmuştu, hangi gün neler kaldı.' : 'Bir gün seç, o gün saklananları gör. Bir yıl dolunca geçen yılın bugünü de burada çıkar.'}</p>
        </div>
      </header>
      {past && past.length > 0 && (
        <section>
          <h2>Geçen yıllarda bugün</h2>
          <div className="past">
            {past.map((e, i) => (
              <button key={e.key} onClick={() => open(past, i)} aria-label={`${e.username}, ${longDate(e.takenAt)}, ${e.kind === 'story' ? 'hikâye' : 'paylaşım'}`}>
                <Thumb item={e.items[0]} /><span className="shade" /><Badge entry={e} />
                <span className="by"><Face on id={e.person} name={e.username} at={e.avatar} size={36} /><b>{e.username}</b><small>{today.getFullYear() - new Date(e.takenAt * 1000).getFullYear()} yıl önce</small></span>
                <span className="look"><Eye size={17} aria-hidden />{e.kind === 'story' ? 'Hikâyeyi gör' : 'Paylaşımı gör'}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <div className="calendar">
        <div>
          <div className="month">
            <h2>{monthYear(seconds(year, month, 1))}</h2>
            <button aria-label="Önceki ay" onClick={() => move(-1)}><ChevronLeft size={20} aria-hidden /></button>
            <button aria-label="Sonraki ay" disabled={latest} onClick={() => move(1)}><ChevronRight size={20} aria-hidden /></button>
          </div>
          <div className="grid">
            {WEEKDAYS.map((d) => <span key={d}>{d}</span>)}
            {Array.from({ length }, (_, i) => {
              const day = i + 1
              const found = days?.find((d) => d.day === day)
              return (
                <button key={`${month}-${day}`} style={day === 1 ? { gridColumnStart: lead + 1 } : undefined} disabled={!found} aria-pressed={picked === day}
                  aria-label={`${longDate(seconds(year, month, day))}${found ? `, ${found.count} dosya` : ''}`} onClick={() => setPicked(day)}>
                  {found ? <span className="in"><Thumb key={found.cover.media} item={found.cover} /><b>{day}</b><small>{count(found.count)} dosya</small></span> : <b>{day}</b>}
                </button>
              )
            })}
          </div>
        </div>
        <div className="chosen">
          {picked && <h2>{longDate(seconds(year, month, picked))}</h2>}
          {!picked && <p className="none">Fotoğraflı bir güne tıkla.</p>}
          {picked && entries && !entries.length && <p className="none">Bu günden saklanan bir şey yok.</p>}
          {stories.length > 0 && <><h3>{count(stories.length)} kişiden hikâye</h3><Tiles entries={stories} all={stories} open={open} names /></>}
          {posts.length > 0 && <><h3>{count(posts.length)} paylaşım</h3><Tiles entries={posts} all={posts} open={open} names /></>}
        </div>
      </div>
    </div>
  )
}
