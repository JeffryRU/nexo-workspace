import type { MethodParams, MethodResult } from '@nexo/contracts'
import { DomainError } from './errors.ts'
import { FileSystemError, type FileSystemPort } from './ports/file-system.ts'

const MESSAGES = {
  INVALID_PATH: 'ruta no válida',
  INVALID_RANGE: 'rango no válido',
  FORBIDDEN: 'ruta no permitida: fuera de las carpetas de los espacios de trabajo o protegida',
  NOT_FOUND: 'no existe',
  NOT_A_FILE: 'no es un archivo legible de ese modo',
  TOO_LARGE: 'el archivo supera el tope de su tipo',
  CONFLICT: 'el archivo cambió mientras se leía',
} as const

/** Tope de la ruta citada en un mensaje de error: una ruta enorme no debe llenar el aviso. */
const MAX_PATH_IN_MESSAGE = 512

/** Controles C0/C1, separadores de línea y marcas de dirección (podrían reordenar a la vista el resto del aviso). */
function isControlOrBidi(c: number): boolean {
  return (
    c < 0x20 ||
    (c >= 0x7f && c <= 0x9f) ||
    c === 0x2028 ||
    c === 0x2029 ||
    c === 0x061c ||
    c === 0x200e ||
    c === 0x200f ||
    (c >= 0x202a && c <= 0x202e) ||
    (c >= 0x2066 && c <= 0x2069)
  )
}

/**
 * La ruta tal como la pidió el cliente, para citarla en el error: nunca la que resolvió el puerto (`realpath`, el
 * ancestro que sí existe...), que es interna del sandbox. Sin controles ni marcas de dirección (se ven como `?`) y
 * acotada.
 */
export function requestedPath(path: string): string {
  let clean = ''
  for (const ch of path) {
    if (clean.length >= MAX_PATH_IN_MESSAGE) return `${clean}…`
    const c = ch.codePointAt(0) ?? 0
    clean += isControlOrBidi(c) ? '?' : ch
  }
  return clean
}

/** Casos de uso `fs.stat` y `fs.read`: traduce los errores del puerto a los códigos del protocolo. */
export class FileService {
  readonly #fs: FileSystemPort

  constructor(fs: FileSystemPort) {
    this.#fs = fs
  }

  readonly handlers = {
    'fs.stat': (p: MethodParams<'fs.stat'>) => this.#guard(p.path, () => this.#fs.stat(p.path)),
    'fs.read': (p: MethodParams<'fs.read'>) => this.#guard(p.path, () => this.#fs.read(p)),
  } satisfies {
    'fs.stat': (p: MethodParams<'fs.stat'>) => Promise<MethodResult<'fs.stat'>>
    'fs.read': (p: MethodParams<'fs.read'>) => Promise<MethodResult<'fs.read'>>
  }

  /** `path` es la ruta que pidió el cliente: un `NOT_FOUND` la cita («no existe: /ruta/pedida»). */
  async #guard<T>(path: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      if (!(error instanceof FileSystemError)) throw error
      switch (error.code) {
        case 'INVALID_PATH':
          throw new DomainError('INVALID_PARAMS', MESSAGES.INVALID_PATH, { reason: error.code })
        case 'INVALID_RANGE':
          throw new DomainError('INVALID_PARAMS', MESSAGES.INVALID_RANGE, { reason: error.code })
        case 'NOT_A_FILE':
          throw new DomainError('INVALID_PARAMS', MESSAGES.NOT_A_FILE, { reason: error.code })
        case 'FORBIDDEN':
          throw new DomainError('FORBIDDEN', MESSAGES.FORBIDDEN, { reason: error.code })
        case 'NOT_FOUND':
          throw new DomainError('NOT_FOUND', `${MESSAGES.NOT_FOUND}: ${requestedPath(path)}`, {
            reason: error.code,
          })
        case 'TOO_LARGE':
          throw new DomainError('PAYLOAD_TOO_LARGE', MESSAGES.TOO_LARGE, { reason: error.code })
        case 'CONFLICT':
          throw new DomainError('CONFLICT', MESSAGES.CONFLICT, { reason: error.code })
        default:
          // `IO` y lo desconocido: nada del mensaje original llega al cliente (puede traer rutas).
          throw error
      }
    }
  }
}

export type FileHandlers = FileService['handlers']
