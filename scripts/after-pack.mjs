// Motoru ya da lisansı eksik, içinde derleyenin klasör yolu geçen bir paketin sessizce çıkmasını engeller.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export default function ({ electronPlatformName, appOutDir, packager }) {
  const mac = electronPlatformName === 'darwin'
  const resources = mac ? join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents/Resources') : join(appOutDir, 'resources')
  const engine = join(resources, 'engine')
  for (const file of ['run.py', mac ? 'python/bin/python3' : 'python/python.exe', 'site/gallery_dl/__init__.py'])
    if (!existsSync(join(engine, file))) throw new Error(`Pakette indirme motoru eksik: ${join(engine, file)}`)
  for (const name of ['StoryBox.txt', 'electron.txt', 'chromium.html', 'react.txt', 'lucide.txt', 'onest.txt'])
    if (!existsSync(join(resources, 'licenses', name))) throw new Error(`Pakette lisans eksik: ${name}`)
  for (const entry of readdirSync(resources, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    if (readFileSync(file).includes(homedir())) throw new Error(`Pakette kişisel klasör yolu geçiyor: ${file}`)
  }
}
