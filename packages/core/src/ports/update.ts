import type { UpdatePhase } from '@nexo/contracts'
import type { AbortSignalLike } from './memory.ts'

export type UpdateErrorCode =
  /** Sin red, GitHub no responde, límite de la API o respuesta que no es lo esperado. */
  | 'UNAVAILABLE'
  /** La respuesta o la descarga pasa del tope. */
  | 'TOO_LARGE'
  /** La suma SHA-256 falta o no coincide: no se instala nada. */
  | 'INTEGRITY'
  /** Una URL (o una redirección) fuera de los hosts permitidos o sin HTTPS. */
  | 'FORBIDDEN_URL'
  /** No se pudo colocar el archivo (permisos, disco, destino que no es un archivo). */
  | 'INSTALL'
  /** La señal de cancelación se activó (plazo vencido o cierre del daemon). */
  | 'ABORTED'

/** Error tipado del puerto: los rechazos de `UpdatePort` son de esta clase. */
export class UpdateError extends Error {
  readonly code: UpdateErrorCode

  constructor(code: UpdateErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'UpdateError'
    this.code = code
  }
}

/** Avance de una instalación: fase y bytes descargados. */
export type UpdateInstallProgress = {
  phase: Extract<UpdatePhase, 'downloading' | 'verifying' | 'installing'>
  receivedBytes: number
  totalBytes?: number
}

export type UpdateInstallRequest = {
  /** URL de descarga ya comprobada por el servicio (el adaptador vuelve a comprobarla, y cada redirección). */
  url: string
  /** Nombre del recurso en la release (`nexo-workspace_<v>_linux_x64.AppImage`...). */
  fileName: string
  /** SHA-256 esperado (hex en minúsculas) según `SHA256SUMS`. */
  sha256: string
  /** Tamaño que declara la release, si lo declara; una descarga que no lo cumpla se rechaza. */
  expectedBytes?: number
  maxBytes: number
  /** `replace`: sustituye el archivo de la instalación (AppImage); `installer`: deja el instalador listo. */
  mode: 'replace' | 'installer'
  onProgress?: (progress: UpdateInstallProgress) => void
  signal?: AbortSignalLike
}

/**
 * Acceso a las releases y a la instalación (actualizaciones automáticas). Contrato (lo comprueba la suite de
 * conformidad de testkit):
 * - `latestRelease` devuelve el JSON tal cual (el servicio lo valida: es entrada ajena) o `null` si el repositorio no
 *   tiene releases publicadas. Rechaza solo con `UpdateError`; con la señal abortada, `ABORTED`.
 * - `fetchText` devuelve el texto de un recurso pequeño; si pasa de `maxBytes`, `TOO_LARGE`.
 * - `install` descarga a un temporal, calcula el SHA-256 al vuelo y, **solo si coincide**, coloca el archivo. Con una
 *   suma distinta rechaza con `INTEGRITY` y no deja nada a medias; más de `maxBytes` (o distinto de `expectedBytes`),
 *   `TOO_LARGE`/`INTEGRITY`. `onProgress` avanza sin retroceder.
 * - Solo HTTPS a los hosts de GitHub (también en las redirecciones); lo demás, `FORBIDDEN_URL`.
 */
export interface UpdatePort {
  latestRelease(request: { repo: string; signal?: AbortSignalLike }): Promise<unknown>
  fetchText(request: { url: string; maxBytes: number; signal?: AbortSignalLike }): Promise<string>
  install(request: UpdateInstallRequest): Promise<void>
}
