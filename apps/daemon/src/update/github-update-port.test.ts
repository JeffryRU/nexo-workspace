import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UpdateError } from '@nexo/core'
import { runUpdateConformance } from '@nexo/testkit/conformance'
import { afterEach, describe, expect, it } from 'vitest'
import { FakeGithub } from './fake-github.ts'
import { GithubUpdatePort } from './github-update-port.ts'

const REPO = 'JeffryRU/nexo-workspace'
const API = `https://api.github.com/repos/${REPO}/releases/latest`
const ORIGINAL = Buffer.from('APPIMAGE ORIGINAL')
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'nexo-update-'))
  const appImage = join(dir, 'Nexo.AppImage')
  await writeFile(appImage, ORIGINAL)
  const installers = join(dir, 'state', 'updates')
  const github = new FakeGithub()
  const port = new GithubUpdatePort({
    fetch: github.fetch,
    userAgent: 'nexo-workspace/0.0.0',
    appImagePath: appImage,
    installerDir: installers,
  })
  return { dir, appImage, installers, github, port }
}

runUpdateConformance('GithubUpdatePort (fetch falso)', async () => {
  const s = await setup()
  return {
    port: s.port,
    publish: (release) => {
      if (release === null) s.github.routes.set(API, { kind: 'status', status: 404 })
      else s.github.serve(API, Buffer.from(JSON.stringify(release)))
    },
    serve: (url, bytes) => s.github.serve(url, bytes),
    installed: async (mode, fileName) => {
      if (mode === 'replace') {
        const now = await readFile(s.appImage)
        return now.equals(ORIGINAL) ? undefined : new Uint8Array(now)
      }
      try {
        return new Uint8Array(await readFile(join(s.installers, fileName)))
      } catch {
        return undefined
      }
    },
    dispose: () => rm(s.dir, { recursive: true, force: true }),
  }
})

describe('GithubUpdatePort', () => {
  const dirs: string[] = []
  afterEach(async () => {
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
  })
  const make = async () => {
    const s = await setup()
    dirs.push(s.dir)
    return s
  }

  it('pide la API con User-Agent y cabeceras de GitHub, sin credenciales', async () => {
    const { github, port } = await make()
    github.serve(API, Buffer.from('{"tag_name":"v1.0.0"}'))
    await port.latestRelease({ repo: REPO })
    const headers = github.requests[0]?.init.headers as Record<string, string>
    expect(headers['User-Agent']).toBe('nexo-workspace/0.0.0')
    expect(headers.Accept).toBe('application/vnd.github+json')
    expect(Object.keys(headers).some((h) => /authorization|cookie/i.test(h))).toBe(false)
    expect(github.requests[0]?.init.redirect).toBe('manual')
  })

  it('sigue las redirecciones a los hosts de descarga de GitHub', async () => {
    const { github, port, appImage } = await make()
    const url = `https://github.com/${REPO}/releases/download/v1.0.0/x.AppImage`
    const final = 'https://release-assets.githubusercontent.com/github-production/abc?sig=1'
    const body = Buffer.from('NUEVO')
    github.routes.set(url, { kind: 'redirect', location: final })
    github.serve(final, body)
    await port.install({
      url,
      fileName: 'x.AppImage',
      sha256: sha(body),
      maxBytes: 1000,
      mode: 'replace',
    })
    expect(await readFile(appImage, 'utf8')).toBe('NUEVO')
  })

  it('un 404 de la API es "sin releases"; otro estado es UNAVAILABLE', async () => {
    const { github, port } = await make()
    expect(await port.latestRelease({ repo: REPO })).toBeNull()
    github.routes.set(API, { kind: 'status', status: 403 })
    await expect(port.latestRelease({ repo: REPO })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      message: 'HTTP 403',
    })
    github.serve(API, Buffer.from('<html>'))
    await expect(port.latestRelease({ repo: REPO })).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  })

  it('sustituye el archivo real cuando APPIMAGE es un enlace simbólico', async () => {
    const { dir, github } = await make()
    const real = join(dir, 'real.AppImage')
    const link = join(dir, 'enlace.AppImage')
    await writeFile(real, 'viejo')
    await symlink(real, link)
    const port = new GithubUpdatePort({ fetch: github.fetch, userAgent: 'x', appImagePath: link })
    const url = `https://github.com/${REPO}/releases/download/v1.0.0/a.AppImage`
    const body = Buffer.from('nuevo')
    github.serve(url, body)
    await port.install({
      url,
      fileName: 'a.AppImage',
      sha256: sha(body),
      maxBytes: 100,
      mode: 'replace',
    })
    expect(await readFile(real, 'utf8')).toBe('nuevo')
    expect(await readFile(link, 'utf8')).toBe('nuevo')
  })

  it('en modo instalador deja un solo instalador pendiente', async () => {
    const { github, port, installers } = await make()
    for (const v of ['1.0.0', '1.1.0']) {
      const name = `nexo-workspace_${v}_windows_x64-setup.exe`
      const url = `https://github.com/${REPO}/releases/download/v${v}/${name}`
      const body = Buffer.from(`setup ${v}`)
      github.serve(url, body)
      await port.install({
        url,
        fileName: name,
        sha256: sha(body),
        maxBytes: 100,
        mode: 'installer',
      })
    }
    expect(await readdir(installers)).toEqual(['nexo-workspace_1.1.0_windows_x64-setup.exe'])
  })

  it('un fallo no deja temporales junto al AppImage', async () => {
    const { dir, github, port } = await make()
    const url = `https://github.com/${REPO}/releases/download/v1.0.0/a.AppImage`
    github.serve(url, Buffer.from('contenido'))
    await expect(
      port.install({
        url,
        fileName: 'a.AppImage',
        sha256: '0'.repeat(64),
        maxBytes: 100,
        mode: 'replace',
      }),
    ).rejects.toBeInstanceOf(UpdateError)
    expect((await readdir(dir)).filter((n) => n.includes('.update-'))).toEqual([])
  })

  it('sin AppImage o sin carpeta de instaladores no instala', async () => {
    const { github } = await make()
    const port = new GithubUpdatePort({ fetch: github.fetch, userAgent: 'x' })
    const url = `https://github.com/${REPO}/releases/download/v1.0.0/a`
    for (const mode of ['replace', 'installer'] as const) {
      await expect(
        port.install({ url, fileName: 'a', sha256: '0'.repeat(64), maxBytes: 1, mode }),
      ).rejects.toMatchObject({ code: 'INSTALL' })
    }
  })
})
