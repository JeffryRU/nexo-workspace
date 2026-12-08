import { statSync } from 'node:fs'
import { isAbsolute, join, posix, win32 } from 'node:path'
import type { InstallKind } from '@nexo/contracts'

export type Installation = {
  kind: InstallKind
  /** El AppImage que se sustituye (solo `appimage`). */
  appImagePath?: string
}

export type InstallationProbe = {
  platform: NodeJS.Platform
  env: Readonly<Record<string, string | undefined>>
  /** Node que ejecuta el daemon (`process.execPath`): en el paquete, `<recursos>/nexo/node/node[.exe]`. */
  execPath: string
  /** `false` en el repositorio (desarrollo). */
  bundled: boolean
  isFile?: (path: string) => boolean
}

const defaultIsFile = (path: string): boolean => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * Cómo está instalada la copia que corre, para saber si se puede actualizar sola:
 * - **appimage**: Linux con `APPIMAGE` (ruta absoluta a un archivo) y el Node dentro de `APPDIR` (el montaje).
 * - **deb**: Linux con el paquete bajo `/usr/lib/` (no se toca: lo gestiona apt).
 * - **nsis** / **msi**: Windows; NSIS deja `uninstall.exe` junto a la app, el MSI no.
 * - **dev**: el repositorio. **unknown**: lo demás.
 */
export function detectInstallation(probe: InstallationProbe): Installation {
  if (!probe.bundled) return { kind: 'dev' }
  const isFile = probe.isFile ?? defaultIsFile
  if (probe.platform === 'linux') {
    const appImage = probe.env.APPIMAGE
    const appDir = probe.env.APPDIR
    if (
      appImage !== undefined &&
      appDir !== undefined &&
      posix.isAbsolute(appImage) &&
      posix.isAbsolute(appDir) &&
      probe.execPath.startsWith(`${appDir.replace(/\/+$/, '')}/`) &&
      isFile(appImage)
    ) {
      return { kind: 'appimage', appImagePath: appImage }
    }
    if (probe.execPath.startsWith('/usr/lib/')) return { kind: 'deb' }
    return { kind: 'unknown' }
  }
  if (probe.platform === 'win32') {
    if (!win32.isAbsolute(probe.execPath)) return { kind: 'unknown' }
    // <instalación>\nexo\node\node.exe
    const root = win32.dirname(win32.dirname(win32.dirname(probe.execPath)))
    return { kind: isFile(win32.join(root, 'uninstall.exe')) ? 'nsis' : 'msi' }
  }
  return { kind: 'unknown' }
}

/** Carpeta donde se deja el instalador verificado de Windows (la misma que busca el escritorio). */
export function installerDir(stateDir: string): string {
  if (!isAbsolute(stateDir)) throw new Error('el directorio de estado debe ser absoluto')
  return join(stateDir, 'updates')
}
