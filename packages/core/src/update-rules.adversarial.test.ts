import { LIMITS, UpdateStatus } from '@nexo/contracts'
import { describe, expect, it } from 'vitest'
import { UPDATE_REPO as REPO, updateRelease as release, utf8Bytes } from './test-helpers.ts'
import {
  interpretRelease,
  isAllowedGithubUrl,
  isReleaseDownloadUrl,
  parseSha256Sums,
  parseVersion,
} from './update-rules.ts'

const opts = { repo: REPO, install: 'appimage' as const }

describe('interpretRelease con respuestas hostiles', () => {
  it('basura de cualquier forma no rompe nada', () => {
    for (const raw of [
      undefined,
      null,
      42,
      'release',
      [],
      {},
      { tag_name: 1 },
      { ...release(), assets: 'x' },
      { ...release(), assets: Array.from({ length: LIMITS.maxUpdateAssets + 1 }, () => ({})) },
      { ...release(), draft: 'false' },
    ]) {
      expect(interpretRelease(raw, opts).ok).toBe(false)
    }
  })

  it('notas enormes, con NUL y sustitutos sueltos salen saneadas y truncadas', () => {
    const body = `${'é'.repeat(LIMITS.maxUpdateNotesBytes)}\u0000\ud800`
    const r = interpretRelease(release('1.0.0', { body }), opts)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const notes = r.release.notes as string
    expect(utf8Bytes(notes).length).toBeLessThanOrEqual(LIMITS.maxUpdateNotesBytes)
    expect(notes).not.toContain('\u0000')
    // El resultado cabe en el contrato.
    expect(
      UpdateStatus.safeParse({
        enabled: true,
        current: '0.0.0',
        available: true,
        install: 'appimage',
        apply: 'replace',
        phase: 'idle',
        notes,
      }).success,
    ).toBe(true)
  })

  it('un recurso con la URL de otro sitio, otro repositorio o duplicado se ignora', () => {
    const name = 'nexo-workspace_1.0.0_linux_x64.AppImage'
    for (const url of [
      `https://evil.example/${REPO}/releases/download/v1.0.0/${name}`,
      `http://github.com/${REPO}/releases/download/v1.0.0/${name}`,
      `https://github.com/otro/repo/releases/download/v1.0.0/${name}`,
      `https://github.com/${REPO}/releases/download/v1.0.0/otro.AppImage`,
      `https://github.com\\@evil.example/${REPO}/releases/download/v1.0.0/${name}`,
    ]) {
      const assets = [{ name, browser_download_url: url, size: 10 }]
      const r = interpretRelease(release('1.0.0', { assets }), opts)
      expect(r.ok && r.release.asset, url).toBeUndefined()
    }
    const good = release('1.0.0').assets[0]
    const dup = interpretRelease(release('1.0.0', { assets: [good, good] }), opts)
    expect(dup.ok && dup.release.asset).toBeUndefined()
  })

  it('una página de release con esquema o host raros se rechaza', () => {
    for (const html_url of [
      'javascript:alert(1)',
      `http://github.com/${REPO}/releases/tag/v1.0.0`,
      `https://github.com.evil/${REPO}/releases/tag/v1.0.0`,
      `https://github.com/${REPO}/issues/1`,
    ]) {
      expect(interpretRelease(release('1.0.0', { html_url }), opts).ok, html_url).toBe(false)
    }
  })
})

describe('reglas con entradas hostiles', () => {
  it('versiones enormes o con números gigantes no pasan', () => {
    expect(parseVersion(`${'9'.repeat(20)}.0.0`)).toBeUndefined()
    expect(parseVersion(`1.0.0-${'a'.repeat(200)}`)).toBeUndefined()
    expect(parseVersion(undefined as unknown as string)).toBeUndefined()
  })

  it('SHA256SUMS enorme se rechaza sin procesarlo', () => {
    expect(() => parseSha256Sums('x'.repeat(LIMITS.maxUpdateSumsBytes + 1))).toThrow(
      'demasiado grande',
    )
    expect(() => parseSha256Sums(7 as unknown as string)).toThrow()
  })

  it('URLs con controles, espacios, barras invertidas o enormes no pasan', () => {
    for (const url of [
      'https://github.com/a\nb',
      'https://github.com/a b',
      'https://github.com\\evil.com/',
      'https:\\\\github.com/x',
      `https://github.com/${'a'.repeat(9000)}`,
      'https://github.com\u0000.evil/',
      '',
    ]) {
      expect(isAllowedGithubUrl(url), JSON.stringify(url.slice(0, 40))).toBe(false)
      expect(isReleaseDownloadUrl(url, REPO, 'x')).toBe(false)
    }
  })
})
