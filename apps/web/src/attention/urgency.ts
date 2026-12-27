import type { Attention } from '@nexo/contracts'

/**
 * Orden de urgencia de los estados, de más a menos: lo que espera una respuesta, lo que falló, lo terminado sin ver, lo
 * que trabaja y lo que está en reposo. Es la única lista: la usan el salto al siguiente panel, las notificaciones, la
 * lista de agentes y el tablero.
 */
export const URGENCY_ORDER = [
  'needs-input',
  'error',
  'done',
  'working',
  'idle',
] as const satisfies readonly Attention[]

/** Estados que reclaman al usuario (los demás solo informan). */
export const DEMANDING: readonly Attention[] = URGENCY_ORDER.slice(0, 3)

/** Estados en los que el agente no puede seguir sin el usuario. */
export const WAITING: readonly Attention[] = URGENCY_ORDER.slice(0, 2)

/** Ordena por urgencia sin alterar el orden entre iguales (la lista no salta sola mientras nada cambia). */
export function byUrgency<T extends { attention: Attention }>(items: readonly T[]): T[] {
  return URGENCY_ORDER.flatMap((a) => items.filter((i) => i.attention === a))
}
