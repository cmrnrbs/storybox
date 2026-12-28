import { app } from 'electron'
import { join } from 'node:path'

const devTarget = `${process.platform}-${process.arch}`

/** Motor dosyaları: geliştirmede engine/dist altında, pakette resources/engine altında. */
export function enginePaths() {
  const base = app.isPackaged ? join(process.resourcesPath, 'engine') : join(app.getAppPath(), 'engine')
  const runtime = app.isPackaged ? base : join(base, 'dist', devTarget)
  return {
    driver: join(base, 'run.py'),
    site: join(runtime, 'site'),
    python: join(runtime, 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  }
}

/** Kullanıcının Python ayarlarından etkilenmez ve paketin içine önbellek yazmaz (yazarsa Mac imzası bozulur). */
export const PYTHON_FLAGS = ['-I', '-B']

export const dataPath = (...parts: string[]) => join(app.getPath('userData'), ...parts)
