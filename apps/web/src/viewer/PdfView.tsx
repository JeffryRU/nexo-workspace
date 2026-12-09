import { createEffect, createSignal, For, on, onCleanup, Show } from 'solid-js'
import { es, format } from '../i18n/es.ts'
import { destroyQuietly, loadPdfDocument, type PdfDocument, type PdfLoader } from './pdf.ts'

/** Páginas que se dibujan como máximo (un PDF de miles de páginas no debe agotar la memoria). */
export const MAX_PDF_PAGES = 100
/** Lado máximo (píxeles) del canvas de una página; más grande se reduce. */
const MAX_CANVAS_SIDE = 8192
const MAX_SCALE = 2
/** Espera tras un cambio de ancho antes de volver a dibujar (al arrastrar el borde de la ventana llegan muchos). */
const RESIZE_DEBOUNCE_MS = 150
/** Cambios de ancho menores no merecen redibujar todas las páginas. */
const RESIZE_THRESHOLD_PX = 8

type PageState = { n: number; canvas: HTMLCanvasElement | undefined }

/**
 * Dibuja un PDF en canvas, página a página, al ancho del panel. No hay texto seleccionable, enlaces ni scripts a
 * propósito. Si el panel está oculto al cargar (pestaña en segundo plano: ancho 0) espera a verse, y vuelve a
 * ajustar las páginas cuando cambia el ancho (ventana, división de paneles).
 */
export function PdfView(props: { bytes: Uint8Array; loader?: PdfLoader }) {
  const [pages, setPages] = createSignal<PageState[]>([])
  const [total, setTotal] = createSignal(0)
  const [error, setError] = createSignal<string | undefined>()
  const [loading, setLoading] = createSignal(true)
  let host: HTMLDivElement | undefined

  createEffect(
    on(
      () => props.bytes,
      (bytes) => {
        let cancelled = false
        let doc: PdfDocument | undefined
        let count = 0
        let generation = 0
        let drawnWidth = -1
        let timer: ReturnType<typeof setTimeout> | undefined
        const running: { cancel(): void }[] = []
        const cancelRunning = () => {
          for (const t of running.splice(0)) {
            try {
              t.cancel()
            } catch {
              // ya terminó
            }
          }
        }
        // Un dibujo queda obsoleto si se desmonta o si empezó otro (el panel cambió de ancho a medias).
        const draw = async (hostWidth: number) => {
          const current = doc
          if (current === undefined) return
          const g = ++generation
          const stale = () => cancelled || g !== generation
          drawnWidth = hostWidth
          cancelRunning()
          const width = Math.max(hostWidth, 320) - 24
          try {
            for (let n = 1; n <= count; n++) {
              const page = await current.getPage(n)
              if (stale()) return
              const base = page.getViewport({ scale: 1 })
              const fit = Math.min(MAX_SCALE, width / Math.max(base.width, 1))
              const dpr = Math.min(globalThis.devicePixelRatio || 1, 2)
              const limit = MAX_CANVAS_SIDE / Math.max(base.width, base.height, 1)
              const scale = Math.max(0.1, Math.min(fit * dpr, limit))
              const viewport = page.getViewport({ scale })
              const canvas = host?.querySelector<HTMLCanvasElement>(`canvas[data-page="${n}"]`)
              const ctx = canvas?.getContext('2d')
              if (canvas == null || ctx == null) throw new Error(es.viewer.pdfNoCanvas)
              canvas.width = Math.max(1, Math.floor(viewport.width))
              canvas.height = Math.max(1, Math.floor(viewport.height))
              canvas.style.width = `${Math.floor(viewport.width / dpr)}px`
              canvas.style.height = `${Math.floor(viewport.height / dpr)}px`
              const task = page.render({ canvasContext: ctx, viewport })
              running.push(task)
              try {
                await task.promise
              } catch (e) {
                // Cancelado porque empezó otro dibujo: no es un error.
                if (stale()) return
                throw e
              }
              if (stale()) return
              page.cleanup?.()
              canvas.dataset.rendered = 'true'
            }
          } catch (e) {
            if (!stale()) setError(e instanceof Error ? e.message : String(e))
          } finally {
            if (!stale()) setLoading(false)
          }
        }
        const observer =
          typeof ResizeObserver === 'undefined'
            ? undefined
            : new ResizeObserver(() => {
                clearTimeout(timer)
                timer = setTimeout(
                  () => {
                    const w = host?.clientWidth ?? 0
                    if (w > 0 && Math.abs(w - drawnWidth) > RESIZE_THRESHOLD_PX) void draw(w)
                  },
                  drawnWidth < 0 ? 0 : RESIZE_DEBOUNCE_MS,
                )
              })
        setPages([])
        setError(undefined)
        setLoading(true)
        const load = props.loader ?? loadPdfDocument
        void (async () => {
          try {
            doc = await load(bytes)
            if (cancelled) return destroyQuietly(doc)
            count = Math.min(doc.numPages, MAX_PDF_PAGES)
            setTotal(doc.numPages)
            setPages(Array.from({ length: count }, (_, i) => ({ n: i + 1, canvas: undefined })))
          } catch (e) {
            if (!cancelled) {
              setError(e instanceof Error ? e.message : String(e))
              setLoading(false)
            }
            return
          }
          const w = host?.clientWidth ?? 0
          // Oculto (ancho 0): dibuja el observador cuando el panel se vea. Sin observador, se dibuja ya.
          if (w > 0 || observer === undefined) await draw(w)
          if (host !== undefined && !cancelled) observer?.observe(host)
        })()
        onCleanup(() => {
          cancelled = true
          clearTimeout(timer)
          observer?.disconnect()
          cancelRunning()
          destroyQuietly(doc)
        })
      },
    ),
  )

  return (
    <div class="viewer-pdf" data-testid="viewer-pdf" ref={host}>
      <Show when={error()}>
        {(message) => (
          <p class="viewer-notice" role="alert">
            {format(es.viewer.pdfError, { message: message() })}
          </p>
        )}
      </Show>
      <Show when={loading() && error() === undefined}>
        <p class="viewer-notice">{es.viewer.loading}</p>
      </Show>
      <For each={pages()}>
        {(p) => (
          <canvas
            class="viewer-pdf-page"
            data-page={p.n}
            role="img"
            aria-label={format(es.viewer.pdfPage, { n: p.n, total: total() })}
          />
        )}
      </For>
      <Show when={total() > MAX_PDF_PAGES}>
        <p class="viewer-notice">
          {format(es.viewer.pdfTruncated, { max: MAX_PDF_PAGES, total: total() })}
        </p>
      </Show>
    </div>
  )
}
