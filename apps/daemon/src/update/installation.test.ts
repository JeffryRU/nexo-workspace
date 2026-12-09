import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { detectInstallation, installerDir } from './installation.ts'

const yes = () => true
const no = () => false

describe('detectInstallation', () => {
  it('el repositorio es desarrollo', () => {
    expect(
      detectInstallation({ platform: 'linux', env: {}, execPath: '/usr/bin/node', bundled: false }),
    ).toEqual({ kind: 'dev' })
  })

  it('AppImage: APPIMAGE es un archivo y el Node está dentro del montaje', () => {
    const env = { APPIMAGE: '/home/u/Apps/nexo.AppImage', APPDIR: '/tmp/.mount_nexoAbc' }
    const execPath = '/tmp/.mount_nexoAbc/usr/lib/Nexo Workspace/nexo/node/node'
    expect(
      detectInstallation({ platform: 'linux', env, execPath, bundled: true, isFile: yes }),
    ).toEqual({ kind: 'appimage', appImagePath: '/home/u/Apps/nexo.AppImage' })
    // Sin el archivo, no es AppImage.
    expect(
      detectInstallation({ platform: 'linux', env, execPath, bundled: true, isFile: no }).kind,
    ).toBe('unknown')
  })

  it('.deb bajo /usr/lib', () => {
    expect(
      detectInstallation({
        platform: 'linux',
        env: {},
        execPath: '/usr/lib/Nexo Workspace/nexo/node/node',
        bundled: true,
      }).kind,
    ).toBe('deb')
  })

  it('Windows: NSIS con uninstall.exe y MSI sin él', () => {
    const execPath = 'C:\\Users\\u\\AppData\\Local\\Nexo Workspace\\nexo\\node\\node.exe'
    const seen: string[] = []
    const isFile = (p: string) => {
      seen.push(p)
      return p.endsWith('uninstall.exe')
    }
    expect(
      detectInstallation({ platform: 'win32', env: {}, execPath, bundled: true, isFile }).kind,
    ).toBe('nsis')
    expect(seen).toEqual(['C:\\Users\\u\\AppData\\Local\\Nexo Workspace\\uninstall.exe'])
    expect(
      detectInstallation({ platform: 'win32', env: {}, execPath, bundled: true, isFile: no }).kind,
    ).toBe('msi')
  })

  it('otras plataformas no se actualizan solas', () => {
    expect(
      detectInstallation({ platform: 'darwin', env: {}, execPath: '/x/node', bundled: true }).kind,
    ).toBe('unknown')
  })

  it('la carpeta de instaladores cuelga del estado', () => {
    const state = resolve('/home/u/.local/state/nexo')
    expect(installerDir(state)).toBe(join(state, 'updates'))
    expect(() => installerDir('relativo')).toThrow()
  })
})
