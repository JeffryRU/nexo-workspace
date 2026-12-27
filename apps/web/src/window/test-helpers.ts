import {
  type AgentSession,
  AgentSessionId,
  type Attention,
  type Block,
  type Tab,
  type Workspace,
} from '@nexo/contracts'
import { FAKE_PROVIDER, mkSession, settle } from '../agent/test-helpers.ts'
import type { createAppModel } from '../app/model.tsx'
import { view as settingsView } from '../settings/test-helpers.ts'
import { mountApp } from '../test-app.tsx'
import {
  attentionEvent,
  FakeClient,
  mkPane,
  mkTab,
  mkWorkspace,
  snapshotOf,
} from '../test-helpers.ts'

export const sid = (paneId: string) => AgentSessionId.parse(`agent-session-${paneId}`)

export type FakeAgent = {
  attention?: Attention
  blocks?: Block[]
  session?: Partial<AgentSession>
  /** Título de su pestaña; sin él, el que pone el daemon (no dice nada del agente). */
  tabTitle?: string
  /** `false`: el panel aún no tiene sesión. */
  withSession?: boolean
}

export const agentTab = (id: string, agent: FakeAgent = {}): Tab => ({
  ...mkTab(`t-${id}`, [id], { title: agent.tabTitle ?? 'Pestaña 1' }),
  panes: [
    mkPane(id, {
      kind: 'agent',
      attention: agent.attention ?? 'idle',
      ...(agent.withSession === false ? {} : { agentSessionId: sid(id) }),
    }),
  ],
})

/** Aplicación en la ventana de agentes: varios agentes, cada uno con su documento, y las pestañas que se le pasen. */
export async function mountWindow(
  agents: Record<string, FakeAgent>,
  options: {
    workspaces?: Workspace[]
    app?: Parameters<typeof createAppModel>[3]
    setup?: (client: FakeClient) => void
  } = {},
) {
  const docs = new Map(
    Object.entries(agents).map(([id, a]) => [
      sid(id) as string,
      { session: mkSession({ id: sid(id), ...a.session }), blocks: a.blocks ?? [] },
    ]),
  )
  const client = new FakeClient()
  client.handlers.set('agent.snapshot', (params) => {
    const { sessionId, fromIndex = 0 } = params as { sessionId: string; fromIndex?: number }
    const doc = docs.get(sessionId)
    if (doc === undefined) throw new Error(`sin sesión ${sessionId}`)
    return {
      session: doc.session,
      blocks: doc.blocks.filter((b) => b.index >= fromIndex),
      nextIndex: null,
    }
  })
  client.handlers.set('agent.providers', () => ({ providers: [FAKE_PROVIDER] }))
  client.handlers.set('settings.get', () => settingsView())
  let created = 0
  client.handlers.set('tab.create', () => ({ tab: mkTab(`nueva-${++created}`) }))
  client.handlers.set('pane.split', () => ({ pane: mkPane('dividido', { kind: 'agent' }) }))
  client.handlers.set('history.list', () => ({ projects: [], nextCursor: null, providers: [] }))
  options.setup?.(client)
  const tabs = Object.entries(agents).map(([id, a]) => agentTab(id, a))
  const app = await mountApp(
    snapshotOf(options.workspaces ?? [mkWorkspace('w1', tabs, { name: 'tienda' })]),
    client,
    { settingsDefaults: { windowStyle: 'agents' }, ...options.app },
  )
  const flush = async () => {
    app.frames.flush()
    await settle()
    app.frames.flush()
    await settle(2)
  }
  await flush()
  return {
    ...app,
    flush,
    emitBlock: (paneId: string, block: Block) =>
      client.emit('agent.block', { sessionId: sid(paneId), block }),
    emitAttention(paneId: string, attention: Attention, seq: number) {
      const { event, ...rest } = attentionEvent(paneId, attention, seq)
      client.emit(event, rest.data, seq)
    },
  }
}
