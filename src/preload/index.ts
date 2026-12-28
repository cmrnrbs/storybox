import { contextBridge, ipcRenderer } from 'electron'
import type { Api, Topic } from '../shared/types'

const names = [
  'state', 'login', 'logout', 'people', 'select', 'confirm', 'refreshPeople', 'dismissLost', 'scanNow', 'pause', 'resume',
  'recentStories', 'feed', 'person', 'month', 'day', 'memories', 'markSeen', 'reveal', 'openFolder', 'chooseFolder',
  'setStoryHours', 'setOpenAtLogin', 'updateEngine', 'olderCount', 'olderAnswered', 'olderList', 'olderOpen',
  'olderMore', 'olderClose', 'olderAll', 'olderPick', 'olderRetry', 'olderStop'
] as const satisfies (keyof Api)[]

const calls = Object.fromEntries(names.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(name, ...args)]))

contextBridge.exposeInMainWorld('api', {
  ...calls,
  platform: process.platform,
  onChange: (listener: (topics: Topic[]) => void) => {
    const handler = (_event: unknown, topics: Topic[]) => listener(topics)
    ipcRenderer.on('changed', handler)
    return () => ipcRenderer.off('changed', handler)
  }
})
