import type {
  AgentSession,
  AgentSessionId,
  Block,
  BlockDraft,
  BlockId,
  PaneId,
  ProviderEvent,
  ProviderSessionToken,
} from '@nexo/contracts'
import type { OutputBatcher } from './output-batcher.ts'
import type { AgentProviderSession } from './ports/agent.ts'
import type { Unsubscribe } from './ports/pty.ts'

export type AgentStats = {
  /** Eventos del proveedor descartados por inválidos (esquema, orden o `ref` desconocida). */
  invalidEvents: number
  /** Bloques que no cupieron en el documento (tope blando). */
  droppedBlocks: number
  /** Deltas descartados (bloque ya recortado, o campo que no corresponde). */
  droppedDeltas: number
  /** Bloques recortados por el presupuesto de contenido de la sesión. */
  compactedBlocks: number
  /** Bytes de contenido de la sesión según la cuenta del presupuesto (ver `contentBytes`). */
  contentBytes: number
}

/** Permiso o pregunta pendiente: el bloque que lo muestra. */
export type PendingRequest = { blockId: BlockId; kind: 'permission' | 'question' }

/** Estado de una sesión de agente en el daemon (privado de `AgentService` y sus módulos). */
export type Entry = {
  id: AgentSessionId
  provider: AgentProviderSession
  providerId: string
  paneId: PaneId
  providerSessionId?: string
  resumedFrom?: ProviderSessionToken
  title?: string
  model?: string
  effort?: string
  permissionMode: AgentSession['permissionMode']
  cwd: string
  status: AgentSession['status']
  reason?: string
  turn: number
  createdAt: number
  updatedAt: number
  blocks: Block[]
  byId: Map<BlockId, number>
  /** Bytes de contenido de cada bloque (misma posición que `blocks`) y su suma, mantenidos sin recontar. */
  sizes: number[]
  contentBytes: number
  /** Cursor de la compactación (ver `AgentBudget`): solo crece. */
  compactedBelow: number
  /** Tokens que la compactación quitó de bloques posteriores a `renewBase` (siguen en el contexto del proveedor). */
  compactedTokens: number
  compacting: boolean
  /** Se compactaron bloques y la sesión aún no lo anunció (`agent.session` con `compactedBelow`). */
  announce: boolean
  /** `ref` del proveedor de los bloques abiertos. */
  refs: Map<string, BlockId>
  droppedRefs: Set<string>
  requests: Map<string, PendingRequest>
  cancelledRequests: Set<string>
  responding: Set<BlockId>
  active: boolean
  dead: boolean
  closing: boolean
  turnUsage?: Extract<ProviderEvent, { type: 'usage' }>['usage']
  batcher: OutputBatcher
  target?: { blockId: BlockId; field: 'text' | 'output' }
  /**
   * Tamaños del bloque que recibe los deltas, acumulados delta a delta para no recontar su texto ni serializarlo
   * entero cada vez: `field` son los bytes exactos del campo y `json` una cota superior del bloque serializado.
   */
  deltaSizes?: { blockId: BlockId; field: number; json: number } | undefined
  watchdog?: Unsubscribe
  offEvents?: Unsubscribe
  stats: Omit<AgentStats, 'contentBytes'>
  invalidStreak: number
  /** Bloques con `index` hasta este valor ya no cuentan para el contexto (se renovó la sesión ahí). */
  renewBase: number
  /** Tokens de la siembra con la que se abrió la sesión actual del proveedor. */
  seedTokens: number
  renewing: boolean
  /** Se inyectó memoria al abrir la sesión (o al renovarla). */
  seeded: boolean
  renewals: number
  /** La renovación falló o no había nada que sembrar: no se reintenta. */
  renewOff: boolean
}

/** Lo que los módulos de la sesión (solicitudes, renovación) usan de `AgentService`. */
export type SessionOps = {
  /** Añade un bloque al final (ver `AgentService`); `undefined` si no cupo. */
  add(e: Entry, draft: BlockDraft, soft?: boolean): Block | undefined
  /** Sustituye un bloque (misma identidad) y emite el reemplazo. */
  replace(e: Entry, block: Block): Block
  blockOf(e: Entry, blockId: BlockId): Block | undefined
  /** Estado de atención mientras la sesión vive (`needs-input`/`working`). */
  refreshStatus(e: Entry): void
  /** Descarta un evento inválido del proveedor y lo cuenta. */
  reject(e: Entry, reason: string): false
  /** Publica `agent.session` con la vista actual. */
  publishSession(e: Entry): void
}

/** Añade `value` al conjunto mientras no pase de `max` (lápidas y `ref` descartadas acotadas). */
export function remember(set: Set<string>, value: string, max: number): void {
  if (set.size < max) set.add(value)
}

/** Identidad de un bloque: lo que un reemplazo del proveedor no puede cambiar. */
export function identity(block: Block) {
  return {
    id: block.id,
    index: block.index,
    turn: block.turn,
    seq: block.seq,
    createdAt: block.createdAt,
  }
}
