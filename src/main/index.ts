import {
  app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerMonitor, shell, Tray
} from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { REPO } from '../shared/about'
import { nameList } from '../shared/names'
import type { Api, AppState, Topic } from '../shared/types'
import { Assets, registerScheme } from './assets'
import { accountId, cookies, igSession, login, logout } from './auth'
import { openDatabase, Settings } from './db'
import { Engine } from './engine'
import { engineVersion, updatedEngine, updateEngine } from './engine-update'
import { Library } from './library'
import { Older } from './older'
import { dataPath, enginePaths, PYTHON_FLAGS } from './paths'
import { People } from './people'
import { Scheduler } from './scheduler'

/** Uygulamanın adı değişti: önceki adla açılmış klasör varsa oturum, seçimler ve arşiv orada sürer. */
const kept = (parent: string, before: string) => (existsSync(join(parent, before)) ? join(parent, before) : join(parent, 'StoryBox'))
const testData = app.isPackaged ? undefined : process.env.STORYBOX_DATA
app.setPath('userData', testData ?? kept(app.getPath('appData'), 'ani-kutusu'))
registerScheme()

let main: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false

if (!app.requestSingleInstanceLock()) app.quit()
else void app.whenReady().then(start)

function start() {
  mkdirSync(app.getPath('userData'), { recursive: true })
  const now = () => Math.floor(Date.now() / 1000)
  const db = openDatabase(dataPath('arsiv.sqlite3'))
  const settings = new Settings(db)
  const people = new People(db, settings, now)
  const library = new Library(db, now)
  const older = new Older(db, people, now)
  const defaultFolder = testData ? join(testData, 'arsiv') : kept(app.getPath('pictures'), 'Anı Kutusu')
  const folder = () => settings.get('folder') ?? defaultFolder
  let loggedIn = false
  let version: string | null = null
  let engineFolder = updatedEngine()

  const engine = new Engine(
    () => {
      // Testler ağa çıkmayan sahte motoru buradan verir; paketlenmiş uygulamada geçersizdir.
      if (!app.isPackaged && process.env.STORYBOX_ENGINE) {
        const [command, ...args] = JSON.parse(process.env.STORYBOX_ENGINE)
        return { command, args }
      }
      const { python, driver, site } = enginePaths()
      return { command: python, args: [...PYTHON_FLAGS, driver, site, ...(engineFolder ? [engineFolder] : [])] }
    },
    dataPath('motor-onbellek.sqlite3'),
    async () => {
      const me = await accountId()
      return me ? { me, cookies: await cookies(), userAgent: igSession().getUserAgent() } : null
    }
  )

  // Sık gelen değişiklikler tek bildirimde toplanır.
  const pending = new Set<Topic>()
  let timer: NodeJS.Timeout | null = null
  const changed = (...topics: Topic[]) => {
    for (const topic of topics) pending.add(topic)
    timer ??= setTimeout(() => {
      timer = null
      main?.webContents.send('changed', [...pending])
      if (pending.has('state')) updateTray()
      pending.clear()
    }, 250)
  }

  let checking = false
  const assets = new Assets(people, library, () => changed('people'))
  const scheduler = new Scheduler({
    engine, db, settings, people, library, older, now, account: accountId, root: folder, archive: dataPath('indirilenler.sqlite3'),
    onChange: changed,
    onFile: (event) => assets.fetchPoster(event),
    onPeople: () => void assets.fetchAvatars(),
    onPreview: (person, media, url) =>
      void assets.fetchOlder(person, media, url).then((ok) => {
        older.previewed(person, media, ok)
        changed('older')
      }),
    // Pencere öndeyse uyarı zaten orada görünür.
    onLost: (lost) => {
      if (testData || main?.isFocused()) return
      const note = new Notification({
        title: 'Takip listende bulunamadı', body: `${nameList(lost.map((p) => p.username))} için indirme durdu.`
      })
      note.on('click', show)
      note.show()
    }
  })
  assets.serve()

  const state = async (): Promise<AppState> => {
    loggedIn = (await accountId()) !== null
    const { suggested, ...selected } = people.counts()
    const runs = scheduler.runs()
    return {
      loggedIn,
      confirmed: settings.get('confirmedAt') !== null,
      paused: settings.get('paused'),
      halt: settings.get('halt'),
      activity: scheduler.activity && { ...scheduler.activity },
      nextAt: scheduler.nextAt(),
      lastScanAt: scheduler.lastScanAt(),
      peopleLoaded: settings.get('peopleAt') !== null,
      untyped: people.untyped().length,
      suggested,
      selected,
      lost: people.lost(),
      archive: library.totals(),
      unseen: library.unseen(),
      settings: {
        folder: folder(),
        storyHours: settings.get('storyHours'),
        openAtLogin: app.isPackaged && app.getLoginItemSettings().openAtLogin
      },
      version: app.getVersion(),
      engine: { version, updated: engineFolder !== null },
      runs
    }
  }

  const handlers: { [K in keyof Omit<Api, 'platform' | 'onChange'>]: (...args: Parameters<Api[K]>) => ReturnType<Api[K]> | Awaited<ReturnType<Api[K]>> } = {
    state,
    login: async () => {
      if (await login(main)) {
        if (settings.get('halt')?.reason === 'login') settings.set('halt', null)
        scheduler.wake()
      }
      changed('state')
    },
    logout: async () => {
      await logout()
      scheduler.forget()
      scheduler.stop()
      changed('state')
    },
    people: () => people.list(),
    select: (ids, change) => {
      const flags = Object.fromEntries(
        (['stories', 'posts'] as const).filter((k) => typeof change[k] === 'boolean').map((k) => [k, change[k]])
      )
      people.select(ids.map(String), flags)
      changed('people')
      if (settings.get('confirmedAt') !== null) scheduler.selectionChanged(ids)
      else changed('state')
    },
    confirm: () => {
      people.confirm()
      changed('people')
      // "Arşivi başlat" ilk taramayı da başlatır; elle taramada sonrakileri kullanıcı ister.
      scheduler.scanNow()
    },
    refreshPeople: () => scheduler.refreshPeople(),
    dismissLost: () => {
      people.dismissLost()
      changed('people')
    },
    scanNow: () => scheduler.scanNow(),
    pause: (paused) => scheduler.pause(paused === true),
    resume: () => scheduler.resume(),
    recentStories: () => library.recentStories(),
    feed: (before) => library.feed(before),
    person: (id) => {
      const person = people.get(String(id))
      if (!person) return null
      return {
        person, entries: library.ofPerson(person.id),
        older: { ...older.state(person.id), loading: scheduler.isBrowsing(person.id), resumesAt: scheduler.olderResumesAt() }
      }
    },
    olderCount: (id) => {
      if (people.get(id) && people.postCount(id) === null) scheduler.browse(id, 0)
    },
    olderAnswered: (id) => {
      if (people.get(id)) older.answered(id)
      changed('older')
    },
    olderList: (id) => ({ ...older.list(id), loading: scheduler.isBrowsing(id), error: scheduler.browseFailure(id) }),
    olderOpen: (id) => {
      if (people.get(id)?.following && older.open(id)) scheduler.browse(id)
      changed('older')
    },
    olderMore: (id) => {
      if (people.get(id)?.following && !older.list(id).ended) scheduler.browse(id)
    },
    olderClose: () => scheduler.endBrowse(),
    olderAll: (id) => {
      if (!people.get(id)?.following) return
      older.everything(id)
      changed('older')
      scheduler.wake()
    },
    olderPick: (id, posts) => {
      if (!people.get(id)?.following) return
      older.pick(id, posts.map(String))
      changed('older')
      scheduler.wake()
    },
    olderRetry: (id) => {
      older.retry(id)
      changed('older')
      scheduler.wake()
    },
    olderStop: (id) => {
      older.stop(id)
      scheduler.olderStopped(id)
    },
    month: (year, month) => library.month(year, month),
    day: (year, month, day) => library.day(year, month, day),
    memories: () => library.memories(),
    markSeen: (person, media) => {
      library.markSeen(String(person), media.map(String))
      changed('library')
    },
    reveal: (person, media) => {
      const found = library.file(String(person), String(media))
      if (found) shell.showItemInFolder(found.path)
    },
    openFolder: async () => {
      mkdirSync(folder(), { recursive: true })
      await shell.openPath(folder())
    },
    chooseFolder: async () => {
      const { filePaths } = await dialog.showOpenDialog(main!, {
        title: 'Yeni içeriklerin kaydedileceği klasör', defaultPath: folder(), properties: ['openDirectory', 'createDirectory']
      })
      if (filePaths[0]) settings.set('folder', filePaths[0])
      changed('state')
    },
    setStoryHours: (hours) => {
      if ([0, 4, 8, 12].includes(hours)) scheduler.setStoryHours(hours)
    },
    setOpenAtLogin: (open) => {
      if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: open === true, args: ['--gizli'] })
      changed('state')
    },
    updateEngine: async () => {
      try {
        const result = await updateEngine(version ?? '0')
        engineFolder = updatedEngine()
        version = result.version
        if (result.status === 'updated' && settings.get('halt')?.reason === 'engine') scheduler.resume()
        changed('state')
        return result
      } catch (error) {
        console.error(error)
        return { status: 'failed', version }
      }
    }
  }
  for (const [name, handler] of Object.entries(handlers))
    ipcMain.handle(name, (_event, ...args) => (handler as (...a: unknown[]) => unknown)(...args))

  createWindow(!process.argv.includes('--gizli'))
  createTray()
  app.on('activate', show)
  app.on('second-instance', show)
  app.on('window-all-closed', () => {
    if (settings.get('confirmedAt') === null) app.quit()
  })
  app.on('before-quit', () => {
    quitting = true
    scheduler.close()
  })
  powerMonitor.on('resume', () => setTimeout(() => scheduler.wake(), 15_000))
  setInterval(() => void scheduler.tick(), 60_000)
  void engineVersion(engineFolder).then(
    (v) => {
      version = v
      changed('state')
    },
    () => undefined
  )
  scheduler.wake()
  void checkFiles()
  void assets.clearOlder(older.expire()).catch(console.error)

  /** Kullanıcı Finder'da ya da Gezgin'de dosya silip dönünce galeri de güncellensin. */
  async function checkFiles() {
    if (checking) return
    checking = true
    try {
      if (await library.checkFiles()) changed('library', 'people', 'state')
    } catch (error) {
      console.error(error)
    } finally {
      checking = false
    }
  }

  function show() {
    if (!main) createWindow(true)
    else {
      main.show()
      main.focus()
    }
  }

  function createWindow(visible: boolean) {
    const mac = process.platform === 'darwin'
    const overlay = () => ({
      color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#f6f7fb' : '#0f1428', height: 44
    })
    const win = (main = new BrowserWindow({
      width: 1240,
      height: 820,
      minWidth: 860,
      minHeight: 600,
      show: false,
      title: 'StoryBox',
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0c11' : '#f7f8fb',
      titleBarStyle: mac ? 'hiddenInset' : 'hidden',
      trafficLightPosition: { x: 20, y: 20 },
      ...(mac ? {} : { titleBarOverlay: overlay() }),
      webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true }
    }))
    const retint = () => win.setTitleBarOverlay(overlay())
    if (!mac) nativeTheme.on('updated', retint)
    if (visible) win.once('ready-to-show', () => win.show())
    win.on('focus', () => void checkFiles())
    win.on('close', (event) => {
      if (quitting || settings.get('confirmedAt') === null) return
      event.preventDefault()
      win.hide()
      if (settings.get('hideNoticed')) return
      settings.set('hideNoticed', true)
      new Notification({
        title: 'StoryBox çalışmaya devam ediyor',
        body: `Tamamen kapatmak için ${mac ? 'menü çubuğundaki' : 'görev çubuğundaki'} simgeyi kullan.`
      }).show()
    })
    win.on('closed', () => {
      nativeTheme.off('updated', retint)
      main = null
    })
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\/www\.instagram\.com\//.test(url) || url === REPO) void shell.openExternal(url)
      return { action: 'deny' }
    })
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
    else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  }

  function createTray() {
    const name = process.platform === 'darwin' ? 'tepsiTemplate.png' : 'tepsi.png'
    const icon = nativeImage.createFromPath(join(app.getAppPath(), 'resources', name))
    tray = new Tray(icon)
    tray.setToolTip('StoryBox')
    tray.on('click', () => process.platform !== 'darwin' && show())
    updateTray()
  }

  function updateTray() {
    const paused = settings.get('paused')
    const manual = settings.get('storyHours') === 0
    const { activity } = scheduler
    const line = settings.get('halt') ? 'Durdu, ilgilenmen gerekiyor'
      : paused ? 'Duraklatıldı'
      : activity ? { people: 'Takip listesi alınıyor', types: 'Hesap türleri okunuyor', stories: 'Hikâyeler taranıyor', posts: 'Paylaşımlar taranıyor', browse: 'Eski paylaşımlar listeleniyor', older: 'Eski paylaşımlar iniyor' }[activity.task]
      : manual ? 'Elle tarama' : 'Arşiv güncel'
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: line, enabled: false },
        { type: 'separator' },
        { label: 'StoryBox’ı aç', click: show },
        { label: 'Şimdi tara', enabled: !activity && !paused && settings.get('confirmedAt') !== null, click: () => scheduler.scanNow() },
        {
          label: paused ? 'Devam et' : manual && activity?.task !== 'older' ? 'Durdur' : 'Duraklat',
          enabled: paused || !manual || activity !== null || scheduler.nextAt() !== null,
          click: () => scheduler.pause(!paused)
        },
        { type: 'separator' },
        { label: 'Çık', click: () => app.quit() }
      ])
    )
  }
}
