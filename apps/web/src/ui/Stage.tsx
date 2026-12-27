import { Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es } from '../i18n/es.ts'
import { findWorkspace } from '../state/store.ts'
import { useCurrentWorkspaceId } from './parts.tsx'
import { TabPanels } from './TabPanels.tsx'
import { EmptyWorkspace, Welcome } from './Welcome.tsx'
import './Stage.css'

/** Zona principal: las pestañas del espacio (en la ventana de agentes, sin las que solo tienen terminales). */
export function Stage() {
  const { store, window: view } = useModel()
  const current = useCurrentWorkspaceId()
  const workspace = () => findWorkspace(store.state, current())
  // Una pestaña recién creada aún no tiene zona (no llegó su diseño): mientras tanto no se dice que no haya nada.
  const empty = () => {
    const w = workspace()
    return (
      w !== undefined &&
      view.tabsIn(w, 'stage').length === 0 &&
      w.tabs.every((t) => t.panes.length > 0 || !view.agentsWindow())
    )
  }
  return (
    <main
      class="stage"
      aria-label={es.stage.label}
      onPointerDown={() => view.setZone('stage')}
      onFocusIn={() => view.setZone('stage')}
    >
      <TabPanels zone="stage" shown={view.stageShown()} />
      <Show when={store.state.workspaces.length === 0}>
        <Welcome />
      </Show>
      <Show when={empty()}>
        <EmptyWorkspace />
      </Show>
    </main>
  )
}
