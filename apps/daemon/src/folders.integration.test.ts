import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentApi, NexoClient, NexoClientError, webSocketTransport } from '@nexo/client'
import type { PaneId } from '@nexo/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { ScriptedAgentProvider } from './adapters/scripted-agent-provider.ts'
import { startTestDaemon, type TestDaemon } from './test-helpers.ts'

const daemons: TestDaemon[] = []
const clients: NexoClient[] = []
const dirs: string[] = []

afterEach(async () => {
  for (const c of clients.splice(0)) c.close()
  for (const d of daemons.splice(0)) await d.cleanup()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function boot() {
  const daemon = await startTestDaemon({ agentProviders: [new ScriptedAgentProvider()] })
  daemons.push(daemon)
  const client = new NexoClient({
    transport: () =>
      webSocketTransport({ url: `ws://127.0.0.1:${daemon.port}/`, token: daemon.token }),
  })
  clients.push(client)
  await client.connect()
  return client
}

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'nexo-folders-')))
  dirs.push(dir)
  return dir
}

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p
    return 'OK'
  } catch (e) {
    if (e instanceof NexoClientError) return `${e.code}: ${e.message}`
    throw e
  }
}

describe('carpetas de espacios y agentes en el daemon', () => {
  it('workspace.create y workspace.setCwd solo aceptan carpetas absolutas que existan', async () => {
    const client = await boot()
    const dir = tempDir()
    const file = join(dir, 'archivo.txt')
    writeFileSync(file, 'x')
    for (const cwd of ['relativa', join(dir, 'no-existe'), file]) {
      expect(await failure(client.call('workspace.create', { name: 'x', cwd }))).toMatch(
        /^INVALID_PARAMS: /,
      )
    }
    const { workspace } = await client.call('workspace.create', { name: 'p', cwd: dir })
    const other = join(dir, 'otra')
    mkdirSync(other)
    await client.call('workspace.setCwd', { workspaceId: workspace.id, cwd: other })
    expect((await client.call('workspace.list', {})).workspaces[0]?.cwd).toBe(other)
    await client.call('workspace.setCwd', { workspaceId: workspace.id, cwd: null })
    expect((await client.call('workspace.list', {})).workspaces[0]?.cwd).toBeUndefined()
  })

  it('agent.create rechaza una carpeta que no existe con el mismo mensaje que Ajustes', async () => {
    const client = await boot()
    const dir = tempDir()
    const { workspace } = await client.call('workspace.create', { name: 'p', cwd: dir })
    const { tab } = await client.call('tab.create', { workspaceId: workspace.id })
    const first = tab.panes[0]?.id as PaneId
    const { pane } = await client.call('pane.split', {
      paneId: first,
      direction: 'row',
      kind: 'agent',
    })
    const agents = agentApi(client)
    const missing = await failure(
      agents.create({ paneId: pane.id, provider: 'fake', cwd: join(dir, 'borrada') }),
    )
    expect(missing).toBe('INVALID_PARAMS: la carpeta no existe o no es un directorio')
    const { session } = await agents.create({ paneId: pane.id, provider: 'fake' })
    expect(session.cwd).toBe(dir)
  })
})
