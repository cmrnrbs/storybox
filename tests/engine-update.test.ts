import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const place = vi.hoisted(() => ({ data: '' }))
vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => place.data } }))
const { newer, updatedEngine, updateEngine } = await import('../src/main/engine-update')

beforeEach(() => void (place.data = mkdtempSync(join(tmpdir(), 'motor-'))))
afterEach(() => {
  vi.unstubAllGlobals()
  rmSync(place.data, { recursive: true, force: true })
})

const pypi = (version: string, sha256: string, url = 'https://files.pythonhosted.org/x.whl') =>
  vi.stubGlobal('fetch', async (from: string) =>
    from.endsWith('/json')
      ? Response.json({ info: { version }, urls: [{ packagetype: 'bdist_wheel', url, digests: { sha256 } }] })
      : new Response('bozuk paket'))

it('sürümleri sayı olarak karşılaştırır', () => {
  expect(newer('1.32.10', '1.32.9')).toBe(true)
  expect(newer('1.32.9', '1.32.10')).toBe(false)
  expect(newer('1.32', '1.32.0')).toBe(false)
})

it('güncelse hiçbir şey indirmez', async () => {
  pypi('1.32.23', '')
  expect(await updateEngine('1.32.23')).toEqual({ status: 'current', version: '1.32.23' })
  expect(readdirSync(place.data)).toEqual([])
})

it('özeti tutmayan veya başka yerden gelen paketi kurmaz', async () => {
  pypi('9.0.0', '0'.repeat(64))
  await expect(updateEngine('1.0.0')).rejects.toThrow('doğrulanamadı')
  pypi('9.0.0', '', 'https://example.com/x.whl')
  await expect(updateEngine('1.0.0')).rejects.toThrow('bulunamadı')
  expect(updatedEngine()).toBeNull()
})

// Ağ ister: STORYBOX_PYPI=1 npm test
it.runIf(process.env.STORYBOX_PYPI)('gerçek paketi indirir, doğrular ve çalıştırır', async () => {
  const { status, version } = await updateEngine('1.0.0')
  expect(status).toBe('updated')
  expect(updatedEngine()).toBe(join(place.data, 'motor', version))
  expect(existsSync(join(place.data, 'motor', 'indirilen.whl'))).toBe(false)
}, 40_000)
