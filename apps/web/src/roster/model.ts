import type { Attention, Block, PaneId } from '@nexo/contracts'
import type { AgentPaneModel } from '../agent/pane-model.ts'
import type { AgentRegistry } from '../agent/registry.ts'
import type { AttentionModel } from '../attention/model.ts'
import { byUrgency } from '../attention/urgency.ts'
import type { TabState, WorkspaceState } from '../state/model.ts'
import { type AppStore, findPaneTab } from '../state/store.ts'
import {
  agentDetail,
  agentTitle,
  changedFiles,
  diffOf,
  type PendingBlock,
  pendingBlock,
  RECENT_BLOCKS,
} from './describe.ts'

/** Un agente tal como lo pintan la lista, el tablero y el buscador. */
export type AgentEntry = {
  paneId: PaneId
  workspace: WorkspaceState
  tab: TabState
  title: string
  /** Proveedor de la sesión; sin sesión todavía no hay ninguno. */
  provider: string | undefined
  attention: Attention
  detail: string
  updatedAt: number | undefined
  pending: PendingBlock | undefined
}

/**
 * Los agentes de todos los espacios. No guarda nada: junta el árbol de paneles, la atención que ve el usuario y el
 * documento de cada sesión, que ya mantiene su `AgentPaneModel`. Se trabaja con ids de panel (`ordered`) y cada fila lee
 * lo suyo (`entry`), así un agente que escribe solo repinta su fila.
 */
export function createRosterModel(deps: {
  store: AppStore
  agents: AgentRegistry
  attention: AttentionModel
}) {
  const { store, agents, attention } = deps

  const recentBlocks = (agent: AgentPaneModel): Block[] =>
    agent
      .ids()
      .slice(-RECENT_BLOCKS)
      .reverse()
      .map((id) => agent.block(id)())
      .filter((b) => b !== undefined)

  const firstMessage = (agent: AgentPaneModel): string | undefined => {
    for (const id of agent.ids().slice(0, RECENT_BLOCKS)) {
      const b = agent.block(id)()
      if (b?.type === 'user') return b.text
    }
    return undefined
  }

  const countFiles = (agent: AgentPaneModel): number => {
    const turn = agent.session()?.turn
    const diffs = agent.ids().map((id) => {
      const b = agent.block(id)()
      return b?.turn === turn ? diffOf(b) : undefined
    })
    return changedFiles(diffs).length
  }

  /** Título de un agente dentro de su pestaña. */
  const titleOf = (tab: TabState, paneId: string): string => {
    const agent = agents.ensure(paneId)
    return agentTitle({
      tabTitle: tab.title,
      alone: tab.panes.filter((p) => p.kind === 'agent').length === 1,
      sessionTitle: agent.session()?.title,
      firstMessage: firstMessage(agent),
    })
  }

  return {
    /** Ids de los paneles de agente, el más urgente primero y, a igual urgencia, por su posición. */
    ordered(): string[] {
      const refs = store.state.workspaces.flatMap((w) =>
        w.tabs.flatMap((t) =>
          t.panes
            .filter((p) => p.kind === 'agent')
            .map((p) => ({ id: p.id, attention: attention.paneAttention(p.id, p.attention) })),
        ),
      )
      return byUrgency(refs).map((r) => r.id)
    },

    entry(paneId: string): AgentEntry | undefined {
      const found = findPaneTab(store.state, paneId)
      const pane = found?.tab.panes.find((p) => p.id === paneId)
      if (found === undefined || pane?.kind !== 'agent') return undefined
      const agent = agents.ensure(paneId)
      const shown = attention.paneAttention(paneId, pane.attention)
      const pendingId = shown === 'needs-input' ? agent.pendingIds()[0] : undefined
      const pending = pendingId === undefined ? undefined : pendingBlock(agent.block(pendingId)())
      return {
        paneId: pane.id,
        workspace: found.workspace,
        tab: found.tab,
        title: titleOf(found.tab, paneId),
        provider: agent.session()?.provider,
        attention: shown,
        detail: agentDetail({
          attention: shown,
          hasSession: pane.agentSessionId !== undefined,
          pending,
          recent: shown === 'working' || shown === 'error' ? recentBlocks(agent) : [],
          changedFiles: shown === 'done' ? countFiles(agent) : 0,
        }),
        updatedAt: agent.session()?.updatedAt,
        pending,
      }
    },

    /** Nombre de una pestaña: el de su agente si solo tiene uno y el usuario no le puso otro. */
    tabTitle(tab: TabState): string {
      const [only, ...others] = tab.panes.filter((p) => p.kind === 'agent')
      return only === undefined || others.length > 0 ? tab.title : titleOf(tab, only.id)
    },
  }
}

export type RosterModel = ReturnType<typeof createRosterModel>
