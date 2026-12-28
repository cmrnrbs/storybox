import { LogIn } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import type { AppState, Entry } from '../../shared/types'
import { Brand, Prints } from './bits'
import { useLive } from './live'
import { Memories } from './Memories'
import { People } from './People'
import { PersonPage } from './PersonPage'
import { PostViewer } from './PostViewer'
import { Settings } from './Settings'
import { Notice, Sidebar } from './Shell'
import { StoryPlayer } from './StoryPlayer'
import { Today } from './Today'

export type Page = { name: 'today' | 'memories' | 'people' | 'settings' } | { name: 'person'; id: string }
export type Open = (entries: Entry[], index: number) => void
export interface PageProps {
  state: AppState
  go: (page: Page) => void
  open: Open
}

export function App() {
  const state = useLive(['state', 'library', 'people'], () => window.api.state())
  const [page, setPage] = useState<Page>({ name: 'today' })
  const [viewer, setViewer] = useState<{ entries: Entry[]; index: number } | null>(null)
  const go = useCallback((next: Page) => setPage(next), [])
  // Hikâye ve paylaşım ayrı oynatıcıda açılır; ileri geri yalnızca aynı türde gezer.
  const open = useCallback<Open>((entries, index) => {
    const chosen = entries[index]
    const same = entries.filter((e) => e.kind === chosen.kind)
    setViewer({ entries: same, index: same.indexOf(chosen) })
  }, [])
  // ⌘K / Ctrl+K her sayfadan kişi aramasına götürür.
  useEffect(() => {
    const find = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k' || document.querySelector('dialog[open]')) return
      e.preventDefault()
      flushSync(() => setPage({ name: 'people' }))
      document.querySelector<HTMLInputElement>('.search input')?.focus()
    }
    window.addEventListener('keydown', find)
    return () => window.removeEventListener('keydown', find)
  }, [])

  if (!state) return null
  if (!state.loggedIn && !state.confirmed) return <Welcome />
  const setup = !state.confirmed
  const current: Page = setup ? { name: 'people' } : page
  const props = { state, go, open }
  return (
    <div className="app" data-setup={setup || undefined}>
      <div className="drag" />
      {!setup && <Sidebar state={state} page={current} go={go} />}
      <main key={current.name === 'person' ? current.id : current.name}>
        <Notice state={state} />
        {current.name === 'today' && <Today {...props} />}
        {current.name === 'memories' && <Memories {...props} />}
        {current.name === 'people' && <People {...props} />}
        {current.name === 'person' && <PersonPage {...props} id={current.id} />}
        {current.name === 'settings' && <Settings {...props} />}
      </main>
      {viewer?.entries[0].kind === 'story' && <StoryPlayer {...viewer} close={() => setViewer(null)} />}
      {viewer?.entries[0].kind === 'post' && (
        <PostViewer {...viewer} close={() => setViewer(null)} person={(id) => (setViewer(null), go({ name: 'person', id }))} />
      )}
    </div>
  )
}

function Welcome() {
  const [busy, setBusy] = useState(false)
  return (
    <div className="welcome">
      <div className="drag" />
      <section>
        <Brand />
        <h1>Hikâyeler 24&nbsp;saatte silinir. Seninkiler kalsın.</h1>
        <p>Seçtiğin arkadaşlarının hikâye ve paylaşımları kendiliğinden bilgisayarına iner. Hiçbiri buradan dışarı çıkmaz.</p>
        <button
          className="primary large" disabled={busy}
          onClick={async () => {
            setBusy(true)
            await window.api.login().finally(() => setBusy(false))
          }}
        >
          <LogIn size={20} />{busy ? 'Giriş penceresi açık' : 'Instagram ile giriş yap'}
        </button>
        <p className="small">Şifreni Instagram’ın kendi sayfasına yazarsın; uygulama onu okumaz ve kaydetmez.</p>
        <p className="small">Otomatik indirme Instagram kurallarına aykırıdır ve hesabının kısıtlanmasına yol açabilir.</p>
      </section>
      <div className="field"><Prints /></div>
    </div>
  )
}
