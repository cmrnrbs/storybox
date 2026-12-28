import { CalendarHeart, CircleAlert, Pause, Play, RefreshCw, Settings, Sparkles, Square, TriangleAlert, UserRoundX, UsersRound } from 'lucide-react'
import { useState } from 'react'
import { nameList } from '../../shared/names'
import type { AppState } from '../../shared/types'
import type { Page } from './App'
import { Brand } from './bits'
import { ago, count, progress, STOPPED, TASK, upcoming } from './text'

const NAV = [
  { name: 'today', label: 'Bugün', icon: Sparkles },
  { name: 'memories', label: 'Anılar', icon: CalendarHeart },
  { name: 'people', label: 'Kişiler', icon: UsersRound },
  { name: 'settings', label: 'Ayarlar', icon: Settings }
] as const

export function Sidebar({ state, page, go }: { state: AppState; page: Page; go: (page: Page) => void }) {
  const active = page.name === 'person' ? 'people' : page.name
  return (
    <aside>
      <Brand />
      <nav>
        {NAV.map(({ name, label, icon: Icon }) => (
          <button key={name} aria-current={active === name ? 'page' : undefined} onClick={() => go({ name })}>
            <Icon size={20} strokeWidth={1.8} aria-hidden />{label}
            {name === 'today' && state.unseen > 0 && <span className="pill" title="İzlenmemiş hikâye">+{count(state.unseen)}</span>}
            {name === 'people' && state.suggested > 0 && <span className="pill" title="Önerilen yeni kişi">{count(state.suggested)}</span>}
          </button>
        ))}
      </nav>
      <Status state={state} />
    </aside>
  )
}

function Status({ state }: { state: AppState }) {
  const { activity, paused, halt, nextAt, lastScanAt } = state
  const manual = state.settings.storyHours === 0
  const title = halt ? 'Tarama durdu' : paused ? 'Duraklatıldı' : !state.loggedIn ? 'Oturum kapalı' : activity ? TASK[activity.task] : manual ? 'Elle tarama' : 'Arşiv güncel'
  const detail = halt || !state.loggedIn ? 'Yukarıdaki uyarıya bak'
    : paused ? 'Yeni içerik indirilmiyor'
    : activity ? [progress(activity), activity.files && `${count(activity.files)} yeni`].filter(Boolean).join(', ')
    : manual ? (nextAt ? `Devamı ${upcoming(nextAt)}` : !state.selected.people ? 'Önce kişi seç' : lastScanAt ? `Son tarama ${ago(lastScanAt)}` : 'Henüz tarama yapılmadı')
    : nextAt ? `Sonraki tarama ${upcoming(nextAt)}` : 'Kişi seçince tarama başlar'
  // Elle taramada süren iş durdurulur, beklemeye alınmaz. Yalnızca eski paylaşımların sırası bekletilebilir.
  const stop = manual && activity !== null && activity.task !== 'older'
  return (
    <div className="status" data-kind={halt || !state.loggedIn ? 'bad' : paused ? 'paused' : activity ? 'busy' : 'ok'}>
      <strong>{title}{halt || !state.loggedIn ? <CircleAlert size={18} aria-hidden /> : paused ? <Pause size={18} fill="currentColor" aria-hidden /> : null}</strong>
      <span>{detail || 'Başlıyor'}</span>
      {activity && !paused && <Bar value={activity.total ? activity.done / activity.total : null} />}
      {state.loggedIn && !halt && (
        <div>
          {!activity && !paused && state.selected.people > 0 && (
            <button className="primary wide" onClick={() => window.api.scanNow()}><RefreshCw size={15} aria-hidden />Şimdi tara</button>
          )}
          {paused ? <button className="primary wide" onClick={() => window.api.pause(false)}><Play size={15} fill="currentColor" aria-hidden />Devam et</button>
            : stop ? <button className="wide" onClick={() => window.api.pause(true)}><Square size={13} fill="currentColor" aria-hidden />Durdur</button>
            : (!manual || activity || nextAt) && <button aria-label="Duraklat" title="Duraklat" onClick={() => window.api.pause(true)}><Pause size={15} fill="currentColor" aria-hidden /></button>}
        </div>
      )}
    </div>
  )
}

export const Bar = ({ value }: { value: number | null }) => (
  <div className="bar" role="progressbar" aria-label="İlerleme" aria-valuenow={value === null ? undefined : Math.round(value * 100)} data-unknown={value === null || undefined}>
    <i style={value === null ? undefined : { width: `${Math.min(100, value * 100)}%` }} />
  </div>
)

/** Kullanıcının ilgilenmesi gereken durum, her sayfanın üstünde. */
export function Notice({ state }: { state: AppState }) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const reason = !state.loggedIn ? 'login' : state.halt?.reason
  if (!reason) return state.lost.length ? <LostNotice state={state} /> : null
  const { title, body } = STOPPED[reason]
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true)
    await work().finally(() => setBusy(false))
  }
  const update = async () => {
    const { status } = await window.api.updateEngine()
    setNote(status === 'updated' ? 'Motor güncellendi.' : status === 'current' ? 'Motor zaten güncel; bir düzeltme çıkmasını bekleyip yarın dene.' : 'Güncelleme indirilemedi. İnternet bağlantını kontrol et.')
  }
  return (
    <div className="notice" role="alert">
      <TriangleAlert size={26} strokeWidth={1.8} aria-hidden />
      <div><strong>{title}</strong><p>{note || body}</p></div>
      {reason === 'login' ? <button className="primary" disabled={busy} onClick={() => act(window.api.login)}>Giriş yap</button> : (
        <>
          {(reason === 'engine' || reason === 'crash') && <button disabled={busy} onClick={() => act(update)}>{busy ? 'Güncelleniyor' : 'Motoru güncelle'}</button>}
          <button className="primary" disabled={busy} onClick={() => act(window.api.resume)}>Devam et</button>
        </>
      )}
    </div>
  )
}

/** Seçili kişi sessizce taramadan çıkmasın; kullanıcı görene kadar kalır. */
function LostNotice({ state: { lost, activity, paused } }: { state: AppState }) {
  const one = lost.length === 1
  return (
    <div className="notice" role="status">
      <UserRoundX size={26} strokeWidth={1.8} aria-hidden />
      <div>
        <strong>{nameList(lost.map((p) => p.username))} takip listende yok</strong>
        <p>{one ? 'Yeni içerikleri inmiyor, arşivi' : 'Yeni içerikleri inmiyor, arşivleri'} duruyor. Yeniden takip edersen indirme sürer.</p>
      </div>
      <button disabled={!!activity || paused} onClick={() => window.api.refreshPeople()}>Listeyi yenile</button>
      <button className="primary" onClick={() => window.api.dismissLost()}>Tamam</button>
    </div>
  )
}
