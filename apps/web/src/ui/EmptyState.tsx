import { type JSX, Show } from 'solid-js'
import { Icon, type IconName } from './Icon.tsx'
import './EmptyState.css'

/**
 * Estado vacío: icono, mensaje claro y, cuando la hay, la acción siguiente. Siempre centrado en su contenedor
 * (`.empty-fill` lo estira dentro de un área; los diálogos lo usan en línea). Ver «Estados vacíos» en
 * docs/diseno.md.
 */
export function EmptyState(props: {
  icon: IconName
  title: string
  hint?: JSX.Element
  /** Clase extra del contenedor (para que las pruebas y los estilos de cada vista lo encuentren). */
  class?: string
  /** `status` si aparece de golpe (un resultado vacío); sin él si es el contenido de una vista. */
  live?: boolean
  /** Acciones (botones) y contenido secundario. */
  children?: JSX.Element
  /** Contenido secundario (atajos, listas): se oculta en ventanas bajas. */
  extra?: JSX.Element
  /** Contenido que explica el estado (p. ej. qué falta y cómo resolverlo): se ve siempre, después de las acciones (que quedan arriba, sin desplazar). */
  detail?: JSX.Element
  /** `warn`: el estado pide resolver algo (un problema), no solo empezar. */
  tone?: 'warn'
}) {
  return (
    <div
      class={`empty-state${props.class === undefined ? '' : ` ${props.class}`}`}
      role={props.live === true ? 'status' : undefined}
      data-tone={props.tone}
    >
      <span class="empty-icon" aria-hidden="true">
        <Icon name={props.icon} size="lg" />
      </span>
      <p class="empty-title">{props.title}</p>
      <Show when={props.hint}>
        <p class="empty-hint">{props.hint}</p>
      </Show>
      <Show when={props.children}>
        <div class="empty-actions">{props.children}</div>
      </Show>
      <Show when={props.detail}>{props.detail}</Show>
      <Show when={props.extra}>
        <div class="empty-extra">{props.extra}</div>
      </Show>
    </div>
  )
}
