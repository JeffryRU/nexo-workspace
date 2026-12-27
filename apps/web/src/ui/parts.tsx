import type { Attention } from '@nexo/contracts'
import { createMemo, type JSX, onMount, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es, plural } from '../i18n/es.ts'
import { Icon, type IconName } from './Icon.tsx'
import './parts.css'

const STATE_ICON = {
  idle: 'state-idle',
  working: 'state-working',
  'needs-input': 'state-needs-input',
  done: 'state-done',
  error: 'state-error',
} as const satisfies Record<Attention, IconName>

/**
 * Icono de estado: cada uno tiene su silueta, así que se distingue también sin color. Suelto (cabecera de un panel) es una imagen con el estado por nombre; `decorative` dentro de un
 * botón que ya dice el estado en su descripción (ver `AttentionLabel`), para que no se lea delante del nombre.
 */
export function AttentionDot(props: { attention: Attention; decorative?: boolean }) {
  return (
    <Show
      when={props.decorative === true}
      fallback={
        <span
          class="attention-dot"
          data-attention={props.attention}
          role="img"
          aria-label={es.attention[props.attention]}
          title={es.attention[props.attention]}
        >
          <Icon name={STATE_ICON[props.attention]} size="sm" />
        </span>
      }
    >
      <span
        class="attention-dot"
        data-attention={props.attention}
        aria-hidden="true"
        title={es.attention[props.attention]}
      >
        <Icon name={STATE_ICON[props.attention]} size="sm" />
      </span>
    </Show>
  )
}

/** Contador de pendientes (permisos y preguntas esperando respuesta); no se pinta con 0. Lo lee `AttentionLabel`. */
function AttentionCount(props: { count: number }) {
  return (
    <Show when={props.count > 0}>
      <span
        class="attention-count"
        aria-hidden="true"
        title={plural(es.attention.pendingCount, props.count)}
      >
        {props.count > 99 ? '99+' : props.count}
      </span>
    </Show>
  )
}

/**
 * Estado y pendientes de una pestaña o un espacio como texto («Terminado, 1 pendiente»). En reposo y sin pendientes
 * queda vacío: no hay nada que contar y repetir «En reposo» en cada pestaña es ruido.
 */
export function attentionDescription(attention: Attention, pending: number): string {
  const parts: string[] = []
  if (attention !== 'idle') parts.push(es.attention[attention])
  if (pending > 0) parts.push(plural(es.attention.pendingCount, pending))
  return parts.join(', ')
}

/** `aria-describedby` del botón que contiene un `AttentionLabel`: sin descripción no se enlaza nada. */
export function attentionDescribedBy(
  id: string,
  attention: Attention,
  pending: number,
): string | undefined {
  return attentionDescription(attention, pending) === '' ? undefined : id
}

/**
 * Contenido de un botón con estado de atención: punto, nombre y contador. El nombre accesible es solo el nombre
 * («Pestaña 2»); el estado y los pendientes van en la descripción (`id`, enlazada con `attentionDescribedBy`), así
 * se leen después y separados («Pestaña 2, pestaña, Terminado, 1 pendiente») en vez de «Terminado Pestaña 2 1».
 */
export function AttentionLabel(props: {
  id: string
  name: string
  attention: Attention
  pending: number
}) {
  return (
    <>
      <AttentionDot attention={props.attention} decorative />
      <span class="ellipsis">{props.name}</span>
      <AttentionCount count={props.pending} />
      <span id={props.id} hidden>
        {attentionDescription(props.attention, props.pending)}
      </span>
    </>
  )
}

/** ¿Es la pulsación justo esta tecla, sin modificadores? (`Supr` cierra; `Mayús+Supr` o `Ctrl+Supr` no). */
export function isPlainKey(e: KeyboardEvent, key: string): boolean {
  return e.key === key && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey
}

/** Interruptor de las notificaciones del sistema (activar pide el permiso: cuelga de este clic). */
export function NotificationToggle() {
  const { notifications } = useModel()
  return (
    <button
      type="button"
      class="status-toggle"
      data-state={notifications.state()}
      aria-pressed={notifications.state() === 'on'}
      title={es.notifications.toggleHint}
      onClick={() => void notifications.toggle()}
    >
      <Icon name={notifications.state() === 'on' ? 'bell' : 'bell-off'} />
      <span class="status-label">{es.notifications[notifications.state()]}</span>
    </button>
  )
}

/** Id del espacio visible: el elegido en la interfaz o, si ya no existe, el primero. */
export function useCurrentWorkspaceId() {
  const { store, ui } = useModel()
  return createMemo(() => {
    const chosen = ui.activeWorkspaceId()
    const list = store.state.workspaces
    return (list.find((w) => w.id === chosen) ?? list[0])?.id
  })
}

export function useCurrentTab() {
  const app = useModel()
  return createMemo(() => app.window.currentTab())
}

/** Edición en línea: Intro confirma, Esc cancela, perder el foco confirma. */
export function InlineEdit(props: {
  value: string
  editing: boolean
  label: string
  onCommit: (value: string) => void
  onCancel: () => void
  children: JSX.Element
}) {
  return (
    <Show when={props.editing} fallback={props.children}>
      <EditField {...props} />
    </Show>
  )
}

function EditField(props: {
  value: string
  label: string
  onCommit: (value: string) => void
  onCancel: () => void
}) {
  let input!: HTMLInputElement
  let done = false
  /**
   * Con el teclado (Intro o Esc) el foco vuelve al botón que se renombró, que ocupa el sitio del campo; sin esto caía
   * al documento. Al salir con el ratón (blur) se deja donde el usuario lo puso.
   */
  const finish = (commit: boolean, restoreFocus = false) => {
    if (done) return
    done = true
    const parent = input.parentElement
    const at = parent === null ? -1 : [...parent.children].indexOf(input)
    if (commit) props.onCommit(input.value)
    else props.onCancel()
    if (!restoreFocus || parent === null || at < 0) return
    queueMicrotask(() => {
      const back = parent.children[at]
      if (back instanceof HTMLElement && back !== input && back.isConnected) back.focus()
    })
  }
  onMount(() => {
    input.focus()
    input.select()
  })
  return (
    <input
      ref={input}
      class="inline-edit"
      value={props.value}
      aria-label={props.label}
      maxLength={256}
      onClick={(e) => e.stopPropagation()}
      onDblClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(true, true)
        else if (e.key === 'Escape') finish(false, true)
      }}
      onBlur={() => finish(true)}
    />
  )
}
