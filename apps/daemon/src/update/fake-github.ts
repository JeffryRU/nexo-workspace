import type { FetchLike } from './github-update-port.ts'

/** Respuesta programada del GitHub falso. */
export type FakeRoute =
  | { kind: 'bytes'; body: Uint8Array; status?: number; headers?: Record<string, string> }
  | { kind: 'redirect'; location: string; status?: number }
  | { kind: 'status'; status: number }
  | { kind: 'error'; error: Error }
  /** Cuerpo que no termina nunca (hasta que se aborta). */
  | { kind: 'endless'; chunk: Uint8Array }

/**
 * `fetch` falso para el adaptador de actualizaciones (solo pruebas): responde por URL exacta, registra cada petición
 * y respeta la señal de aborto. Trocea los cuerpos para ejercitar la lectura por partes.
 */
export class FakeGithub {
  readonly routes = new Map<string, FakeRoute>()
  readonly requests: { url: string; init: RequestInit }[] = []
  chunkBytes = 64 * 1024

  readonly fetch: FetchLike = async (url, init) => {
    this.requests.push({ url, init })
    const signal = init.signal ?? undefined
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
    const route = this.routes.get(url)
    if (route === undefined) return new Response(null, { status: 404 })
    if (route.kind === 'error') throw route.error
    if (route.kind === 'status') return new Response(null, { status: route.status })
    if (route.kind === 'redirect') {
      return new Response(null, {
        status: route.status ?? 302,
        headers: { location: route.location },
      })
    }
    const chunkBytes = this.chunkBytes
    if (route.kind === 'endless') {
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (signal?.aborted) controller.error(new DOMException('aborted', 'AbortError'))
          else controller.enqueue(route.chunk)
        },
      })
      return new Response(stream, { status: 200 })
    }
    const body = route.body
    let offset = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (signal?.aborted) {
          controller.error(new DOMException('aborted', 'AbortError'))
          return
        }
        if (offset >= body.length) {
          controller.close()
          return
        }
        controller.enqueue(body.slice(offset, offset + chunkBytes))
        offset += chunkBytes
      },
    })
    return new Response(stream, {
      status: route.status ?? 200,
      headers: { 'content-length': String(body.length), ...route.headers },
    })
  }

  serve(url: string, body: Uint8Array, headers?: Record<string, string>): void {
    this.routes.set(url, { kind: 'bytes', body, ...(headers === undefined ? {} : { headers }) })
  }
}
