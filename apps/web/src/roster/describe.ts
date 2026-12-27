import type { ActionKind, AgentSession, Attention, Block } from '@nexo/contracts'
import { diffStats, parseDiff } from '../agent/diff.ts'
import { es, format, plural } from '../i18n/es.ts'

/** Textos y datos que resumen a un agente en una línea. Funciones puras: reciben bloques, no conocen la interfaz. */

/** Cuántos bloques del final se miran para saber qué está haciendo un agente. */
export const RECENT_BLOCKS = 12
const MAX_TITLE = 80

const oneLine = (text: string, max = MAX_TITLE): string => {
  const clean = text
    .slice(0, max * 4)
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
    .trim()
  const chars = [...clean]
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : clean
}

/** Título que el daemon pone a una pestaña sin nombre («Pestaña 3»): no dice nada del agente. */
export const isDefaultTabTitle = (title: string): boolean =>
  title === '' || new RegExp(`^${es.tabs.defaultName} \\d+$`).test(title)

/**
 * Nombre de un agente: el que el usuario puso a su pestaña (si el agente está solo en ella), el título de la sesión, su
 * primer mensaje o «Nuevo agente».
 */
export function agentTitle(input: {
  tabTitle: string
  alone: boolean
  sessionTitle: string | undefined
  firstMessage: string | undefined
}): string {
  if (input.alone && !isDefaultTabTitle(input.tabTitle)) return oneLine(input.tabTitle)
  return (
    oneLine(input.sessionTitle ?? '') || oneLine(input.firstMessage ?? '') || es.agent.emptyTitle
  )
}

export type PendingBlock = Extract<Block, { type: 'permission' | 'question' }>

/** Lo que se le puede responder ahora mismo a un agente (lo primero que espera), si es un permiso o una pregunta. */
export function pendingBlock(block: Block | undefined): PendingBlock | undefined {
  if (block?.type !== 'permission' && block?.type !== 'question') return undefined
  return block.state === 'pending' ? block : undefined
}

const fileName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

function actionText(kind: ActionKind, title: string, path: string | undefined): string {
  return format(es.roster.doing[kind], {
    what: oneLine(path === undefined ? title : fileName(path), 60),
  })
}

/** Qué pasa con un agente, en pocas palabras. `recent` son sus últimos bloques, del más nuevo al más antiguo. */
export function agentDetail(input: {
  attention: Attention
  hasSession: boolean
  pending: PendingBlock | undefined
  recent: readonly Block[]
  changedFiles: number
}): string {
  switch (input.attention) {
    case 'needs-input':
      return input.pending === undefined
        ? es.attention['needs-input']
        : es.roster[input.pending.type]
    case 'error': {
      const error = input.recent.find((b) => b.type === 'error')
      return error === undefined ? es.attention.error : oneLine(error.message)
    }
    case 'working': {
      const action = input.recent.find(
        (b) => b.type === 'action' && (b.status === 'running' || b.status === 'pending'),
      )
      return action?.type === 'action'
        ? actionText(action.kind, action.title, action.path)
        : es.attention.working
    }
    case 'done':
      return input.changedFiles === 0
        ? es.attention.done
        : plural(es.roster.files, input.changedFiles)
    case 'idle':
      return input.hasSession ? es.attention.idle : es.roster.noTask
  }
}

export type FileChange = { path: string; added: number; removed: number }
type Diff = { path: string; patch: string }

/** El cambio que hizo un bloque, si es una edición que terminó bien. */
export function diffOf(block: Block | undefined): Diff | undefined {
  return block?.type === 'action' && block.status === 'ok' ? block.diff : undefined
}

/** Archivos cambiados, en el orden en que se tocaron por primera vez, con las líneas de todas sus ediciones. */
export function changedFiles(diffs: readonly (Diff | undefined)[]): FileChange[] {
  const files = new Map<string, FileChange>()
  for (const diff of diffs) {
    if (diff === undefined) continue
    const stats = diffStats(parseDiff(diff.patch).lines)
    const before = files.get(diff.path)
    files.set(diff.path, {
      path: diff.path,
      added: (before?.added ?? 0) + stats.added,
      removed: (before?.removed ?? 0) + stats.removed,
    })
  }
  return [...files.values()]
}

/** «ahora», «2 min», «3 h», «4 d». Un reloj adelantado o una fecha absurda dan «ahora». */
export function formatAgo(from: number, now: number): string {
  const minutes = Math.floor((now - from) / 60_000)
  if (!Number.isFinite(minutes) || minutes < 1) return es.roster.now
  if (minutes < 60) return format(es.roster.minutes, { n: minutes })
  const hours = Math.floor(minutes / 60)
  return hours < 24
    ? format(es.roster.hours, { n: hours })
    : format(es.roster.days, { n: Math.floor(hours / 24) })
}

/** Tiempo entre la creación de la sesión y su último cambio. */
export const sessionAge = (s: Pick<AgentSession, 'createdAt' | 'updatedAt'>): string =>
  formatAgo(s.createdAt, Math.max(s.createdAt + 60_000, s.updatedAt))
