// İndirme motorunu hazırlar: taşınabilir Python + gallery-dl.
// Kullanım: node scripts/fetch-engine.mjs [darwin-arm64|darwin-x64|win32-x64 ...]
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'engine')
const PY_VERSION = '3.13.18'
const PY_BUILD = '20261215'
const TARGETS = {
  'darwin-arm64': {
    triple: 'aarch64-apple-darwin',
    sha256: 'd48c41b0e03bb060c3a87e18b00e4b1947671fb0286fa6c9066e1637f40c82c8',
    pip: ['macosx_11_0_arm64', 'macosx_10_13_universal2']
  },
  'darwin-x64': {
    triple: 'x86_64-apple-darwin',
    sha256: 'f42a1c210e73a27dcbecb5bafc0ef6733b5d9f2606c73fc714ecef3e3428cfc0',
    pip: ['macosx_10_13_x86_64', 'macosx_10_13_universal2']
  },
  'win32-x64': {
    triple: 'x86_64-pc-windows-msvc',
    sha256: '8eeb270d51cc9cd544cb6c314719f170b251859b61016ec7915494d016ef5932',
    pip: ['win_amd64']
  }
}

const host = `${process.platform}-${process.arch}`
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : [host]

async function python(target) {
  const { triple, sha256 } = TARGETS[target]
  const name = `cpython-${PY_VERSION}+${PY_BUILD}-${triple}-install_only_stripped.tar.gz`
  const archive = join(ROOT, '.cache', name)
  if (!existsSync(archive)) {
    const url = `https://github.com/astral-sh/python-build-standalone/releases/download/${PY_BUILD}/${encodeURIComponent(name)}`
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
    mkdirSync(dirname(archive), { recursive: true })
    writeFileSync(`${archive}.part`, Buffer.from(await response.arrayBuffer()))
    renameSync(`${archive}.part`, archive)
  }
  const actual = createHash('sha256').update(readFileSync(archive)).digest('hex')
  if (actual !== sha256) {
    rmSync(archive)
    throw new Error(`${name}: SHA-256 uyuşmuyor (${actual})`)
  }
  const out = join(ROOT, 'dist', target)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  execFileSync('tar', ['-xzf', archive, '-C', out])
}

function packages(target) {
  const out = join(ROOT, 'dist', target, 'site')
  const hostPython = join(
    ROOT, 'dist', host, 'python',
    process.platform === 'win32' ? 'python.exe' : 'bin/python3'
  )
  execFileSync(hostPython, [
    // -B: Python önbellek dosyaları derleyen bilgisayarın klasör yolunu pakete taşır.
    '-I', '-B', '-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '--no-compile',
    '--require-hashes', '--only-binary=:all:', '--implementation', 'cp',
    '--python-version', '3.13', ...TARGETS[target].pip.flatMap((tag) => ['--platform', tag]),
    '--target', out, '-r', join(ROOT, 'requirements.txt')
  ], { stdio: 'inherit' })
  // Kullanılmayan komut kısayolları; ilk satırlarında yine o klasör yolu durur.
  rmSync(join(out, 'bin'), { recursive: true, force: true })
}

for (const target of wanted) if (!TARGETS[target]) throw new Error(`Bilinmeyen hedef: ${target}`)
const all = [...new Set([...(existsSync(join(ROOT, 'dist', host, 'python')) ? [] : [host]), ...wanted])]
await Promise.all(all.map(python))
for (const target of all) {
  packages(target)
  console.log(`hazır: ${target}`)
}
