import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Entry } from '../../shared/types'
import type { PageProps } from './App'
import { Avatar, Badge, Empty, Face, Masonry, ratioOf, Thumb } from './bits'
import { useLive } from './live'
import { ago, count, dayMonth, progress, TASK, upcoming, weekday } from './text'

const entryRatio = (e: Entry) => ratioOf(e.items[0])

export function Today({ state, open, go }: PageProps) {
  const stories = useLive(['library'], () => window.api.recentStories())
  const first = useLive(['library'], () => window.api.feed(null))
  const [older, setOlder] = useState<Entry[]>([])
  const [end, setEnd] = useState(false)
  const posts = useMemo(() => {
    const known = new Set(first?.map((e) => e.key))
    return [...(first ?? []), ...older.filter((e) => !known.has(e.key))]
  }, [first, older])

  const more = useCallback(async () => {
    const last = posts.at(-1)
    if (!last || end) return
    const next = await window.api.feed(last.takenAt)
    if (next.length) setOlder((list) => [...list, ...next])
    else setEnd(true)
  }, [posts, end])
  const tail = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const observer = new IntersectionObserver(([e]) => e.isIntersecting && void more(), { rootMargin: '800px' })
    if (tail.current) observer.observe(tail.current)
    return () => observer.disconnect()
  }, [more])

  if (!stories || !first) return null
  const now = Date.now() / 1000
  const waiting = !stories.length && !posts.length
  const { activity } = state
  return (
    <div className="page today">
      <header>
        <div>
          <h1>{dayMonth(now)}{state.unseen > 0 && <span className="total" data-new>{count(state.unseen)} yeni hikâye</span>}</h1>
          <p>{weekday(now)}</p>
        </div>
      </header>

      {waiting && (
        <Empty title={activity ? 'İlk anılar yolda' : 'Henüz yeni bir şey yok'}>
          <p>
            {activity ? `${TASK[activity.task]}${progress(activity) ? `: ${progress(activity)}` : ''}. Uygulamayı kapatsan da arka planda sürer.`
              : state.selected.people === 0 ? 'Şu an seçili kimse yok.'
              : state.settings.storyHours === 0 ? 'Seçtiğin kişilerin yeni içerikleri için “Şimdi tara”ya bas.'
              : `Seçtiğin kişiler paylaştıkça burada görünecek.${state.nextAt ? ` Sonraki tarama ${upcoming(state.nextAt)}.` : ''}`}
          </p>
          {state.selected.people === 0 && <button className="primary" onClick={() => go({ name: 'people' })}>Kişi seç</button>}
        </Empty>
      )}

      {stories.length > 0 && (
        <section>
          <h2>Hikâyeler</h2>
          <div className="rail">
            {stories.map((e, i) => {
              const start = Math.max(0, e.items.findIndex((x) => !x.seen))
              const unseen = e.items.filter((x) => !x.seen).length
              return (
                <button key={e.key} className="story" data-new={unseen > 0 || undefined} onClick={() => open(stories, i)}
                  aria-label={`${e.username}, ${e.items.length} hikâye${unseen ? `, ${unseen} yeni` : ''}`}>
                  <span className="in">
                    <Thumb key={e.items[start].media} item={e.items[start]} />
                    <span className="shade" /><Badge entry={e} />
                    <span className="by"><Face on={unseen > 0} id={e.person} name={e.username} at={e.avatar} size={32} /><b>{e.username}</b><small>{ago(e.takenAt)}</small></span>
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {posts.length > 0 && (
        <section>
          <h2>Paylaşımlar</h2>
          <Masonry list={posts} ratio={entryRatio}>
            {(e) => (
              <article key={e.key} className="post">
                <button onClick={() => open(posts, posts.indexOf(e))} style={{ aspectRatio: entryRatio(e) }} aria-label={`${e.username} paylaşımı, ${count(e.expected)} öğe`}>
                  <Thumb item={e.items[0]} /><Badge entry={e} />
                </button>
                <button className="by" onClick={() => go({ name: 'person', id: e.person })}>
                  <Avatar id={e.person} name={e.username} at={e.avatar} size={32} /><b>{e.username}</b><small>{ago(e.takenAt)}</small>
                </button>
                {e.caption && <p>{e.caption}</p>}
              </article>
            )}
          </Masonry>
          <div ref={tail} />
        </section>
      )}
    </div>
  )
}
