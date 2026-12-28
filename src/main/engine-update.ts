import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { dataPath, enginePaths, PYTHON_FLAGS } from './paths'

const run = promisify(execFile)
const HOME = () => dataPath('motor')

export function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('.').map((n) => parseInt(n, 10) || 0))
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

/** Uygulamanın içindekinden yeni bir motor kurulduysa klasörünü döndürür. */
export function updatedEngine(): string | null {
  if (!existsSync(HOME())) return null
  const [best] = readdirSync(HOME()).filter((n) => /^\d+(\.\d+)*$/.test(n)).sort((a, b) => (newer(a, b) ? -1 : 1))
  return best ? join(HOME(), best) : null
}

export async function engineVersion(folder: string | null): Promise<string | null> {
  const { python, driver, site } = enginePaths()
  const child = run(python, [...PYTHON_FLAGS, driver, site, ...(folder ? [folder] : [])], { timeout: 30_000, windowsHide: true })
  child.child.stdin?.end('{"mode":"version"}\n')
  const { stdout } = await child
  for (const line of stdout.split('\n').filter(Boolean)) {
    const event = JSON.parse(line)
    if (event.t === 'version') return event.version
  }
  return null
}

/** gallery-dl'in son sürümünü PyPI'dan alır, SHA-256 ile doğrular ve çalıştığını sınayınca kullanıma açar. */
export async function updateEngine(current: string): Promise<{ status: 'current' | 'updated'; version: string }> {
  const response = await fetch('https://pypi.org/pypi/gallery-dl/json')
  if (!response.ok) throw new Error(`PyPI: HTTP ${response.status}`)
  const info = (await response.json()) as {
    info: { version: string }
    urls: { packagetype: string; url: string; digests: { sha256: string } }[]
  }
  const version = info.info.version
  if (!/^\d+(\.\d+)*$/.test(version) || !newer(version, current)) return { status: 'current', version: current }
  const wheel = info.urls.find((u) => u.packagetype === 'bdist_wheel')
  if (!wheel || new URL(wheel.url).hostname !== 'files.pythonhosted.org') throw new Error('Uygun paket bulunamadı')
  const download = await fetch(wheel.url)
  if (!download.ok) throw new Error(`Paket: HTTP ${download.status}`)
  const data = Buffer.from(await download.arrayBuffer())
  if (createHash('sha256').update(data).digest('hex') !== wheel.digests.sha256) throw new Error('Paket doğrulanamadı')

  mkdirSync(HOME(), { recursive: true })
  const archive = join(HOME(), 'indirilen.whl')
  const target = join(HOME(), version)
  try {
    writeFileSync(archive, data)
    await run(enginePaths().python, [...PYTHON_FLAGS, '-m', 'zipfile', '-e', archive, target], { windowsHide: true })
    if ((await engineVersion(target)) !== version) throw new Error('Yeni motor çalışmadı')
  } catch (error) {
    rmSync(target, { recursive: true, force: true })
    throw error
  } finally {
    rmSync(archive, { force: true })
  }
  return { status: 'updated', version }
}
