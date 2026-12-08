import { describe, expect, it } from 'vitest'
import { detectInstallation } from './installation.ts'

const yes = () => true

describe('detectInstallation con entornos hostiles', () => {
  it('APPIMAGE relativo, vacío o con el Node fuera del montaje no es AppImage', () => {
    const execPath = '/tmp/.mount_x/usr/lib/nexo/node/node'
    for (const env of [
      { APPIMAGE: 'nexo.AppImage', APPDIR: '/tmp/.mount_x' },
      { APPIMAGE: '', APPDIR: '/tmp/.mount_x' },
      { APPIMAGE: '/a/nexo.AppImage' },
      { APPIMAGE: '/a/nexo.AppImage', APPDIR: 'relativo' },
      // Prefijo engañoso: `/tmp/.mount_x2` no contiene a `/tmp/.mount_x/...`.
      { APPIMAGE: '/a/nexo.AppImage', APPDIR: '/tmp/.mount_x2' },
      { APPIMAGE: '/a/nexo.AppImage', APPDIR: '/tmp/.mount' },
    ]) {
      const r = detectInstallation({ platform: 'linux', env, execPath, bundled: true, isFile: yes })
      expect(r.kind, JSON.stringify(env)).not.toBe('appimage')
    }
  })

  it('APPDIR con barras finales se normaliza', () => {
    const r = detectInstallation({
      platform: 'linux',
      env: { APPIMAGE: '/a/nexo.AppImage', APPDIR: '/tmp/.mount_x///' },
      execPath: '/tmp/.mount_x/usr/node',
      bundled: true,
      isFile: yes,
    })
    expect(r.kind).toBe('appimage')
  })

  it('un execPath relativo en Windows no se trata como instalación', () => {
    expect(
      detectInstallation({
        platform: 'win32',
        env: {},
        execPath: 'node.exe',
        bundled: true,
        isFile: yes,
      }).kind,
    ).toBe('unknown')
  })

  it('isFile que lanza no rompe la detección por omisión', () => {
    const r = detectInstallation({
      platform: 'linux',
      env: { APPIMAGE: '/no/existe/\u0000.AppImage', APPDIR: '/tmp/.mount_x' },
      execPath: '/tmp/.mount_x/usr/node',
      bundled: true,
    })
    expect(r.kind).toBe('unknown')
  })
})
