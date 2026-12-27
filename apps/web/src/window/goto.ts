import type { Attention } from '@nexo/contracts'

/** Búsqueda de «Ir a»: funciones puras que dicen qué se ofrece; ejecutarlo es cosa del diálogo. */

export type GoToAgent = {
  paneId: string
  title: string
  attention: Attention
  workspace: string
  provider: string
}
export type GoToSpace = { id: string; name: string; agents: number }

export type GoToItem =
  | { type: 'agent'; agent: GoToAgent }
  | { type: 'space'; space: GoToSpace }
  | { type: 'new-agent' | 'terminal'; space: GoToSpace }
  | { type: 'board' }
  | { type: 'history'; query: string }

export type GoToGroup = { id: 'agents' | 'spaces' | 'actions'; items: GoToItem[] }

export const MAX_AGENTS = 8
export const MAX_SPACES = 5
/** Espacios para los que se ofrecen acciones: con más, la lista de acciones taparía lo demás. */
const MAX_ACTION_SPACES = 2

/** Texto para comparar: sin mayúsculas ni tildes («Migración» se encuentra con «migracion»). */
export const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()

/** ¿Están todas las palabras buscadas en alguno de los campos? */
export function matches(query: string, fields: readonly string[]): boolean {
  const haystack = fields.map(fold).join('\n')
  return fold(query)
    .split(/\s+/)
    .every((word) => haystack.includes(word))
}

/** Grupos con resultados para `query`. Sin texto: los agentes más urgentes, los espacios y las acciones del actual. */
export function searchGoTo(input: {
  query: string
  agents: readonly GoToAgent[]
  spaces: readonly GoToSpace[]
  currentSpaceId: string | undefined
  boardWords: string
}): GoToGroup[] {
  const query = input.query.trim()
  const agents = input.agents.filter((a) => matches(query, [a.title, a.workspace, a.provider]))
  const spaces = input.spaces.filter((s) => matches(query, [s.name]))
  const targets =
    query === ''
      ? input.spaces.filter((s) => s.id === input.currentSpaceId)
      : spaces.slice(0, MAX_ACTION_SPACES)
  const actions: GoToItem[] = targets.flatMap((space) => [
    { type: 'new-agent', space },
    { type: 'terminal', space },
  ])
  if (matches(query, [input.boardWords])) actions.push({ type: 'board' })
  if (query !== '') actions.push({ type: 'history', query })
  const groups: GoToGroup[] = [
    { id: 'agents', items: agents.slice(0, MAX_AGENTS).map((agent) => ({ type: 'agent', agent })) },
    { id: 'spaces', items: spaces.slice(0, MAX_SPACES).map((space) => ({ type: 'space', space })) },
    { id: 'actions', items: actions },
  ]
  return groups.filter((g) => g.items.length > 0)
}
