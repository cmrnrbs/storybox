import { ArrowDownUp, ArrowRight, BadgeCheck, ChevronRight, CircleCheck, CircleDashed, Download, File, Images, Lock, Play, Search, Video } from 'lucide-react'
import { memo, useDeferredValue, useMemo, useState } from 'react'
import type { Person } from '../../shared/types'
import type { PageProps } from './App'
import { Brand, Face, PostsIcon, Thumb } from './bits'
import { useLive } from './live'
import { Bar } from './Shell'
import { saveSort, savedSort, SORTS, type Sort } from './sort'
import { compact, count, scanMinutes, duration, KIND, progress, search, TASK } from './text'

const FILTERS: { id: string; label: string; test: (p: Person) => boolean; optional?: boolean }[] = [
  { id: 'all', label: 'Hepsi', test: () => true },
  { id: 'suggested', label: 'Önerilen', test: (p) => p.suggested, optional: true },
  { id: 'new', label: 'Yeni takip', test: (p) => p.isNew, optional: true },
  { id: 'chosen', label: 'Seçili', test: (p) => p.stories || p.posts },
  { id: 'personal', label: 'Kişisel', test: (p) => p.kind === 'personal' },
  { id: 'private', label: 'Gizli hesap', test: (p) => p.private },
  { id: 'creator', label: 'İçerik üretici', test: (p) => p.kind === 'creator' },
  { id: 'business', label: 'İşletme', test: (p) => p.kind === 'business' },
  { id: 'unknown', label: 'Türü okunuyor', test: (p) => p.kind === 'unknown', optional: true }
]

export function People({ state, go }: PageProps) {
  const people = useLive(['people'], () => window.api.people())
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState(savedSort)
  const q = search(useDeferredValue(query).trim())
  const all = useMemo(
    () => (people ?? []).filter((p) => p.following).sort(SORTS[sort].compare),
    [people, sort]
  )
  const tabs = useMemo(
    () => FILTERS.map((f) => ({ ...f, n: all.filter(f.test).length })).filter((f) => !f.optional || f.n || f.id === filter),
    [all, filter]
  )
  const shown = useMemo(() => {
    const { test } = FILTERS.find((f) => f.id === filter)!
    return all.filter((p) => test(p) && (!q || search(`${p.username} ${p.name}`).includes(q)))
  }, [all, filter, q])

  const setup = !state.confirmed
  const { activity } = state
  const loading = activity?.task === 'people' || activity?.task === 'types'
  const setAll = (on: boolean) => window.api.select(shown.map((p) => p.id), { stories: on, posts: on })
  const { selected, settings, archive } = state
  const manual = settings.storyHours === 0
  const sorting = (
    <label className="sort">
      <ArrowDownUp size={16} aria-hidden /><span>Sırala</span>
      <select value={sort} onChange={(e) => (setSort(e.target.value as Sort), saveSort(e.target.value as Sort))}>
        {Object.entries(SORTS).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
  )

  return (
    <div className="page people">
      {setup && <Brand />}
      <header>
        <div>
          <h1>{setup ? 'Kimleri saklayalım?' : <>Kişiler<span className="total">{count(all.length)} toplam</span></>}</h1>
          <p>
            {setup
              ? 'Kişisel hesapları senin için seçtik. İstemediğini kapat, istediğini aç. Sen başlatana kadar hiçbir şey inmez.'
              : manual ? `${count(selected.people)} kişi seçili. Yeni içerikleri “Şimdi tara” deyince iner.`
              : `${count(selected.people)} kişinin içerikleri kendiliğinden iniyor. Buradaki değişiklik hemen geçerli olur.`}
          </p>
        </div>
        {!setup && (
          <dl className="stats">
            <div><dt>Aktif izlenen<i data-live={selected.people > 0 || undefined} /></dt><dd><b>{count(selected.people)}</b> / {count(all.length)} kişi</dd></div>
            <div><dt>Bugün inen<Images size={18} strokeWidth={1.8} aria-hidden /></dt><dd><b>{count(archive.today)}</b> dosya</dd></div>
            <div><dt>Toplam arşiv<Download size={18} strokeWidth={1.8} aria-hidden /></dt><dd><b>{count(archive.files)}</b> dosya</dd></div>
          </dl>
        )}
        {setup && loading && activity && (
          <div className="loading">
            <span>{TASK[activity.task]}</span><span>{progress(activity)}</span>
            <Bar value={activity.total ? activity.done / activity.total : null} />
          </div>
        )}
      </header>

      <div className="tools">
        <label className="search">
          <Search size={18} aria-hidden />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Ad veya kullanıcı adı ara…" aria-label="Kişi ara" />
          <kbd>{window.api.platform === 'darwin' ? '⌘K' : 'Ctrl K'}</kbd>
        </label>
        {!setup && sorting}
        <div className="tabs" role="group" aria-label="Filtre">
          {tabs.map((f) => (
            <button key={f.id} aria-pressed={f.id === filter} onClick={() => setFilter(f.id)}>{f.label}<span>{count(f.n)}</span></button>
          ))}
        </div>
      </div>

      <div className="bulk">
        <span>{count(shown.length)} kişi gösteriliyor</span>
        {setup && sorting}
        {setup && <span className="legend"><CircleDashed size={16} aria-hidden />Hikâye<PostsIcon size={16} aria-hidden />Paylaşım</span>}
        {shown.length > 0 && (
          <span className="both">
            <button disabled={shown.every((p) => p.stories && p.posts)} onClick={() => setAll(true)}>Gösterilenlerin hepsini aç</button>
            <button disabled={!shown.some((p) => p.stories || p.posts)} onClick={() => setAll(false)}>Hepsini kapat</button>
          </span>
        )}
      </div>

      {people && shown.length === 0 && (
        <p className="none">{all.length ? 'Bu aramaya uyan kimse yok.' : 'Takip listen geliyor. İlk kişiler birkaç saniye içinde görünür.'}</p>
      )}
      <ul className="cards">
        {shown.map((p) => <Card key={p.id} person={p} idle={manual && !activity} open={setup ? undefined : () => go({ name: 'person', id: p.id })} />)}
      </ul>

      {setup && (
        <div className="start">
          <CircleCheck size={24} strokeWidth={1.8} aria-hidden />
          <div>
            <strong>{count(selected.people)} kişi seçili</strong>
            <span>
              {state.untyped > 0
                ? `${count(state.untyped)} hesabın türü henüz okunmadı. Beklemeden başlayabilirsin, sonrakiler öneri olarak gelir.`
                : manual ? `Bir tarama yaklaşık ${duration(scanMinutes(selected.stories, selected.posts))} sürer. Sonraki taramaları sen başlatırsın.`
                : `Arka planda günde yaklaşık ${duration(scanMinutes(selected.stories, selected.posts, 24 / settings.storyHours))} çalışır.`}
            </span>
          </div>
          <button className="primary large" disabled={!selected.people || !state.peopleLoaded} onClick={() => window.api.confirm().then(() => go({ name: 'today' }))}>
            {state.peopleLoaded ? <><Play size={18} aria-hidden />Arşivi başlat</> : 'Liste tamamlanıyor'}
          </button>
        </div>
      )}
    </div>
  )
}

interface CardProps { person: Person; idle: boolean; open?: () => void }
const same = (a: CardProps, b: CardProps) =>
  !a.open === !b.open && a.idle === b.idle && JSON.stringify(a.person) === JSON.stringify(b.person)

const Card = memo(function Card({ person: p, idle, open }: CardProps) {
  const on = p.stories || p.posts
  const set = (change: { stories?: boolean; posts?: boolean }) => window.api.select([p.id], change)
  return (
    <li className="card" data-on={on || undefined} data-files={(open && p.files > 0) || undefined}>
      <button className="pick" aria-pressed={on} aria-label={`${p.username}: ${on ? 'seçili' : 'seçili değil'}`} onClick={() => set({ stories: !on, posts: !on })}>
        <Face check on={on} id={p.id} name={p.username} at={p.avatar} size={46} />
        <span className="who">
          <strong>{p.username}{p.verified && <BadgeCheck size={15} aria-label="Doğrulanmış" />}{p.private && <Lock size={13} aria-label="Gizli hesap" />}</strong>
          <span className="line">
            {p.name && <span>{p.name}</span>}
            <span className="kind">{KIND[p.kind]}{p.followers !== null && p.kind !== 'personal' ? `, ${compact(p.followers)} takipçi` : ''}</span>
            {p.waiting && <em>{idle ? 'Bekliyor' : 'Sırada'}</em>}
          </span>
        </span>
      </button>
      <span className="what">
        <button aria-pressed={p.stories} title="Hikâyeler" aria-label={`${p.username} hikâyeleri`} onClick={() => set({ stories: !p.stories })}><CircleDashed size={18} aria-hidden /></button>
        <button aria-pressed={p.posts} title="Paylaşımlar" aria-label={`${p.username} paylaşımları`} onClick={() => set({ posts: !p.posts })}><PostsIcon size={18} aria-hidden /></button>
        {open && <button className="profile" title="Profili aç" aria-label={`${p.username} profilini aç`} onClick={open}><ChevronRight size={19} aria-hidden /></button>}
      </span>
      {open && p.files > 0 && (
        <div className="files">
          <span className="shots" aria-hidden>
            {p.recent.map((r) => <span key={r.media} data-new={!r.seen || undefined}><span className="in"><Thumb item={r} />{r.video && <Video size={15} />}</span></span>)}
          </span>
          <button className="archive" onClick={open} aria-label={`${p.username} arşivi, ${p.files} dosya`}><File size={16} aria-hidden />{count(p.files)} dosyayı gör<ArrowRight size={17} aria-hidden /></button>
        </div>
      )}
    </li>
  )
}, same)
