import { createEffect, createMemo, type JSX, on, onCleanup, onMount, Show } from 'solid-js'
import { trapTab } from './focus-trap.ts'
import { Icon } from './Icon.tsx'
import { watchScroll } from './scroll-region.ts'
import './dialog.css'

/**
 * Cabecera común de los diálogos: el título (se trunca) y un cerrar por icono, alineados en vertical, con un
 * separador debajo. `actions` admite más botones (de icono) a la izquierda del cerrar.
 */
export function DialogHeader(props: {
  title: string
  closeLabel: string
  onClose: () => void
  actions?: JSX.Element
  titleId?: string
}): JSX.Element {
  return (
    <header class="dialog-header">
      <h2 class="dialog-title ellipsis" id={props.titleId} title={props.title}>
        {props.title}
      </h2>
      {props.actions}
      <button
        type="button"
        class="icon-button dialog-close"
        title={props.closeLabel}
        aria-label={props.closeLabel}
        onClick={() => props.onClose()}
      >
        <Icon name="x" />
      </button>
    </header>
  )
}

/** Diálogos abiertos, el último encima: solo ese atiende un Esc que no salió de ninguno. */
const openDialogs: HTMLElement[] = []

/**
 * Diálogo modal: fondo, caja con `role="dialog"`, cabecera común y cuerpo con desplazamiento interno. Enfoca la
 * caja al abrir (o el elemento marcado con `data-dialog-focus`), atrapa Tab, cierra con Esc (o `onEscape`, que puede, por ejemplo, volver un paso atrás) y al
 * desmontarse devuelve el foco a lo que lo tenía. En anchos estrechos ocupa toda la ventana.
 * Se monta dentro de un `<Show when={abierto}>`.
 */
export function Dialog(props: {
  label: string
  closeLabel: string
  onClose: () => void
  /** Esc: por omisión cierra. */
  onEscape?: () => void
  /** Al cambiar este valor el foco vuelve a la caja (p. ej. al cambiar de vista dentro del diálogo). */
  refocus?: () => unknown
  class?: string
  actions?: JSX.Element
  /** Cabecera propia, con su botón de cerrar, en vez de la común. */
  header?: JSX.Element
  children: JSX.Element
}): JSX.Element {
  let box!: HTMLDivElement
  let previous: Element | null = null
  // Los manejadores se leen en eventos, fuera de un ámbito reactivo: con memos propios, una prop condicional
  // (`onEscape={paso ? a : b}`) no crea un memo sin dueño en cada pulsación.
  const onEscape = createMemo(() => props.onEscape)
  const onClose = createMemo(() => props.onClose)
  const runEscape = () => (onEscape() ?? onClose())()
  // Si el foco se sale de la caja (cae al documento al deshabilitarse el botón que lo tenía, o se pulsa fuera), el
  // teclado debe seguir funcionando: Esc cierra y Tab vuelve a la caja.
  const onWindowKey = (e: KeyboardEvent) => {
    if (openDialogs[openDialogs.length - 1] !== box || e.defaultPrevented) return
    const target = e.target
    if (target instanceof Node && box.contains(target)) return
    if (target instanceof Element && target.closest('[role="dialog"]') !== null) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      runEscape()
    } else if (e.key === 'Tab') {
      e.preventDefault()
      box.focus()
    }
  }
  onMount(() => {
    previous = document.activeElement
    openDialogs.push(box)
    window.addEventListener('keydown', onWindowKey, true)
    ;(box.querySelector<HTMLElement>('[data-dialog-focus]') ?? box).focus()
  })
  createEffect(
    on(
      () => props.refocus?.(),
      () => box.focus(),
      { defer: true },
    ),
  )
  onCleanup(() => {
    window.removeEventListener('keydown', onWindowKey, true)
    const at = openDialogs.indexOf(box)
    if (at >= 0) openDialogs.splice(at, 1)
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
  })
  return (
    <div class="modal-backdrop">
      <div
        ref={box}
        class={`modal${props.class === undefined ? '' : ` ${props.class}`}`}
        role="dialog"
        aria-modal="true"
        aria-label={props.label}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            runEscape()
          } else trapTab(box, e)
        }}
      >
        <Show
          when={props.header}
          fallback={
            <DialogHeader
              title={props.label}
              closeLabel={props.closeLabel}
              onClose={() => onClose()()}
              actions={props.actions}
            />
          }
        >
          {props.header}
        </Show>
        {/* Región con desplazamiento: si el contenido no cabe (ventanas bajas) se llega a ella con teclado (WCAG 2.1.1,
            axe: scrollable-region-focusable). Se marca por ref porque `noNoninteractiveTabindex` de Biome no distingue un
            contenedor desplazable de un `div` decorativo. */}
        <div class="dialog-body" ref={watchScroll(props.label)}>
          {props.children}
        </div>
      </div>
    </div>
  )
}
