import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LIMITS } from '@nexo/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { FakeGithub } from './fake-github.ts'
import { GithubUpdatePort } from './github-update-port.ts'

const REPO = 'JeffryRU/nexo-workspace'
const URL_A = `https://github.com/${REPO}/releases/download/v1.0.0/a.AppImage`
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

describe('GithubUpdatePort con un GitHub hostil', () => {
  const dirs: string[] = []
  afterEach(async () => {
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
  })
  const make = async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nexo-update-adv-'))
    dirs.push(dir)
    const appImage = join(dir, 'Nexo.AppImage')
    await writeFile(appImage, 'original')
    const github = new FakeGithub()
    const port = new GithubUpdatePort({
      fetch: github.fetch,
      userAgent: 'x',
      appImagePath: appImage,
    })
    return { dir, appImage, github, port }
  }
  const unchanged = async (appImage: string) =>
    expect(await readFile(appImage, 'utf8')).toBe('original')

  it('redirecciones a otros sitios, sin HTTPS o raras se rechazan', async () => {
    for (const location of [
      'http://objects.githubusercontent.com/x',
      'https://evil.example/x',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://github.com.evil.example/x',
      'https://u:p@objects.githubusercontent.com/x',
      '//evil.example/x',
    ]) {
      const { github, port, appImage } = await make()
      github.routes.set(URL_A, { kind: 'redirect', location })
      await expect(
        port.install({
          url: URL_A,
          fileName: 'a.AppImage',
          sha256: '0'.repeat(64),
          maxBytes: 10,
          mode: 'replace',
        }),
        location,
      ).rejects.toMatchObject({ code: 'FORBIDDEN_URL' })
      await unchanged(appImage)
    }
  })

  it('un bucle de redirecciones se corta', async () => {
    const { github, port } = await make()
    github.routes.set(URL_A, { kind: 'redirect', location: URL_A })
    await expect(port.fetchText({ url: URL_A, maxBytes: 10 })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      message: 'demasiadas redirecciones',
    })
    expect(github.requests.length).toBe(6)
  })

  it('una redirección sin Location o con una enorme falla', async () => {
    const { github, port } = await make()
    github.routes.set(URL_A, { kind: 'redirect', location: '' })
    // `Response` no admite Location vacía como null: se fuerza con un estado 3xx sin cabecera.
    github.routes.set(URL_A, { kind: 'status', status: 302 })
    await expect(port.fetchText({ url: URL_A, maxBytes: 10 })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    })
    github.routes.set(URL_A, {
      kind: 'redirect',
      location: `https://github.com/${'a'.repeat(9000)}`,
    })
    await expect(port.fetchText({ url: URL_A, maxBytes: 10 })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    })
  })

  it('un Content-Length que miente o un cuerpo sin fin se cortan en el tope', async () => {
    const { github, port, appImage, dir } = await make()
    github.serve(URL_A, Buffer.from('xx'), {
      'content-length': String(LIMITS.maxUpdateAssetBytes * 2),
    })
    await expect(
      port.install({
        url: URL_A,
        fileName: 'a.AppImage',
        sha256: sha(Buffer.from('xx')),
        maxBytes: 100,
        mode: 'replace',
      }),
    ).rejects.toMatchObject({ code: 'TOO_LARGE' })
    github.routes.set(URL_A, { kind: 'endless', chunk: new Uint8Array(4096) })
    await expect(
      port.install({
        url: URL_A,
        fileName: 'a.AppImage',
        sha256: '0'.repeat(64),
        maxBytes: 64 * 1024,
        mode: 'replace',
      }),
    ).rejects.toMatchObject({ code: 'TOO_LARGE' })
    await unchanged(appImage)
    expect((await readdir(dir)).filter((n) => n.includes('.update-'))).toEqual([])
  })

  it('una API que responde sin parar se corta en su tope', async () => {
    const { github, port } = await make()
    github.routes.set(`https://api.github.com/repos/${REPO}/releases/latest`, {
      kind: 'endless',
      chunk: new Uint8Array(64 * 1024).fill(0x20),
    })
    await expect(port.latestRelease({ repo: REPO })).rejects.toMatchObject({ code: 'TOO_LARGE' })
  })

  it('un error de red o una suma mal formada no instalan nada', async () => {
    const { github, port, appImage } = await make()
    github.routes.set(URL_A, { kind: 'error', error: new TypeError('fetch failed') })
    await expect(
      port.install({
        url: URL_A,
        fileName: 'a.AppImage',
        sha256: '0'.repeat(64),
        maxBytes: 10,
        mode: 'replace',
      }),
    ).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    github.serve(URL_A, Buffer.from('x'))
    await expect(
      port.install({
        url: URL_A,
        fileName: 'a.AppImage',
        sha256: 'zz',
        maxBytes: 10,
        mode: 'replace',
      }),
    ).rejects.toMatchObject({ code: 'INTEGRITY' })
    await unchanged(appImage)
  })

  it('abortar a mitad de la descarga deja el AppImage intacto', async () => {
    const { github, port, appImage, dir } = await make()
    github.routes.set(URL_A, { kind: 'endless', chunk: new Uint8Array(1024) })
    const listeners = new Set<() => void>()
    const signal = {
      aborted: false,
      addEventListener: (_: 'abort', l: () => void) => listeners.add(l),
      removeEventListener: (_: 'abort', l: () => void) => listeners.delete(l),
    }
    let seen = 0
    const pending = port.install({
      url: URL_A,
      fileName: 'a.AppImage',
      sha256: '0'.repeat(64),
      maxBytes: 1024 * 1024 * 1024,
      mode: 'replace',
      signal,
      onProgress: () => {
        if (++seen === 5) {
          signal.aborted = true
          for (const l of listeners) l()
        }
      },
    })
    await expect(pending).rejects.toMatchObject({ code: 'ABORTED' })
    await unchanged(appImage)
    expect((await readdir(dir)).filter((n) => n.includes('.update-'))).toEqual([])
  })

  it('nombres de instalador hostiles no se escriben fuera de la carpeta', async () => {
    const { github, dir } = await make()
    const port = new GithubUpdatePort({
      fetch: github.fetch,
      userAgent: 'x',
      installerDir: join(dir, 'u'),
    })
    for (const fileName of [
      '../../evil.exe',
      'nexo-workspace_1.0.0_windows_x64-setup.exe/../x',
      'x.exe',
    ]) {
      await expect(
        port.install({
          url: URL_A,
          fileName,
          sha256: '0'.repeat(64),
          maxBytes: 10,
          mode: 'installer',
        }),
      ).rejects.toMatchObject({ code: 'INSTALL' })
    }
  })
})
