import '@fontsource-variable/onest'
import { createRoot } from 'react-dom/client'
import type { Api } from '../../shared/types'
import { App } from './App'
import './style.css'

declare global {
  interface Window {
    api: Api
  }
}

document.documentElement.dataset.platform = window.api.platform
createRoot(document.getElementById('root')!).render(<App />)
