import { describe, expect, it } from 'vitest'
import {
  GithubRelease,
  UpdateProgress,
  UpdateReleaseUrl,
  UpdateRepo,
  UpdateStatus,
} from './update.ts'

const base = {
  enabled: true,
  current: '0.0.0',
  available: false,
  install: 'appimage',
  apply: 'replace',
  phase: 'idle',
} as const

describe('contrato de update.*', () => {
  it('UpdateStatus acepta el estado mínimo y uno completo', () => {
    expect(UpdateStatus.parse(base)).toEqual(base)
    const full = {
      ...base,
      available: true,
      latest: '1.2.0-rc.1',
      releaseUrl: 'https://github.com/JeffryRU/nexo-workspace/releases/tag/v1.2.0-rc.1',
      publishedAt: '2026-12-01T00:00:00Z',
      notes: 'Notas',
      checkedAt: 1,
      phase: 'ready',
      progress: { phase: 'ready', receivedBytes: 10, totalBytes: 10 },
      ready: 'relaunch',
      reason: 'algo',
    }
    expect(UpdateStatus.parse(full)).toEqual(full)
  })

  it('UpdateStatus rechaza campos de más, versiones raras y enlaces fuera de GitHub', () => {
    expect(UpdateStatus.safeParse({ ...base, extra: 1 }).success).toBe(false)
    expect(UpdateStatus.safeParse({ ...base, current: 'v1.0.0' }).success).toBe(false)
    expect(
      UpdateStatus.safeParse({ ...base, releaseUrl: 'https://evil.example/releases' }).success,
    ).toBe(false)
    expect(UpdateStatus.safeParse({ ...base, reason: 'a\nb' }).success).toBe(false)
    expect(UpdateStatus.safeParse({ ...base, notes: 'x\u0000' }).success).toBe(false)
  })

  it('UpdateProgress acota los bytes', () => {
    expect(UpdateProgress.safeParse({ phase: 'downloading', receivedBytes: -1 }).success).toBe(
      false,
    )
    expect(
      UpdateProgress.safeParse({ phase: 'downloading', receivedBytes: 1, totalBytes: 0 }).success,
    ).toBe(false)
  })

  it('UpdateRepo y UpdateReleaseUrl', () => {
    expect(UpdateRepo.safeParse('JeffryRU/nexo-workspace').success).toBe(true)
    for (const bad of ['a', 'a/b/c', '-a/b', 'a/..', 'a/.']) {
      expect(UpdateRepo.safeParse(bad).success, bad).toBe(false)
    }
    expect(UpdateReleaseUrl.safeParse('https://github.com/a/b/releases').success).toBe(true)
    expect(UpdateReleaseUrl.safeParse('https://github.com/a/b/issues').success).toBe(false)
  })

  it('GithubRelease es laxo con los campos que no usa y estricto con los que sí', () => {
    const r = {
      tag_name: 'v1.0.0',
      html_url: 'https://github.com/a/b/releases/tag/v1.0.0',
      draft: false,
      prerelease: false,
      assets: [{ name: 'x', browser_download_url: 'https://x', size: 1, otro: true }],
      author: { login: 'alguien' },
    }
    expect(GithubRelease.safeParse(r).success).toBe(true)
    expect(GithubRelease.safeParse({ ...r, draft: 'no' }).success).toBe(false)
  })
})
