import type { UpdateProgress, UpdateStatus } from '@nexo/contracts'
import type { TauriInvoke } from '../attention/notifier.ts'

/** Comando de la app de escritorio que termina la actualización (relanza o abre el instalador). */
export const RELAUNCH_COMMAND = 'relaunch_after_update'

/** Hay algo que enseñar en la barra de estado: una versión nueva o una ya descargada a la espera de reiniciar. */
export function hasUpdate(status: UpdateStatus | null | undefined): boolean {
  // El cliente ya valida con zod; aquí solo se evita romper la barra con una respuesta inesperada.
  if (typeof status !== 'object' || status === null) return false
  return status.enabled === true && (status.available === true || status.ready !== undefined)
}

/** Porcentaje entero 0..100 del progreso, o `undefined` si no se conoce el total. */
export function progressPercent(progress: UpdateProgress | undefined): number | undefined {
  const total = progress?.totalBytes
  if (progress === undefined || total === undefined || !(total > 0)) return undefined
  const pct = Math.floor((progress.receivedBytes / total) * 100)
  return Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : undefined
}

/** Megabytes con un decimal (`12,3 MB`). */
export function formatMegabytes(bytes: number): string {
  const mb = Number.isFinite(bytes) && bytes > 0 ? bytes / 1_048_576 : 0
  return `${mb.toLocaleString('es', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`
}

/** Fecha corta en español, o `undefined` si no es una fecha válida. */
export function formatDate(iso: string | undefined): string | undefined {
  if (iso === undefined) return undefined
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toLocaleDateString('es', { year: 'numeric', month: 'long', day: 'numeric' })
}

type TauriGlobal = { core?: { invoke?: unknown }; invoke?: unknown }

/** El `invoke` de Tauri si la página corre dentro de la app de escritorio; fuera de ella, `undefined`. */
export function detectInvoke(win: { __TAURI__?: unknown }): TauriInvoke | undefined {
  const tauri = win.__TAURI__ as TauriGlobal | undefined | null
  if (tauri === undefined || tauri === null || typeof tauri !== 'object') return undefined
  const invoke = tauri.core?.invoke ?? tauri.invoke
  return typeof invoke === 'function' ? (invoke as TauriInvoke) : undefined
}

/** Mensaje legible de un error cualquiera (del daemon o de Tauri, que rechaza con una cadena). */
export function errorMessage(error: unknown): string {
  if (typeof error === 'string' && error.length > 0) return error.slice(0, 512)
  if (error instanceof Error && error.message.length > 0) return error.message.slice(0, 512)
  return 'error desconocido'
}
