import { ArrowLeft, Calendar, ExternalLink, Lock } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Entry, MediaKind } from '../../shared/types'
import type { PageProps } from './App'
import { Badge, Face, Switch, Thumb } from './bits'
import { useLive } from './live'
import { OlderAsk, OlderPanel, OlderPicker } from './Older'
import { count, dayMonth, longDate, monthYear } from './text'

export function byMonth(entries: Entry[]) {
  const months = new Map<string, Entry[]>()
  for (const entry of entries) {
    const key = monthYear(entry.takenAt)
    months.set(key, [...(months.get(key) ?? []), entry])
  }
  return [...months]
}

export function Tiles({ entries, all, open, names }: { entries: Entry[]; all: Entry[]; open: PageProps['open']; names?: boolean }) {
  return (
    <div className="tiles" data-kind={entries[0]?.kind}>
      {entries.map((e) => (
        <button key={e.key} onClick={() => open(all, all.indexOf(e))} aria-label={`${e.username}, ${longDate(e.takenAt)}, ${e.items.length} ${e.kind === 'story' ? 'hikâye' : 'öğe'}`}>
          <span className="in"><Thumb item={e.items[0]} /><span className="shade" /><Badge entry={e} /></span>
          <small>{names ? e.username : dayMonth(e.takenAt)}</small>
        </button>
      ))}
    </div>
  )
}

export function PersonPage({ id, state, open, go }: PageProps & { id: string }) {
  const data = useLive(['library', 'people', 'older'], () => window.api.person(id), [id])
  const [older, setOlder] = useState<'ask' | 'pick' | null>(null)
  // Her kişi için bir kez sorulur; sonrası sayfadaki satırdan.
  const ask = !!data && data.person.following && !data.older.asked
  useEffect(() => {
    if (ask) setOlder((now) => now ?? 'ask')
  }, [ask])
  const [tab, setTab] = useState<MediaKind | null>(null)
  if (!data) return null
  const { person: p, entries } = data
  const posts = entries.filter((e) => e.kind === 'post')
  const stories = entries.filter((e) => e.kind === 'story')
  const kind = tab ?? (posts.length || !stories.length ? 'post' : 'story')
  const shown = kind === 'post' ? posts : stories
  const cover = (posts[0] ?? stories[0])?.items[0]
  const all = () => (setOlder(null), void window.api.olderAll(id))
  const pick = () => (setOlder('pick'), void window.api.olderAnswered(id))
  return (
    <div className="page person">
      <div className="cover">{cover && <Thumb item={cover} />}</div>
      <button className="back" onClick={() => go({ name: 'people' })}><ArrowLeft size={18} aria-hidden />Kişiler</button>
      <header>
        <Face check on={p.stories || p.posts} id={p.id} name={p.username} at={p.avatar} size={110} />
        <div>
          <h1>{p.name || p.username}</h1>
          <p>{p.username}{p.private && <Lock size={14} aria-label="Gizli hesap" />}{!p.following && ', takip listende yok; arşivi duruyor'}</p>
        </div>
        <a href={`https://www.instagram.com/${encodeURIComponent(p.username)}/`} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden />Instagram’da aç</a>
      </header>
      <div className="tools">
        <div className="tabs" role="group" aria-label="İçerik türü">
          <button aria-pressed={kind === 'post'} onClick={() => setTab('post')}>Paylaşımlar<span>{count(posts.length)}</span></button>
          <button aria-pressed={kind === 'story'} onClick={() => setTab('story')}>Hikâyeler<span>{count(stories.reduce((n, e) => n + e.items.length, 0))}</span></button>
        </div>
        {p.following && (
          <div className="switches">
            <span>Hikâyeleri indir</span><Switch on={p.stories} label="Hikâyeleri indir" onChange={(on) => window.api.select([id], { stories: on })} />
            <span>Paylaşımları indir</span><Switch on={p.posts} label="Paylaşımları indir" onChange={(on) => window.api.select([id], { posts: on })} />
          </div>
        )}
      </div>
      {kind === 'post' && p.following && <OlderPanel person={p} older={data.older} state={state} all={all} pick={pick} />}
      {!shown.length && <p className="none">{kind === 'post' ? 'Henüz inen paylaşım yok.' : 'Henüz inen hikâye yok.'}</p>}
      {byMonth(shown).map(([month, list]) => (
        <section key={month}><h2><Calendar size={18} strokeWidth={1.8} aria-hidden />{month}</h2><Tiles entries={list} all={shown} open={open} /></section>
      ))}
      {older === 'ask' && <OlderAsk person={p} older={data.older} state={state} all={all} pick={pick} close={() => (setOlder(null), void window.api.olderAnswered(id))} />}
      {older === 'pick' && <OlderPicker person={p} state={state} close={() => setOlder(null)} />}
    </div>
  )
}
