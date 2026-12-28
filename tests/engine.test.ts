import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Engine } from '../src/main/engine'
import type { EngineEvent } from '../src/shared/types'

const fake = join(import.meta.dirname, 'fake-engine.mjs')
const secrets = async () => ({ cookies: { sessionid: 'gizli' }, me: '1', userAgent: 'test' })
const make = (s = secrets as () => Promise<Awaited<ReturnType<typeof secrets>> | null>) =>
  new Engine(() => ({ command: process.execPath, args: [fake] }), ':memory:', s)

afterEach(() => {
  delete process.env.FAKE_ENGINE
})

describe('Engine', () => {
  it('işi bitirir ve çerezleri komut satırına değil stdin’e yazar', async () => {
    const events: any[] = []
    const engine = new Engine(
      () => ({ command: process.execPath, args: [fake] }), ':memory:', secrets
    )
    expect(await engine.run({ mode: 'tray' }, (e) => events.push(e))).toEqual({ ok: true })
    expect(events[0].echo).toMatchObject({ mode: 'tray', cookies: { sessionid: 'gizli' }, me: '1' })
  })

  it('aynı anda tek iş çalıştırır ve bekleme saatini sonraki işe aktarır', async () => {
    const engine = make()
    const logs: any[][] = [[], []]
    await Promise.all(logs.map((log) => engine.run({ mode: 'tray' }, (e) => log.push(e))))
    expect(logs[1][0].at).toBeGreaterThanOrEqual(logs[0].at(-1).at)
    expect(logs[1][0].echo.last_request).toBe(100)
  })

  it('durma nedenini iletir', async () => {
    process.env.FAKE_ENGINE = 'limit'
    expect(await make().run({ mode: 'tray' }, () => {})).toEqual({ ok: false, reason: 'limit', message: '429' })
  })

  it('çökmeyi başarı saymaz ve sonraki işi engellemez', async () => {
    const engine = make()
    process.env.FAKE_ENGINE = 'crash'
    expect(await engine.run({ mode: 'tray' }, () => {})).toMatchObject({ ok: false, reason: 'crash', message: expect.stringContaining("bozuldu") })
    process.env.FAKE_ENGINE = 'ok'
    expect(await engine.run({ mode: 'tray' }, () => {})).toEqual({ ok: true })
  })

  it('iptal edilince süreci kapatır', async () => {
    process.env.FAKE_ENGINE = 'hang'
    const abort = new AbortController()
    const run = make().run({ mode: 'tray' }, (e: EngineEvent) => e.t === 'begin' && abort.abort(), abort.signal)
    expect(await run).toMatchObject({ ok: false, reason: 'cancelled' })
  })

  it('kesilen işten sonra bekleme saatini sıfırlamaz', async () => {
    const engine = make()
    process.env.FAKE_ENGINE = 'hang'
    const abort = new AbortController()
    await engine.run({ mode: 'tray' }, (e: EngineEvent) => e.t === 'begin' && abort.abort(), abort.signal)
    process.env.FAKE_ENGINE = 'ok'
    let last = 0
    await engine.run({ mode: 'tray' }, (e: any) => e.t === 'begin' && (last = e.echo.last_request))
    expect(Date.now() / 1000 - last).toBeLessThan(5)
  })

  it('tam başlarken gelen kesme isteğini kaçırmaz', async () => {
    const abort = new AbortController()
    const engine = make(async () => (abort.abort(), secrets()))
    const events: EngineEvent[] = []
    expect(await engine.run({ mode: 'tray' }, (e) => events.push(e), abort.signal)).toMatchObject({ reason: 'cancelled' })
    expect(events).toEqual([])
  })

  it('oturum yoksa motoru hiç başlatmaz', async () => {
    const engine = new Engine(() => { throw new Error('başlatılmamalı') }, '', async () => null)
    expect(await engine.run({ mode: 'following' }, () => {})).toMatchObject({ ok: false, reason: 'login' })
  })

  it('bulunamayan motoru çökme olarak bildirir', async () => {
    const engine = new Engine(() => ({ command: '/yok/boyle/dosya', args: [] }), '', secrets)
    expect(await engine.run({ mode: 'tray' }, () => {})).toMatchObject({ ok: false, reason: 'crash' })
  })
})

const root = join(import.meta.dirname, '..', 'engine')
const runtime = join(root, 'dist', `${process.platform}-${process.arch}`)
const python = join(runtime, 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
// -B: testler, pakete girecek motorun içinde önbellek dosyası bırakmasın.
const flags = ['-I', '-B']

describe.runIf(existsSync(python))('Gerçek motor (çevrimdışı)', () => {
  it('başlar ve sürümünü bildirir', async () => {
    const engine = new Engine(
      () => ({ command: python, args: [...flags, join(root, 'run.py'), join(runtime, 'site')] }), ':memory:', async () => null
    )
    const events: EngineEvent[] = []
    expect(await engine.run({ mode: 'version' }, (e) => events.push(e))).toEqual({ ok: true })
    expect(events[0]).toEqual({ t: 'version', version: '1.32.23' })
  })

  it('sürücü testlerini geçer', () => {
    execFileSync(python, [...flags, '-W', 'ignore', join(root, 'test_run.py'), join(runtime, 'site')], { stdio: 'pipe' })
  })
})
