import { createHash, randomBytes } from 'node:crypto'
import { chmod, lstat, mkdir, open, readdir, realpath, rename, unlink } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { LIMITS } from '@nexo/contracts'
import {
  type AbortSignalLike,
  isAllowedGithubUrl,
  UpdateError,
  type UpdateInstallRequest,
  type UpdatePort,
} from '@nexo/core'

/** Lo que se usa de `fetch` (inyectable en las pruebas). */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export type GithubUpdatePortOptions = {
  /** `fetch` global por omisión. */
  fetch?: FetchLike
  /** `User-Agent` (GitHub lo exige). Sin datos del usuario. */
  userAgent: string
  /** AppImage que se sustituye (`APPIMAGE`); solo para `mode: 'replace'`. */
  appImagePath?: string
  /** Carpeta donde se deja el instalador verificado (`<estado>/updates`); solo para `mode: 'installer'`. */
  installerDir?: string
  /** Base de la API (pruebas). */
  apiBase?: string
}

const MAX_REDIRECTS = 5
type ReadResult = Awaited<ReturnType<ReadableStreamDefaultReader<Uint8Array>['read']>>
/** Nombre de un instalador NSIS que se deja en `installerDir` (el escritorio solo ejecuta estos). */
export const INSTALLER_NAME = /^nexo-workspace_[0-9A-Za-z.-]{1,96}_windows_x64-setup\.exe$/

/** Señal de `fetch` que sigue a la del servicio. */
function controllerFor(signal: AbortSignalLike | undefined): {
  signal: AbortSignal
  dispose(): void
} {
  const controller = new AbortController()
  if (signal === undefined) return { signal: controller.signal, dispose: () => {} }
  const abort = () => controller.abort()
  if (signal.aborted) controller.abort()
  else signal.addEventListener('abort', abort, { once: true })
  return { signal: controller.signal, dispose: () => signal.removeEventListener('abort', abort) }
}

function checkAborted(signal: AbortSignalLike | undefined): void {
  if (signal?.aborted) throw new UpdateError('ABORTED', 'cancelado')
}

/** Doble comprobación: la regla pura de core y el parser WHATWG (que es el que usa `fetch`). */
function allowed(url: string): boolean {
  if (!isAllowedGithubUrl(url)) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.username === '' && parsed.password === ''
  } catch {
    return false
  }
}

function fromFetchError(error: unknown, signal: AbortSignalLike | undefined): UpdateError {
  if (error instanceof UpdateError) return error
  if (signal?.aborted) return new UpdateError('ABORTED', 'cancelado')
  return new UpdateError('UNAVAILABLE', 'error de red', { cause: error })
}

/**
 * Puerto de actualizaciones sobre la API de GitHub y sus descargas. Solo HTTPS a hosts de GitHub; las redirecciones se
 * siguen a mano (como mucho 5) y cada salto se vuelve a comprobar. La descarga va a un temporal junto al destino, con
 * el SHA-256 calculado al vuelo y un tope de bytes; solo con la suma correcta se renombra (atómico en el mismo disco).
 */
export class GithubUpdatePort implements UpdatePort {
  readonly #o: GithubUpdatePortOptions
  readonly #fetch: FetchLike

  constructor(options: GithubUpdatePortOptions) {
    this.#o = options
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init))
  }

  async latestRelease(request: { repo: string; signal?: AbortSignalLike }): Promise<unknown> {
    const base = this.#o.apiBase ?? 'https://api.github.com'
    const response = await this.#get(
      `${base}/repos/${request.repo}/releases/latest`,
      request.signal,
      {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    )
    // Sin releases publicadas GitHub responde 404.
    if (response.status === 404) {
      await response.body?.cancel().catch(() => {})
      return null
    }
    const text = await this.#readText(response, LIMITS.maxUpdateApiBytes, request.signal)
    try {
      return JSON.parse(text) as unknown
    } catch {
      throw new UpdateError('UNAVAILABLE', 'GitHub respondió algo que no es JSON')
    }
  }

  async fetchText(request: {
    url: string
    maxBytes: number
    signal?: AbortSignalLike
  }): Promise<string> {
    const response = await this.#get(request.url, request.signal)
    return this.#readText(response, request.maxBytes, request.signal)
  }

  async install(request: UpdateInstallRequest): Promise<void> {
    checkAborted(request.signal)
    if (!allowed(request.url)) throw new UpdateError('FORBIDDEN_URL', 'URL no permitida')
    if (!/^[0-9a-f]{64}$/i.test(request.sha256))
      throw new UpdateError('INTEGRITY', 'suma no válida')
    const target = await this.#target(request)
    const tmp = join(
      dirname(target),
      `.${basename(target)}.update-${randomBytes(6).toString('hex')}`,
    )
    let placed = false
    try {
      const response = await this.#get(request.url, request.signal)
      if (response.status === 404) {
        await response.body?.cancel().catch(() => {})
        throw new UpdateError('UNAVAILABLE', 'HTTP 404')
      }
      const declared = Number(response.headers.get('content-length') ?? Number.NaN)
      if (Number.isFinite(declared) && declared > request.maxBytes) {
        await response.body?.cancel().catch(() => {})
        throw new UpdateError('TOO_LARGE', 'el instalador es demasiado grande')
      }
      const hash = createHash('sha256')
      let received = 0
      const file = await open(tmp, 'wx', 0o600)
      try {
        const reader = response.body?.getReader()
        if (reader === undefined) throw new UpdateError('UNAVAILABLE', 'respuesta sin cuerpo')
        for (;;) {
          checkAborted(request.signal)
          let next: ReadResult
          try {
            next = await reader.read()
          } catch (error) {
            throw fromFetchError(error, request.signal)
          }
          if (next.done) break
          const value = next.value
          received += value.byteLength
          if (received > request.maxBytes) {
            await reader.cancel().catch(() => {})
            throw new UpdateError('TOO_LARGE', 'el instalador es demasiado grande')
          }
          hash.update(value)
          await file.write(value)
          request.onProgress?.({
            phase: 'downloading',
            receivedBytes: received,
            ...(request.expectedBytes === undefined ? {} : { totalBytes: request.expectedBytes }),
          })
        }
        await file.sync()
      } finally {
        await file.close()
      }
      if (request.expectedBytes !== undefined && received !== request.expectedBytes) {
        throw new UpdateError('INTEGRITY', 'el tamaño no coincide con el de la release')
      }
      request.onProgress?.({ phase: 'verifying', receivedBytes: received })
      if (hash.digest('hex') !== request.sha256.toLowerCase()) {
        throw new UpdateError('INTEGRITY', 'la suma no coincide')
      }
      checkAborted(request.signal)
      request.onProgress?.({ phase: 'installing', receivedBytes: received })
      await chmod(tmp, request.mode === 'replace' ? 0o755 : 0o700)
      if (request.mode === 'installer') await this.#clearOtherInstallers(dirname(target), tmp)
      await rename(tmp, target)
      placed = true
    } catch (error) {
      throw error instanceof UpdateError
        ? error
        : new UpdateError('INSTALL', 'no se pudo escribir la versión nueva', { cause: error })
    } finally {
      if (!placed) await unlink(tmp).catch(() => {})
    }
  }

  /** Archivo final: el AppImage real (siguiendo enlaces) o el instalador dentro de `installerDir`. */
  async #target(request: UpdateInstallRequest): Promise<string> {
    if (request.mode === 'replace') {
      const path = this.#o.appImagePath
      if (path === undefined || !isAbsolute(path)) {
        throw new UpdateError('INSTALL', 'no se sabe qué AppImage sustituir')
      }
      try {
        const real = await realpath(path)
        if (!(await lstat(real)).isFile()) throw new Error('no es un archivo')
        return real
      } catch (error) {
        throw new UpdateError('INSTALL', 'el AppImage actual no es un archivo', { cause: error })
      }
    }
    const dir = this.#o.installerDir
    if (dir === undefined || !isAbsolute(dir)) {
      throw new UpdateError('INSTALL', 'no hay carpeta para el instalador')
    }
    if (!INSTALLER_NAME.test(request.fileName)) {
      throw new UpdateError('INSTALL', 'nombre de instalador no válido')
    }
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 })
    } catch (error) {
      throw new UpdateError('INSTALL', 'no se pudo crear la carpeta del instalador', {
        cause: error,
      })
    }
    return join(dir, request.fileName)
  }

  /** Solo queda un instalador pendiente: el escritorio ejecuta el único que encuentre. */
  async #clearOtherInstallers(dir: string, keep: string): Promise<void> {
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      const full = join(dir, name)
      if (full !== keep && (INSTALLER_NAME.test(name) || name.includes('.update-'))) {
        await unlink(full).catch(() => {})
      }
    }
  }

  /** GET siguiendo a mano las redirecciones permitidas. Rechaza estados que no sean 2xx (salvo 404). */
  async #get(
    url: string,
    signal: AbortSignalLike | undefined,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    checkAborted(signal)
    const control = controllerFor(signal)
    try {
      let current = url
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        if (!allowed(current)) throw new UpdateError('FORBIDDEN_URL', 'URL no permitida')
        let response: Response
        try {
          response = await this.#fetch(current, {
            method: 'GET',
            redirect: 'manual',
            signal: control.signal,
            headers: { 'User-Agent': this.#o.userAgent, ...headers },
          })
        } catch (error) {
          throw fromFetchError(error, signal)
        }
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location')
          await response.body?.cancel().catch(() => {})
          if (location === null || location.length > 8192) {
            throw new UpdateError('UNAVAILABLE', 'redirección sin destino')
          }
          try {
            current = new URL(location, current).toString()
          } catch {
            throw new UpdateError('FORBIDDEN_URL', 'redirección no válida')
          }
          continue
        }
        if (response.status === 404) return response
        if (response.status < 200 || response.status >= 300) {
          await response.body?.cancel().catch(() => {})
          throw new UpdateError('UNAVAILABLE', `HTTP ${response.status}`)
        }
        return response
      }
      throw new UpdateError('UNAVAILABLE', 'demasiadas redirecciones')
    } finally {
      control.dispose()
    }
  }

  async #readText(response: Response, maxBytes: number, signal?: AbortSignalLike): Promise<string> {
    if (response.status === 404) {
      await response.body?.cancel().catch(() => {})
      throw new UpdateError('UNAVAILABLE', 'HTTP 404')
    }
    const reader = response.body?.getReader()
    if (reader === undefined) return ''
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      checkAborted(signal)
      let next: ReadResult
      try {
        next = await reader.read()
      } catch (error) {
        throw fromFetchError(error, signal)
      }
      if (next.done) break
      total += next.value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new UpdateError('TOO_LARGE', 'la respuesta es demasiado grande')
      }
      chunks.push(next.value)
    }
    return Buffer.concat(chunks).toString('utf8')
  }
}
