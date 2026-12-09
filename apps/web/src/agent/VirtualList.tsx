import {
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  onCleanup,
  onMount,
  Show,
  untrack,
} from 'solid-js'
import { es } from '../i18n/es.ts'
import { VirtualModel } from './virtual-model.ts'

export type VirtualListApi = {
  /** Lleva el elemento `index` a la vista (y deja de seguir el final). */
  scrollToIndex(index: number): void
  scrollToEnd(): void
}

/** Distancia al final (px) a partir de la cual se considera que el usuario subió. */
const STICK_THRESHOLD = 32
const OVERSCAN = 600
/** Posiciones del borde a partir de las cuales se avisa de que hay que cargar más. */
const NEAR_EDGE = 2
/** Alto que se supone cuando el contenedor no tiene layout (oculto, o jsdom). */
const FALLBACK_VIEWPORT = 600
/** Tiempo (ms) tras una rueda, un gesto o una tecla de desplazamiento durante el que un scroll hacia arriba es del usuario. */
const INTENT_MS = 800

type Props = {
  ids: readonly string[]
  estimate: (id: string) => number
  renderItem: (id: string, index: number) => JSX.Element
  /** Función que programa un callback en el siguiente fotograma (inyectable en pruebas). */
  frame?: (cb: () => void) => void
  label: string
  busy?: boolean
  /** `false`: no se hace enfocable (p. ej. mientras llega contenido, para no interferir con el seguimiento del final). */
  focusable?: boolean
  /** `false`: no sigue el final (listas que se leen de arriba abajo). Por omisión, sí. */
  follow?: boolean
  /** Se avisa (cada vez que cambia la ventana) cuando lo dibujado llega a las primeras posiciones. */
  onNearStart?: () => void
  /** Igual, al llegar a las últimas. */
  onNearEnd?: () => void
  api?: (api: VirtualListApi) => void
}

const defaultFrame = (cb: () => void) => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => cb())
  else setTimeout(cb, 16)
}

/**
 * Lista virtualizada con alturas variables: solo se dibujan los elementos a la vista (más un colchón). Sigue
 * el final mientras llega contenido salvo que el usuario haya subido. Es un `feed` ARIA: cada elemento lleva
 * su posición y el total porque la mayoría no está en el DOM.
 */
export function VirtualList(props: Props) {
  const frame = () => props.frame ?? defaultFrame
  // Estas props se leen también fuera de un ámbito reactivo (fotogramas, ResizeObserver, scroll). Si el padre pasa una
  // expresión (`a && b`), el compilador de Solid la envuelve en un memo: leerla allí crearía uno nuevo sin dueño en
  // cada lectura («computations created outside a `createRoot`») que nunca se libera. Se leen a través de memos propios.
  const canFocus = createMemo(() => props.focusable !== false)
  const follows = createMemo(() => props.follow !== false)
  const model = new VirtualModel((id) => props.estimate(id))
  const [version, setVersion] = createSignal(0)
  const [scrollTop, setScrollTop] = createSignal(0)
  const [viewport, setViewport] = createSignal(FALLBACK_VIEWPORT)
  const [stuck, setStuck] = createSignal(props.follow !== false)
  let scroller!: HTMLDivElement
  let observer: ResizeObserver | undefined
  let scheduled = false
  let dirtyHeights = false
  let pendingAdjust = 0
  /** Último `scrollTop` conocido: sirve para distinguir que el usuario subió de que el contenido creció. */
  let lastTop = 0
  /** Hasta cuándo (`performance.now()`) cuenta como del usuario un scroll hacia arriba; y si arrastra la barra. */
  let intentUntil = 0
  let dragging = false
  /** Lo que hay que mover el scroll porque se añadieron elementos por encima de lo que se ve. */
  let prependShift = 0

  const win = createMemo(() => {
    version()
    const ids = props.ids
    if (model.count > 0 && !untrack(stuck)) {
      // Si se añaden elementos arriba, el que se está mirando se desplaza: se conserva su posición en pantalla.
      const top = untrack(scrollTop) + prependShift
      const at = model.indexAt(top)
      const anchor = model.idAt(at)
      const rel = top - model.offsetOf(at)
      model.setIds(ids)
      const moved = anchor === undefined ? -1 : model.indexOf(anchor)
      if (moved > at) prependShift += model.offsetOf(moved) + rel - top
    } else model.setIds(ids)
    return model.window(scrollTop() + prependShift, viewport(), OVERSCAN)
  })
  const visible = createMemo(() => model.slice(win().start, win().end))

  /**
   * Una región que se desplaza debe poder recorrerse con el teclado: con texto solo (sin botones ni enlaces dentro) no
   * habría nada enfocable en ella. Se hace enfocable solo mientras tenga qué desplazar.
   */
  let focusable = false
  const syncScrollable = () => {
    const next = canFocus() && scroller.scrollHeight > scroller.clientHeight + 1
    if (next === focusable) return
    focusable = next
    if (next) scroller.setAttribute('tabindex', '0')
    else scroller.removeAttribute('tabindex')
  }

  // Tras pintar el relleno nuevo, el scroll se mueve lo que se añadió arriba: lo que se mira no salta.
  createEffect(() => {
    win()
    if (prependShift === 0 || isHidden()) return
    const d = prependShift
    prependShift = 0
    scroller.scrollTop += d
    lastTop = scroller.scrollTop
    setScrollTop(lastTop)
  })

  createEffect(() => {
    canFocus()
    syncScrollable()
  })

  createEffect(() => {
    const w = win()
    const n = props.ids.length
    if (n === 0 || isHidden()) return
    if (w.start <= NEAR_EDGE) untrack(() => props.onNearStart?.())
    if (w.end >= n - NEAR_EDGE) untrack(() => props.onNearEnd?.())
  })

  /**
   * Una pestaña oculta (`hidden`, `display: none`) no tiene layout: `scrollHeight` es 0 y mover el scroll llevaría la
   * ventana al principio del documento. Al mostrarla de nuevo habría que montar otra vez ~50 bloques de golpe (lo que
   * encarecía el cambio de pestaña con agentes activos). Mientras está oculta se deja la ventana donde estaba.
   */
  const isHidden = () => scroller.closest('[hidden]') !== null

  const toEnd = () => {
    if (isHidden()) return
    scroller.scrollTop = scroller.scrollHeight
    lastTop = scroller.scrollTop
    setScrollTop(lastTop)
  }

  const flush = () => {
    scheduled = false
    if (isHidden()) {
      pendingAdjust = 0
      return
    }
    if (dirtyHeights) {
      dirtyHeights = false
      setVersion((v) => v + 1)
    }
    if (stuck()) toEnd()
    else if (pendingAdjust !== 0) {
      scroller.scrollTop += pendingAdjust
      setScrollTop(scroller.scrollTop)
    }
    pendingAdjust = 0
    syncScrollable()
  }
  const schedule = () => {
    if (scheduled) return
    scheduled = true
    frame()(flush)
  }

  const onResize = (entries: ResizeObserverEntry[]) => {
    const first = model.indexAt(scrollTop())
    for (const e of entries) {
      const el = e.target as HTMLElement
      const id = el.dataset.id
      if (id === undefined) continue
      // Oculto (`display: none`): no hay medida real; se conserva la estimación.
      const h = el.offsetHeight
      const delta = model.measure(id, h)
      if (delta === 0) continue
      dirtyHeights = true
      if (model.indexOf(id) < first) pendingAdjust += delta
    }
    if (dirtyHeights) schedule()
  }

  const readViewport = () => {
    const h = scroller.clientHeight
    if (h > 0) setViewport(h)
    syncScrollable()
  }

  onMount(() => {
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(onResize)
      const container = new ResizeObserver(() => {
        readViewport()
        if (stuck()) schedule()
      })
      container.observe(scroller)
      onCleanup(() => container.disconnect())
    }
    readViewport()
    props.api?.({
      scrollToIndex(index) {
        setStuck(false)
        const top = model.offsetOf(index)
        scroller.scrollTop = top
        setScrollTop(top)
        setVersion((v) => v + 1)
      },
      scrollToEnd() {
        setStuck(true)
        schedule()
      },
    })
  })
  onCleanup(() => observer?.disconnect())

  // Más contenido (bloques nuevos o más alto): si seguimos el final, se baja.
  createEffect(() => {
    props.ids.length
    if (stuck()) schedule()
  })

  const onScroll = () => {
    const top = scroller.scrollTop
    setScrollTop(top)
    const previous = lastTop
    lastTop = top
    const distance = scroller.scrollHeight - top - scroller.clientHeight
    // Sin layout (jsdom) no hay nada que decidir.
    if (!Number.isFinite(distance) || scroller.clientHeight <= 0) return
    if (!follows()) return
    if (distance <= STICK_THRESHOLD) setStuck(true)
    // Solo subir desengancha, y solo si lo hizo el usuario (rueda, gesto, teclas o la barra): que el contenido crezca
    // o encoja (el `scroll` programático o el recorte del navegador llegan después de que el contenido cambió) no es una
    // acción suya. Con ventanas altas, al reanudar, esa confusión dejaba la lista a medias con «Ir al final».
    else if (top < previous - 1 && (dragging || performance.now() < intentUntil)) setStuck(false)
  }
  const intent = () => {
    intentUntil = performance.now() + INTENT_MS
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (['ArrowUp', 'PageUp', 'Home'].includes(e.key) || (e.key === ' ' && e.shiftKey)) intent()
  }
  const onPointerDown = (e: PointerEvent) => {
    // Solo la barra de desplazamiento (el contenido de los elementos gestiona sus propios clics).
    if (e.target !== scroller) return
    dragging = true
    const stop = () => {
      dragging = false
      intent()
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
    }
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }

  return (
    <div class="vlist-wrap">
      <div
        ref={scroller}
        class="vlist"
        role="feed"
        aria-label={props.label}
        aria-busy={props.busy === true}
        onScroll={onScroll}
        onWheel={(e) => {
          if (e.deltaY < 0) intent()
        }}
        onTouchMove={intent}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
      >
        <div
          style={{ 'padding-top': `${win().padTop}px`, 'padding-bottom': `${win().padBottom}px` }}
        >
          <For each={visible()}>
            {(id) => {
              let el!: HTMLDivElement
              onMount(() => observer?.observe(el))
              onCleanup(() => observer?.unobserve(el))
              const index = () => model.indexOf(id)
              return (
                <article
                  ref={el}
                  class="vitem"
                  data-id={id}
                  aria-posinset={index() + 1}
                  aria-setsize={props.ids.length}
                >
                  {props.renderItem(id, index())}
                </article>
              )
            }}
          </For>
        </div>
      </div>
      <Show when={props.follow !== false && !stuck() && props.ids.length > 0}>
        <button
          type="button"
          class="vlist-end"
          onClick={() => {
            setStuck(true)
            schedule()
          }}
        >
          {es.agent.jumpToEnd}
        </button>
      </Show>
    </div>
  )
}
