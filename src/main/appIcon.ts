import { app, nativeImage } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Lenore's app icon. Packaged builds embed resources/icon.ico in
 * Lenore.exe and ship resources/icon.png next to app.asar; in dev the source
 * resources folder is used directly.
 */
export function getAppIcon(): Electron.NativeImage | undefined {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, 'icon.png')]
    : [join(__dirname, '../../resources/icon.png'), join(__dirname, '../../resources/icon.ico')]
  for (const file of candidates) {
    if (!existsSync(file)) continue
    const image = nativeImage.createFromPath(file)
    if (!image.isEmpty()) return image
  }
  return undefined
}
