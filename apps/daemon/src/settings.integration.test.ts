import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NexoClient, settingsApi, webSocketTransport } from '@nexo/client'
import type { PaneId, SettingsView } from '@nexo/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { ScriptedAgentProvider } from './adapters/scripted-agent-provider.ts'
import { settingsPath, settingsPlatform } from './settings-file.ts'
import { startTestDaemon, type TestDaemon } from './test-helpers.ts'

const daemons: TestDaemon[] = []
const clients: NexoClient[] = []
const dirs: string[] = []

afterEach(async () => {
  for (const c of clients.splice(0)) c.close()
  for (const d of daemons.splice(0)) await d.cleanup()
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

const SCALE = Math.max(1, Number(process.env.NEXO_TEST_TIMEOUT_SCALE ?? '1') || 1)

async function until(check: () => boolean | Promise<boolean>, label: string): Promise<void> {
  const end = Date.now() + 10_000 * SCALE
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`tiempo agotado: ${label}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

async function tmp(prefix: string): Promise<string> {
  // realpath: en macOS /tmp es un enlace y la terminal informa la ruta real.
  const d = await realpath(await mkdtemp(join(tmpdir(), prefix)))
  dirs.push(d)
  return d
}

async function connect(daemon: TestDaemon) {
  const client = new NexoClient({
    transport: () =>
      webSocketTransport({ url: `ws://127.0.0.1:${daemon.port}/`, token: daemon.token }),
  })
  clients.push(client)
  await client.connect()
  await client.subscribe(['settings.changed'])
  return { client, api: settingsApi(client) }
}

/** Espacio sin carpeta con un panel de terminal y uno de agente. */
async function workspaceWithoutCwd(client: NexoClient) {
  const { workspace } = await client.call('workspace.create', { name: 'sin carpeta' })
  const { tab } = await client.call('tab.create', { workspaceId: workspace.id })
  const terminalPane = tab.panes[0]?.id as PaneId
  const { pane } = await client.call('pane.split', {
    paneId: terminalPane,
    direction: 'row',
    kind: 'agent',
  })
  return { workspace, terminalPane, agentPane: pane.id }
}

describe('settings.* y carpeta predeterminada en el daemon real', () => {
  it('un espacio sin carpeta abre agente y terminal en la carpeta personal del sistema', async () => {
    const home = await tmp('nexo-home-')
    const daemon = await startTestDaemon({
      agentProviders: [new ScriptedAgentProvider({ chunkMs: 1 })],
      homeDir: home,
    })
    daemons.push(daemon)
    const { client, api } = await connect(daemon)
    expect(await api.get()).toEqual({
      defaultCwd: home,
      defaultCwdSource: 'system',
      systemDefaultCwd: home,
      platform: settingsPlatform(),
      credentials: { claudeOAuthToken: false, anthropicApiKey: false },
    })
    const { terminalPane, agentPane } = await workspaceWithoutCwd(client)
    const { session } = await client.call('agent.create', { paneId: agentPane, provider: 'fake' })
    expect(session.cwd).toBe(home)

    const { terminalId } = await client.call('terminal.spawn', {
      paneId: terminalPane,
      cmd: process.execPath,
      args: ['-e', 'process.stdout.write("CWD=" + process.cwd() + "|")'],
      cols: 200,
      rows: 24,
    })
    let output = ''
    await until(async () => {
      output = (await client.call('terminal.read', { terminalId })).data
      return output.includes('|')
    }, 'salida de la terminal')
    expect(output).toContain(`CWD=${home}|`)

    // Un archivo de la carpeta predeterminada se puede ver aunque el espacio no tenga carpeta.
    await writeFile(join(home, 'nota.md'), '# hola')
    const stat = await client.call('fs.stat', { path: join(home, 'nota.md') })
    expect(stat.type).toBe('markdown')
  })

  it('cambia la carpeta en caliente, avisa a los clientes, la guarda y sobrevive al reinicio', async () => {
    const home = await tmp('nexo-home-')
    const project = await tmp('nexo-proyecto-')
    const daemon = await startTestDaemon({
      agentProviders: [new ScriptedAgentProvider({ chunkMs: 1 })],
      homeDir: home,
    })
    daemons.push(daemon)
    const { client, api } = await connect(daemon)
    const other = await connect(daemon)
    const seen: SettingsView[] = []
    other.api.onChanged((v) => seen.push(v))

    const view = await api.configure({ defaultCwd: project })
    expect(view).toMatchObject({ defaultCwd: project, defaultCwdSource: 'user' })
    await until(() => seen.length === 1, 'settings.changed')
    expect(seen[0]).toEqual(view)

    const { agentPane } = await workspaceWithoutCwd(client)
    const { session } = await client.call('agent.create', { paneId: agentPane, provider: 'fake' })
    expect(session.cwd).toBe(project)
    expect(JSON.parse(await readFile(settingsPath(daemon.stateDir), 'utf8'))).toEqual({
      version: 1,
      defaultCwd: project,
    })

    await expect(api.configure({ defaultCwd: join(project, 'no-existe') })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    })

    // Reinicio con el mismo estado: manda lo guardado.
    const stateDir = daemon.stateDir
    daemons.splice(0)
    for (const c of clients.splice(0)) c.close()
    await daemon.stop()
    const again = await startTestDaemon({ agentProviders: [], homeDir: home, stateDir })
    daemons.push(again)
    const second = await connect(again)
    expect(await second.api.get()).toMatchObject({ defaultCwd: project, defaultCwdSource: 'user' })
    expect(await second.api.configure({ defaultCwd: null })).toMatchObject({
      defaultCwd: home,
      defaultCwdSource: 'system',
    })
  })

  it('una carpeta guardada que ya no existe vuelve a la del sistema al arrancar', async () => {
    const home = await tmp('nexo-home-')
    const daemon = await startTestDaemon({ agentProviders: [], homeDir: home })
    daemons.push(daemon)
    await writeFile(
      settingsPath(daemon.stateDir),
      JSON.stringify({ version: 1, defaultCwd: join(home, 'borrada') }),
    )
    const stateDir = daemon.stateDir
    daemons.splice(0)
    await daemon.stop()
    const again = await startTestDaemon({ agentProviders: [], homeDir: home, stateDir })
    daemons.push(again)
    const { api } = await connect(again)
    expect(await api.get()).toMatchObject({ defaultCwd: home, defaultCwdSource: 'system' })
    expect(again.logs.join('\n')).toContain('ya no existe')
  })

  it('las credenciales quedan en memoria: ni en disco, ni en los logs, ni en la respuesta', async () => {
    const home = await tmp('nexo-home-')
    const daemon = await startTestDaemon({ agentProviders: ['claude'], homeDir: home })
    daemons.push(daemon)
    const { api } = await connect(daemon)
    const secret = 'sk-ant-oat01-SECRETO-integracion-1234567890'
    const view = await api.configure({ credentials: { claudeOAuthToken: secret } })
    expect(view.credentials).toEqual({ claudeOAuthToken: true, anthropicApiKey: false })
    expect(JSON.stringify(view)).not.toContain('SECRETO')
    expect(daemon.logs.join('\n')).not.toContain('SECRETO')
    expect(daemon.logs.join('\n')).toContain('credenciales en memoria actualizadas')
    await expect(readFile(settingsPath(daemon.stateDir), 'utf8')).rejects.toBeDefined()
    const cleared = await api.configure({ credentials: { claudeOAuthToken: null } })
    expect(cleared.credentials.claudeOAuthToken).toBe(false)
    // El redactor del daemon aprendió el valor: si alguna vez llega a un log, sale tachado.
    daemon.logger.info(`prueba ${secret}`)
    expect(daemon.logs.at(-1)).not.toContain('SECRETO')
  })
})
