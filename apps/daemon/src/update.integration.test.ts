import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NexoClient, updateApi, webSocketTransport } from '@nexo/client'
import type { UpdateProgress, UpdateStatus } from '@nexo/contracts'
import { FakeUpdatePort } from '@nexo/testkit'
import { afterEach, describe, expect, it } from 'vitest'
import { startTestDaemon, type TestDaemon } from './test-helpers.ts'
import { FakeGithub } from './update/fake-github.ts'
import { GithubUpdatePort } from './update/github-update-port.ts'
import { DAEMON_VERSION } from './version.ts'

const REPO = 'JeffryRU/nexo-workspace'
const daemons: TestDaemon[] = []
const clients: NexoClient[] = []
const dirs: string[] = []

afterEach(async () => {
  for (const c of clients.splice(0)) c.close()
  for (const d of daemons.splice(0)) await d.cleanup()
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

function release(version: string, payload: Uint8Array) {
  const base = `https://github.com/${REPO}/releases/download/v${version}`
  const name = `nexo-workspace_${version}_linux_x64.AppImage`
  return {
    json: {
      tag_name: `v${version}`,
      html_url: `https://github.com/${REPO}/releases/tag/v${version}`,
      draft: false,
      prerelease: false,
      published_at: '2026-12-01T00:00:00Z',
      body: '## Novedades\n- Se actualiza sola',
      assets: [
        { name, browser_download_url: `${base}/${name}`, size: payload.length },
        { name: 'SHA256SUMS', browser_download_url: `${base}/SHA256SUMS`, size: 100 },
      ],
    },
    assetUrl: `${base}/${name}`,
    sumsUrl: `${base}/SHA256SUMS`,
    sums: `${createHash('sha256').update(payload).digest('hex')}  ${name}\n`,
  }
}

async function connect(daemon: TestDaemon) {
  const client = new NexoClient({
    transport: () =>
      webSocketTransport({ url: `ws://127.0.0.1:${daemon.port}/`, token: daemon.token }),
  })
  clients.push(client)
  await client.connect()
  await client.subscribe(['update.available', 'update.progress'])
  return { client, api: updateApi(client) }
}

describe('update.* en el daemon', () => {
  it('por omisión está desactivado: informa sin salir a la red', async () => {
    const port = new FakeUpdatePort()
    const daemon = await startTestDaemon({
      update: { port, installation: { kind: 'appimage', appImagePath: '/x' } },
    })
    daemons.push(daemon)
    const { api } = await connect(daemon)
    const s = await api.check(true)
    expect(s).toMatchObject({
      enabled: false,
      available: false,
      current: DAEMON_VERSION,
      apply: 'replace',
    })
    expect(port.calls.latestRelease).toBe(0)
    await expect(api.apply()).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('AppImage de punta a punta: check, evento, apply con progreso y el archivo sustituido', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nexo-update-int-'))
    dirs.push(dir)
    const appImage = join(dir, 'Nexo.AppImage')
    await writeFile(appImage, 'viejo')
    const payload = Buffer.from('AppImage nueva '.repeat(5000))
    const r = release('1.0.0', payload)
    const github = new FakeGithub()
    github.chunkBytes = 8192
    github.serve(
      `https://api.github.com/repos/${REPO}/releases/latest`,
      Buffer.from(JSON.stringify(r.json)),
    )
    github.serve(r.assetUrl, payload)
    github.serve(r.sumsUrl, Buffer.from(r.sums))
    const daemon = await startTestDaemon({
      update: {
        enabled: true,
        port: new GithubUpdatePort({ fetch: github.fetch, userAgent: 'x', appImagePath: appImage }),
        installation: { kind: 'appimage', appImagePath: appImage },
        config: { progressIntervalMs: 0 },
      },
    })
    daemons.push(daemon)
    const { api } = await connect(daemon)
    const available: UpdateStatus[] = []
    const progress: UpdateProgress[] = []
    api.onAvailable((s) => available.push(s))
    api.onProgress((p) => progress.push(p))

    const s = await api.check(true)
    expect(s).toMatchObject({
      enabled: true,
      available: true,
      latest: '1.0.0',
      install: 'appimage',
      apply: 'replace',
      releaseUrl: `https://github.com/${REPO}/releases/tag/v1.0.0`,
    })
    expect(s.notes).toContain('Se actualiza sola')

    expect(await api.apply()).toEqual({ ready: 'relaunch', version: '1.0.0' })
    expect((await readFile(appImage)).equals(payload)).toBe(true)
    expect(progress.map((p) => p.phase)).toContain('downloading')
    expect(progress.at(-1)?.phase).toBe('ready')
    expect(available.some((a) => a.phase === 'ready')).toBe(true)
    expect((await api.check()).phase).toBe('ready')
  })

  it('una suma que no coincide deja el AppImage intacto y el error visible', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nexo-update-int-'))
    dirs.push(dir)
    const appImage = join(dir, 'Nexo.AppImage')
    await writeFile(appImage, 'viejo')
    const payload = Buffer.from('malicioso')
    const r = release('1.0.0', payload)
    const github = new FakeGithub()
    github.serve(
      `https://api.github.com/repos/${REPO}/releases/latest`,
      Buffer.from(JSON.stringify(r.json)),
    )
    github.serve(r.assetUrl, payload)
    github.serve(
      r.sumsUrl,
      Buffer.from(`${'0'.repeat(64)}  nexo-workspace_1.0.0_linux_x64.AppImage\n`),
    )
    const daemon = await startTestDaemon({
      update: {
        enabled: true,
        port: new GithubUpdatePort({ fetch: github.fetch, userAgent: 'x', appImagePath: appImage }),
        installation: { kind: 'appimage', appImagePath: appImage },
      },
    })
    daemons.push(daemon)
    const { api } = await connect(daemon)
    await expect(api.apply()).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await readFile(appImage, 'utf8')).toBe('viejo')
    expect(await api.check()).toMatchObject({ phase: 'error' })
  })

  it('params de más dan INVALID_PARAMS', async () => {
    const daemon = await startTestDaemon({ update: { port: new FakeUpdatePort() } })
    daemons.push(daemon)
    const { client } = await connect(daemon)
    await expect(client.call('update.check', { extra: 1 } as never)).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    })
  })
})
