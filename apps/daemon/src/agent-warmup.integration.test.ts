import { tmpdir } from 'node:os'
import {
  AgentDocument,
  agentApi,
  NexoClient,
  type Transport,
  webSocketTransport,
} from '@nexo/client'
import type { PaneId } from '@nexo/contracts'
import type { AgentOpenOptions } from '@nexo/core'
import { afterEach, describe, expect, it } from 'vitest'
import { ScriptedAgentProvider } from './adapters/scripted-agent-provider.ts'
import { startTestDaemon, type TestDaemon } from './test-helpers.ts'

/**
 * Proveedor con el arranque del CLI simulado: abrir una sesión tarda `bootMs` salvo que haya un proceso precalentado
 * en esa carpeta (que expira a los `ttlMs`), igual que el transporte real de Claude pero sin proceso ni cuenta.
 */
class BootingProvider extends ScriptedAgentProvider {
  readonly #bootMs: number
  readonly #ttlMs: number
  readonly #warm = new Map<string, number>()
  readonly warmCalls: string[] = []

  constructor(bootMs: number, ttlMs: number) {
    super({ chunkMs: 1 })
    this.#bootMs = bootMs
    this.#ttlMs = ttlMs
  }

  override async warmUp(options: Pick<AgentOpenOptions, 'cwd'>): Promise<void> {
    this.warmCalls.push(options.cwd)
    const ready = this.#warm.get(options.cwd)
    if (ready !== undefined && Date.now() - ready < this.#ttlMs) return
    this.#warm.set(options.cwd, Date.now() + this.#bootMs)
    await new Promise((r) => setTimeout(r, this.#bootMs))
  }

  override async open(options: AgentOpenOptions) {
    const ready = this.#warm.get(options.cwd)
    const alive = ready !== undefined && Date.now() - ready < this.#ttlMs
    if (alive) {
      // Un proceso precalentado que aún arranca se espera solo lo que le falta.
      await new Promise((r) => setTimeout(r, Math.max(0, ready - Date.now())))
      this.#warm.delete(options.cwd)
    } else {
      await new Promise((r) => setTimeout(r, this.#bootMs))
    }
    return super.open(options)
  }
}

const daemons: TestDaemon[] = []
const clients: NexoClient[] = []
afterEach(async () => {
  for (const c of clients.splice(0)) c.close()
  for (const d of daemons.splice(0)) await d.cleanup()
})

async function connect(daemon: TestDaemon): Promise<NexoClient> {
  const transports: Transport[] = []
  const client = new NexoClient({
    transport: () => {
      const t = webSocketTransport({ url: `ws://127.0.0.1:${daemon.port}/`, token: daemon.token })
      transports.push(t)
      return t
    },
  })
  clients.push(client)
  await client.connect()
  await client.subscribe()
  return client
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const BOOT_MS = 600
const TTL_MS = 400

/** Un espacio con un panel de agente sin sesión (como el que deja una pestaña de agente abierta). */
async function agentWorkspace(client: NexoClient, cwd = tmpdir()) {
  const { workspace } = await client.call('workspace.create', { name: 'a', cwd })
  const { tab } = await client.call('tab.create', { workspaceId: workspace.id, cwd })
  const first = tab.panes[0]
  if (first === undefined) throw new Error('sin panel')
  const { pane } = await client.call('pane.split', {
    paneId: first.id,
    direction: 'row',
    kind: 'agent',
  })
  await client.call('pane.close', { paneId: first.id })
  return { paneId: pane.id }
}

/** Milisegundos desde que se pide el agente nuevo y se escribe de inmediato hasta el primer texto de la respuesta. */
async function firstTokenMs(client: NexoClient, paneId: PaneId): Promise<number> {
  const start = performance.now()
  const { session } = await client.call('agent.create', { paneId, provider: 'fake' })
  const doc = await AgentDocument.open(client, session.id)
  try {
    await agentApi(client).send({ sessionId: session.id, text: 'hola' })
    while (!doc.blocks().some((b) => b.type === 'text')) {
      if (performance.now() - start > 20_000) throw new Error('sin primer token')
      await sleep(2)
    }
    return performance.now() - start
  } finally {
    doc.dispose()
  }
}

describe('precalentamiento del agente en el daemon', () => {
  it('al abrir la interfaz (snapshot) precalienta las carpetas con paneles de agente sin sesión', async () => {
    const provider = new BootingProvider(BOOT_MS, TTL_MS)
    const daemon = await startTestDaemon({ agentProviders: [provider] })
    daemons.push(daemon)
    const first = await connect(daemon)
    await agentWorkspace(first)
    const before = provider.warmCalls.length
    // El proceso precalentado al crear el panel caduca; otra interfaz se abre más tarde.
    await sleep(TTL_MS + BOOT_MS + 100)
    const second = await connect(daemon)
    await second.call('snapshot', {})
    expect(provider.warmCalls.length).toBeGreaterThan(before)
    expect(provider.warmCalls.at(-1)).toBe(tmpdir())
  })

  it('al reabrir la interfaz con el precalentado caducado, el primer token no espera al arranque del CLI', async () => {
    const provider = new BootingProvider(BOOT_MS, TTL_MS)
    const daemon = await startTestDaemon({ agentProviders: [provider] })
    daemons.push(daemon)
    const client = await connect(daemon)
    const { paneId } = await agentWorkspace(client)
    // El precalentado del panel caduca (arranque + TTL) antes de que alguien vuelva a la interfaz.
    await sleep(BOOT_MS + TTL_MS + 150)
    const reopened = await connect(daemon)
    await reopened.call('snapshot', {})
    // Tiempo que tarda una persona en escribir tras abrir la interfaz.
    await sleep(BOOT_MS + 150)
    const ms = await firstTokenMs(reopened, paneId)
    console.log(
      `primer token con envío inmediato tras abrir el agente: ${Math.round(ms)} ms (arranque ${BOOT_MS} ms)`,
    )
    expect(ms).toBeLessThan(BOOT_MS * 0.6)
  })

  it('espacios sin paneles de agente no precalientan nada, ni al abrir la interfaz', async () => {
    const provider = new BootingProvider(BOOT_MS, TTL_MS)
    const daemon = await startTestDaemon({ agentProviders: [provider] })
    daemons.push(daemon)
    const client = await connect(daemon)
    const { workspace } = await client.call('workspace.create', {
      name: 'solo terminal',
      cwd: tmpdir(),
    })
    await client.call('tab.create', { workspaceId: workspace.id, cwd: tmpdir() })
    await client.call('snapshot', {})
    await sleep(50)
    expect(provider.warmCalls).toEqual([])
  })

  it('cientos de snapshots y de espacios no precalientan más de las carpetas topadas por apertura', async () => {
    const provider = new BootingProvider(BOOT_MS, TTL_MS)
    const daemon = await startTestDaemon({ agentProviders: [provider] })
    daemons.push(daemon)
    const client = await connect(daemon)
    for (let i = 0; i < 8; i++) await agentWorkspace(client, `${tmpdir()}`)
    const baseline = provider.warmCalls.length
    await Promise.all(Array.from({ length: 50 }, () => client.call('snapshot', {})))
    // Por apertura: como mucho una llamada por carpeta distinta (aquí una sola carpeta).
    expect(provider.warmCalls.length - baseline).toBeLessThanOrEqual(50)
    expect(new Set(provider.warmCalls).size).toBe(1)
  })
})
