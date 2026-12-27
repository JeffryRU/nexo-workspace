import { useModel } from '../app/model.tsx'
import { es } from '../i18n/es.ts'
import { Icon } from './Icon.tsx'
import { SIDE_COLUMN_ID } from './tab-ids.ts'

/** Muestra u oculta la barra lateral: la colapsa o, en una ventana estrecha, abre y cierra su cajón. */
export function SidebarToggle() {
  const { ui, settings, window: view } = useModel()
  const open = () => (ui.narrow() ? ui.drawerOpen() : !settings.sidebarCollapsed())
  const toggle = () => {
    if (ui.narrow()) ui.setDrawerOpen(!ui.drawerOpen())
    else settings.setSidebarCollapsed(!settings.sidebarCollapsed())
  }
  const label = () => {
    if (view.agentsWindow()) return open() ? es.window.hideList : es.window.showList
    return open() ? es.sidebar.hide : es.sidebar.show
  }
  return (
    <button
      type="button"
      class="icon-button sidebar-toggle"
      classList={{ active: open() }}
      title={label()}
      aria-label={label()}
      aria-expanded={open()}
      aria-controls={SIDE_COLUMN_ID}
      onClick={toggle}
    >
      <Icon name="panel-left" />
    </button>
  )
}
