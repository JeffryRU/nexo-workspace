import {
  type AbortSignalLike,
  isAllowedGithubUrl,
  UpdateError,
  type UpdateInstallRequest,
  type UpdatePort,
} from '@nexo/core'
import { decodeUtf8, encodeUtf8 } from './bytes.ts'
import { sha256Hex } from './sha256.ts'
import { sleep } from './timers.ts'

function aborted(signal: AbortSignalLike | undefined): void {
  if (signal?.aborted) throw new UpdateError('ABORTED', 'cancelado')
}

/** Espera hasta que la señal se active (para simular un GitHub que no responde). */
function hangUntilAborted(signal: AbortSignalLike | undefined): Promise<never> {
  return new Promise((_, reject) => {
    signal?.addEventListener('abort', () => reject(new UpdateError('ABORTED', 'cancelado')), {
      once: true,
    })
  })
}

/**
 * Falso en memoria de `UpdatePort`. `publish` fija lo que responde `latestRelease` (puede ser basura, para las
 * pruebas adversariales); `serve` y `serveText` publican recursos por URL. `install` verifica el SHA-256 de verdad y
 * guarda lo instalado en `installed`. Puede «colgarse» (`hang`) o fallar (`failWith`). Cumple la suite de conformidad.
 */
export class FakeUpdatePort implements UpdatePort {
  readonly calls = { latestRelease: 0, fetchText: 0, install: 0 }
  release: unknown = null
  hang = false
  failWith: Error | undefined
  /** Bytes por trozo al simular la descarga (para ver el progreso). */
  chunkBytes = 64 * 1024
  readonly installed: {
    fileName: string
    mode: UpdateInstallRequest['mode']
    bytes: Uint8Array
  }[] = []
  readonly #files = new Map<string, Uint8Array>()

  publish(release: unknown): void {
    this.release = release
  }

  serve(url: string, bytes: Uint8Array): void {
    this.#files.set(url, bytes)
  }

  serveText(url: string, text: string): void {
    this.#files.set(url, encodeUtf8(text))
  }

  async latestRelease(request: { repo: string; signal?: AbortSignalLike }): Promise<unknown> {
    this.calls.latestRelease++
    aborted(request.signal)
    if (this.failWith !== undefined) throw this.failWith
    if (this.hang) return hangUntilAborted(request.signal)
    return this.release
  }

  async fetchText(request: {
    url: string
    maxBytes: number
    signal?: AbortSignalLike
  }): Promise<string> {
    this.calls.fetchText++
    aborted(request.signal)
    if (!isAllowedGithubUrl(request.url)) throw new UpdateError('FORBIDDEN_URL', 'URL no permitida')
    if (this.failWith !== undefined) throw this.failWith
    if (this.hang) return hangUntilAborted(request.signal)
    const bytes = this.#files.get(request.url)
    if (bytes === undefined) throw new UpdateError('UNAVAILABLE', 'no encontrado')
    if (bytes.length > request.maxBytes) throw new UpdateError('TOO_LARGE', 'demasiado grande')
    return decodeUtf8(bytes)
  }

  async install(request: UpdateInstallRequest): Promise<void> {
    this.calls.install++
    aborted(request.signal)
    if (!isAllowedGithubUrl(request.url)) throw new UpdateError('FORBIDDEN_URL', 'URL no permitida')
    if (this.failWith !== undefined) throw this.failWith
    if (this.hang) return hangUntilAborted(request.signal)
    const bytes = this.#files.get(request.url)
    if (bytes === undefined) throw new UpdateError('UNAVAILABLE', 'no encontrado')
    if (bytes.length > request.maxBytes) throw new UpdateError('TOO_LARGE', 'demasiado grande')
    const total = request.expectedBytes
    let received = 0
    while (received < bytes.length) {
      aborted(request.signal)
      received = Math.min(bytes.length, received + Math.max(1, this.chunkBytes))
      request.onProgress?.({
        phase: 'downloading',
        receivedBytes: received,
        ...(total === undefined ? {} : { totalBytes: total }),
      })
      await sleep(0)
    }
    if (total !== undefined && total !== bytes.length) {
      throw new UpdateError('INTEGRITY', 'el tamaño no coincide con el de la release')
    }
    request.onProgress?.({ phase: 'verifying', receivedBytes: received })
    if (sha256Hex(bytes) !== request.sha256.toLowerCase()) {
      throw new UpdateError('INTEGRITY', 'la suma no coincide')
    }
    aborted(request.signal)
    request.onProgress?.({ phase: 'installing', receivedBytes: received })
    this.installed.push({ fileName: request.fileName, mode: request.mode, bytes })
  }
}
