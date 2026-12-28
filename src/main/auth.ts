import { BrowserWindow, session, shell } from 'electron'

const HOME = 'https://www.instagram.com/'
const LOGIN = `${HOME}accounts/login/`
// Giriş akışının uğrayabildiği alan adları; başka her adres engellenir.
const ALLOWED = ['instagram.com', 'facebook.com', 'meta.com', 'accountscenter.com']

export const igSession = () => session.fromPartition('persist:instagram')

export function isAllowed(address: string): boolean {
  try {
    const { protocol, hostname } = new URL(address)
    return protocol === 'https:' && ALLOWED.some((d) => hostname === d || hostname.endsWith(`.${d}`))
  } catch {
    return false
  }
}

export async function cookies(): Promise<Record<string, string>> {
  const all = await igSession().cookies.get({ domain: 'instagram.com' })
  return Object.fromEntries(all.map((c) => [c.name, c.value]))
}

/** Oturum açıksa kullanıcının kendi Instagram kimliğini, değilse null döndürür. */
export async function accountId(): Promise<string | null> {
  const jar = await cookies()
  return jar.sessionid && jar.ds_user_id ? jar.ds_user_id : null
}

let window: BrowserWindow | null = null

/** Instagram'ın kendi giriş sayfasını açar. Uygulama sayfaya kod eklemez, yazılanları okumaz. */
export async function login(parent: BrowserWindow | null): Promise<boolean> {
  if (window) {
    window.focus()
    return false
  }
  const ses = igSession()
  ses.setPermissionRequestHandler((_wc, _permission, allow) => allow(false))
  const win = (window = new BrowserWindow({
    parent: parent ?? undefined,
    width: 480,
    height: 760,
    title: 'Instagram girişi',
    autoHideMenuBar: true,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false }
  }))
  // Adres her zaman başlıkta görünsün ki şifrenin nereye yazıldığı belli olsun.
  const showHost = () => win.setTitle(`Instagram girişi: ${new URL(win.webContents.getURL() || HOME).hostname}`)
  win.on('page-title-updated', (event) => event.preventDefault())
  win.webContents.on('did-navigate', showHost)
  const guard = (event: Electron.Event, url: string) => {
    if (!isAllowed(url)) event.preventDefault()
  }
  win.webContents.on('will-navigate', guard)
  win.webContents.on('will-redirect', guard)
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowed(url)) void win.loadURL(url)
    else if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  return new Promise((resolve) => {
    const onCookie = async () => {
      if (!(await accountId())) return
      await ses.cookies.flushStore()
      if (!win.isDestroyed()) win.close()
    }
    ses.cookies.on('changed', onCookie)
    win.on('closed', async () => {
      window = null
      ses.cookies.off('changed', onCookie)
      resolve((await accountId()) !== null)
    })
    win.loadURL(LOGIN).catch(() => {
      // Bağlantı yoksa Electron'un hata sayfası görünür; pencereyi kullanıcı kapatır.
    })
  })
}

export async function logout(): Promise<void> {
  await igSession().clearStorageData()
}
