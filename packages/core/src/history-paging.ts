import { type HistoryProject, type HistorySession, LIMITS, sanitizeBodyText } from '@nexo/contracts'
import { normalizeProjectPath } from './memory-model.ts'

/**
 * Orden y paginación del historial, puros. El orden es total y plano: de la sesión más reciente a la más antigua
 * (empates por proveedor e id). Así cada proveedor, que ya entrega sus sesiones de la más reciente a la más
 * antigua, se puede ir leyendo por tramos sin conocer todas sus sesiones: una página es exacta mientras no pase del
 * «horizonte» (la sesión más reciente que aún falta cargar de algún proveedor). La paginación por cursor (keyset)
 * no repite ni pierde sesiones mientras los datos no cambien y, si cambian, el cursor sigue siendo válido. La
 * respuesta agrupa por carpeta las sesiones consecutivas de una página; el cliente junta por `cwd`.
 */

export const NO_FOLDER_NAME = '(sin carpeta)'

/** Posición de una sesión en el orden. */
export type HistoryOrderKey = {
  /** Última actividad (ms). */
  u: number
  p: string
  i: string
}

export function projectKeyOf(cwd: string | undefined): string | null {
  return cwd === undefined ? null : normalizeProjectPath(cwd)
}

export function keyOfSession(s: Pick<HistorySession, 'updatedAt' | 'provider' | 'sessionId'>) {
  return { u: s.updatedAt, p: s.provider, i: s.sessionId } satisfies HistoryOrderKey
}

/** Negativo si `a` va antes que `b` en el orden (más reciente primero). */
export function compareKeys(a: HistoryOrderKey, b: HistoryOrderKey): number {
  if (a.u !== b.u) return b.u - a.u
  if (a.p !== b.p) return a.p < b.p ? -1 : 1
  if (a.i !== b.i) return a.i < b.i ? -1 : 1
  return 0
}

export function orderSessions(sessions: readonly HistorySession[]): HistorySession[] {
  return [...sessions].sort((a, b) => compareKeys(keyOfSession(a), keyOfSession(b)))
}

// ---- cursor ----

/** Escapa una cadena a `[A-Za-z0-9_]` (el `-` separa campos y `_` es el escape: `_XX` con XX en hexadecimal). */
function escapeField(value: string): string {
  let out = ''
  for (const ch of encodeURIComponent(value)) {
    if (/[A-Za-z0-9]/.test(ch)) out += ch
    else if (ch === '%') out += '_'
    else out += `_${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`
  }
  return out
}

function unescapeField(value: string): string | undefined {
  if (!/^(?:[A-Za-z0-9]|_[0-9A-F]{2})*$/.test(value)) return undefined
  try {
    return decodeURIComponent(value.replaceAll('_', '%'))
  } catch {
    return undefined
  }
}

export function encodeHistoryCursor(key: HistoryOrderKey): string {
  return ['h2', key.u, escapeField(key.p), escapeField(key.i)].join('-')
}

const UINT = /^\d{1,16}$/

/** `undefined` si el texto no es un cursor emitido por `encodeHistoryCursor` (hostil, truncado, de otra versión). */
export function decodeHistoryCursor(cursor: string): HistoryOrderKey | undefined {
  const parts = cursor.split('-')
  if (parts.length !== 4 || parts[0] !== 'h2') return undefined
  const [, u, p, i] = parts as [string, string, string, string]
  if (!UINT.test(u)) return undefined
  const provider = unescapeField(p)
  const id = unescapeField(i)
  if (provider === undefined || id === undefined || provider === '' || id === '') return undefined
  const key = { u: Number(u), p: provider, i: id }
  return Number.isSafeInteger(key.u) ? key : undefined
}

/** Nombre para mostrar de una carpeta: su último segmento, sin caracteres de control. */
export function projectDisplayName(cwd: string | null): string {
  if (cwd === null) return NO_FOLDER_NAME
  const trimmed = cwd.replace(/[\\/]+$/, '')
  const last = trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1)
  const clean = Array.from(sanitizeBodyText(last || trimmed || cwd), (ch) =>
    isControl(ch.charCodeAt(0)) ? ' ' : ch,
  )
    .join('')
    .trim()
  return (clean === '' ? NO_FOLDER_NAME : clean).slice(0, LIMITS.maxTitleLength)
}

export type HistoryPage = {
  projects: HistoryProject[]
  nextCursor: string | null
  /** Sesiones conocidas (las que se pueden servir ahora). */
  total: number
  /** `false` si, por el horizonte, aún no hay sesiones fiables suficientes para esta página: hay que cargar más. */
  satisfied: boolean
}

/**
 * Una página de `limit` sesiones a partir de `cursor` (exclusivo). Con `horizon`, solo cuentan las sesiones que no van
 * después de él (las demás todavía no son fiables) y la página es `satisfied` si hay `limit + 1` de ellas (la
 * siguiente decide si hay `nextCursor`); si no lo es, la página sale con lo que haya y el servicio carga otro tramo.
 */
export function pageHistory(
  sessions: readonly HistorySession[],
  options: { cursor?: HistoryOrderKey; limit: number; horizon?: HistoryOrderKey },
): HistoryPage {
  const limit = Math.max(1, Math.min(options.limit, LIMITS.maxHistoryPage))
  const { horizon, cursor } = options
  const ordered = orderSessions(sessions).filter(
    (s) => horizon === undefined || compareKeys(keyOfSession(s), horizon) <= 0,
  )
  let start = 0
  if (cursor !== undefined) {
    start = ordered.findIndex((s) => compareKeys(keyOfSession(s), cursor) > 0)
    if (start < 0) start = ordered.length
  }
  const page = ordered.slice(start, start + limit)
  const more = start + limit < ordered.length
  const projects: HistoryProject[] = []
  let currentKey: string | null | undefined
  for (const session of page) {
    const project = projectKeyOf(session.cwd)
    const last = projects[projects.length - 1]
    if (last !== undefined && currentKey === project) {
      last.sessions.push(session)
      continue
    }
    currentKey = project
    projects.push({
      cwd: session.cwd ?? null,
      name: projectDisplayName(project === null ? null : (session.cwd ?? null)),
      sessions: [session],
    })
  }
  const lastItem = page[page.length - 1]
  return {
    projects,
    nextCursor: more && lastItem !== undefined ? encodeHistoryCursor(keyOfSession(lastItem)) : null,
    total: ordered.length,
    satisfied: horizon === undefined || more,
  }
}

function isControl(c: number): boolean {
  return c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029
}
