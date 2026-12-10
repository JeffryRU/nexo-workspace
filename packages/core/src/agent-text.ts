import { sanitizeBodyText, truncateUtf8 } from '@nexo/contracts'
import { DomainError } from './errors.ts'
import { AgentProviderError, type AgentProviderPort } from './ports/agent.ts'

function isControl(code: number): boolean {
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029
}

/** Un mensaje de una sola línea para `reason` (sin control ni sustitutos sueltos). */
export function oneLine(text: string, max = 200): string {
  let clean = ''
  for (const ch of sanitizeBodyText(text)) clean += isControl(ch.charCodeAt(0)) ? ' ' : ch
  const cut = truncateUtf8(clean.trim(), max)
  return cut.length === 0 ? 'error' : cut
}

/** Mensaje de un bloque `error` (saneado y acotado a 8 KiB). */
export function bodyMessage(text: string): string {
  const cut = truncateUtf8(sanitizeBodyText(text), 8 * 1024)
  return cut.length === 0 ? 'error' : cut
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'error desconocido'
}

export function mapProviderError(error: unknown): DomainError {
  if (error instanceof DomainError) return error
  if (error instanceof AgentProviderError) {
    switch (error.code) {
      case 'UNAVAILABLE':
        return new DomainError('PROVIDER_UNAVAILABLE', oneLine(error.message))
      case 'INVALID_OPTIONS':
        return new DomainError('INVALID_PARAMS', oneLine(error.message))
      case 'BUSY':
      case 'CLOSED':
      case 'UNKNOWN_REQUEST':
        return new DomainError('CONFLICT', oneLine(error.message))
      default:
        return new DomainError('INTERNAL', oneLine(error.message))
    }
  }
  return new DomainError('INTERNAL', 'falló el proveedor de agente')
}

/** Motivo de un proveedor no disponible, en una línea; un proveedor que falla al darlo no rompe la lista. */
export function safeReason(port: AgentProviderPort): string | undefined {
  try {
    const raw = port.unavailableReason?.()
    return raw === undefined ? undefined : oneLine(raw, 512)
  } catch {
    return undefined
  }
}
