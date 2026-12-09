import type { JSX } from 'solid-js'
import './Skeleton.css'

/**
 * Esqueleto de la interfaz (barra lateral, pestañas, zona principal y barra de estado) con la misma geometría que la
 * real: se pinta antes de tener el estado del daemon y la interfaz se completa en su sitio, sin saltos de diseño.
 * `index.html` lleva una copia estática para pintar antes de que cargue el JS; `skeleton.test.tsx` comprueba que
 * ambas coinciden.
 */
export function Skeleton(props: { children?: JSX.Element }) {
  return (
    <div class="workbench skeleton" data-sidebar="full" aria-busy="true">
      <div class="side-column">
        <div class="sidebar">
          <div class="sidebar-header" />
        </div>
      </div>
      <div class="main">
        <div class="tabbar" />
        <div class="stage">{props.children}</div>
        <footer class="statusbar">
          <div class="statusbar-start">
            <span class="statusbar-name ellipsis" title="Nexo Workspace">
              Nexo Workspace
            </span>
          </div>
          <div class="statusbar-end" />
        </footer>
      </div>
    </div>
  )
}
