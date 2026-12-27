import type { Attention } from '@nexo/contracts'

/** Columnas del tablero, de lo más urgente a lo que puede esperar. */
export const COLUMNS = ['needs', 'working', 'done', 'idle'] as const
export type Column = (typeof COLUMNS)[number]

const COLUMN_OF = {
  'needs-input': 'needs',
  error: 'needs',
  working: 'working',
  done: 'done',
  idle: 'idle',
} as const satisfies Record<Attention, Column>

type Card = {
  paneId: string
  attention: Attention
  workspace: { id: string }
  provider: string | undefined
}
export type BoardFilter = { workspaceId?: string | undefined; provider?: string | undefined }

/** Reparte los agentes (ya ordenados) en columnas, sin los que no pasan el filtro. Conserva el orden. */
export function toColumns(
  cards: readonly Card[],
  filter: BoardFilter = {},
): Record<Column, string[]> {
  const out: Record<Column, string[]> = { needs: [], working: [], done: [], idle: [] }
  for (const card of cards) {
    if (filter.workspaceId !== undefined && card.workspace.id !== filter.workspaceId) continue
    if (filter.provider !== undefined && card.provider !== filter.provider) continue
    out[COLUMN_OF[card.attention]].push(card.paneId)
  }
  return out
}
