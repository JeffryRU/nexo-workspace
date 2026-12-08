import { describe, expect, it } from 'vitest'
import { updateRelease as release } from './test-helpers.ts'
import {
  applyModeFor,
  assetNameFor,
  compareVersions,
  interpretRelease,
  isAllowedGithubUrl,
  isNewerVersion,
  isReleaseDownloadUrl,
  parseSha256Sums,
  parseVersion,
  versionFromTag,
} from './update-rules.ts'

const REPO = 'JeffryRU/nexo-workspace'
const HASH = 'a'.repeat(64)

describe('versiones', () => {
  it('parsea x.y.z con y sin prerelease', () => {
    expect(parseVersion('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: [] })
    expect(parseVersion('1.2.3-rc.1')).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ['rc', 1],
    })
    expect(parseVersion('1.2')).toBeUndefined()
    expect(parseVersion('v1.2.3')).toBeUndefined()
    expect(parseVersion('1.2.3-01')).toBeUndefined()
    expect(parseVersion('1.2.3-a..b')).toBeUndefined()
  })

  it('sigue la precedencia de SemVer', () => {
    const ordered = [
      '0.0.0',
      '1.0.0-alpha',
      '1.0.0-alpha.1',
      '1.0.0-alpha.beta',
      '1.0.0-beta',
      '1.0.0-beta.2',
      '1.0.0-beta.11',
      '1.0.0-rc.1',
      '1.0.0',
      '1.0.1',
      '1.10.0',
      '2.0.0',
    ]
    for (let i = 0; i + 1 < ordered.length; i++) {
      expect(compareVersions(ordered[i] as string, ordered[i + 1] as string)).toBe(-1)
      expect(compareVersions(ordered[i + 1] as string, ordered[i] as string)).toBe(1)
    }
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(() => compareVersions('x', '1.0.0')).toThrow()
  })

  it('isNewerVersion nunca baja de versión y rechaza basura', () => {
    expect(isNewerVersion('0.1.0', '0.0.0')).toBe(true)
    expect(isNewerVersion('0.0.0', '0.1.0')).toBe(false)
    expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false)
    expect(isNewerVersion('1.0.0-rc.1', '1.0.0')).toBe(false)
    expect(isNewerVersion('basura', '0.0.0')).toBe(false)
  })

  it('lee la versión de la etiqueta', () => {
    expect(versionFromTag('v1.2.3')).toBe('1.2.3')
    expect(versionFromTag('1.2.3')).toBe('1.2.3')
    expect(versionFromTag('vv1.2.3')).toBeUndefined()
    expect(versionFromTag('release-1')).toBeUndefined()
  })
})

describe('instalación y recursos', () => {
  it('solo AppImage y NSIS se aplican solas', () => {
    expect(applyModeFor('appimage')).toBe('replace')
    expect(applyModeFor('nsis')).toBe('installer')
    for (const k of ['deb', 'msi', 'dev', 'unknown'] as const)
      expect(applyModeFor(k)).toBe('manual')
  })

  it('nombra los recursos como collect-installers', () => {
    expect(assetNameFor('1.2.0', 'appimage')).toBe('nexo-workspace_1.2.0_linux_x64.AppImage')
    expect(assetNameFor('1.2.0', 'nsis')).toBe('nexo-workspace_1.2.0_windows_x64-setup.exe')
    expect(assetNameFor('1.2.0', 'deb')).toBeUndefined()
    expect(assetNameFor('../x', 'appimage')).toBeUndefined()
  })
})

describe('SHA256SUMS', () => {
  it('lee el formato de sha256sum (texto y binario)', () => {
    const sums = parseSha256Sums(`${HASH}  a.AppImage\n${'B'.repeat(64)} *b.exe\n\n`)
    expect(sums.get('a.AppImage')).toBe(HASH)
    expect(sums.get('b.exe')).toBe('b'.repeat(64))
  })

  it('acepta CRLF y duplicados idénticos; rechaza conflictos y líneas malas', () => {
    expect(parseSha256Sums(`${HASH}  a\r\n${HASH}  a\r\n`).size).toBe(1)
    expect(() => parseSha256Sums(`${HASH}  a\n${'b'.repeat(64)}  a\n`)).toThrow('dos sumas')
    expect(() => parseSha256Sums(`${HASH} a\n`)).toThrow()
    expect(() => parseSha256Sums('hola\n')).toThrow()
    expect(() => parseSha256Sums(`${HASH}  ../a\n`)).toThrow()
  })
})

describe('URLs', () => {
  it('solo HTTPS a hosts de GitHub', () => {
    expect(isAllowedGithubUrl('https://api.github.com/repos/a/b/releases/latest')).toBe(true)
    expect(isAllowedGithubUrl('https://objects.githubusercontent.com/x?y=1')).toBe(true)
    expect(isAllowedGithubUrl('https://GITHUB.com:443/x')).toBe(true)
    expect(isAllowedGithubUrl('http://github.com/x')).toBe(false)
    expect(isAllowedGithubUrl('https://github.com:8443/x')).toBe(false)
    expect(isAllowedGithubUrl('https://evil.com/github.com')).toBe(false)
    expect(isAllowedGithubUrl('https://github.com.evil.com/')).toBe(false)
    expect(isAllowedGithubUrl('https://a@github.com/')).toBe(false)
  })

  it('la descarga debe ser un recurso de una release de este repositorio', () => {
    const ok = `https://github.com/${REPO}/releases/download/v1.0.0/x.AppImage`
    expect(isReleaseDownloadUrl(ok, REPO, 'x.AppImage')).toBe(true)
    expect(isReleaseDownloadUrl(ok, REPO.toLowerCase(), 'x.AppImage')).toBe(true)
    expect(isReleaseDownloadUrl(ok, REPO, 'y.AppImage')).toBe(false)
    expect(isReleaseDownloadUrl(ok, 'otro/repo', 'x.AppImage')).toBe(false)
    expect(isReleaseDownloadUrl(`${ok}?x=1`, REPO, 'x.AppImage')).toBe(false)
    expect(
      isReleaseDownloadUrl(
        `https://github.com/${REPO}/releases/download/../x.AppImage`,
        REPO,
        'x.AppImage',
      ),
    ).toBe(false)
  })
})

describe('interpretRelease', () => {
  it('reduce la release a lo que importa para AppImage', () => {
    const r = interpretRelease(release(), { repo: REPO, install: 'appimage' })
    expect(r).toEqual({
      ok: true,
      release: {
        version: '1.2.0',
        releaseUrl: `https://github.com/${REPO}/releases/tag/v1.2.0`,
        publishedAt: '2026-12-01T10:00:00Z',
        notes: 'Notas de la versión',
        asset: {
          name: 'nexo-workspace_1.2.0_linux_x64.AppImage',
          url: `https://github.com/${REPO}/releases/download/v1.2.0/nexo-workspace_1.2.0_linux_x64.AppImage`,
          size: 1000,
        },
        sums: {
          name: 'SHA256SUMS',
          url: `https://github.com/${REPO}/releases/download/v1.2.0/SHA256SUMS`,
          size: 300,
        },
      },
    })
  })

  it('para .deb no hay recurso que aplicar, pero sí la versión y el enlace', () => {
    const r = interpretRelease(release(), { repo: REPO, install: 'deb' })
    expect(r.ok && r.release.asset).toBeUndefined()
    expect(r.ok && r.release.version).toBe('1.2.0')
  })

  it('rechaza borradores, prereleases y etiquetas que no son versiones', () => {
    expect(
      interpretRelease(release('1.0.0', { draft: true }), { repo: REPO, install: 'nsis' }).ok,
    ).toBe(false)
    expect(
      interpretRelease(release('1.0.0', { prerelease: true }), { repo: REPO, install: 'nsis' }).ok,
    ).toBe(false)
    expect(
      interpretRelease(release('1.0.0', { tag_name: 'nightly' }), { repo: REPO, install: 'nsis' })
        .ok,
    ).toBe(false)
  })

  it('rechaza una página de otro repositorio', () => {
    const r = interpretRelease(
      release('1.0.0', { html_url: 'https://github.com/otro/repo/releases/tag/v1.0.0' }),
      { repo: REPO, install: 'appimage' },
    )
    expect(r).toEqual({ ok: false, reason: 'la release no es de este repositorio' })
  })
})
