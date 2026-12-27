import { Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es } from '../i18n/es.ts'
import { keyLabel } from '../shortcuts/key-label.ts'
import { findWorkspace } from '../state/store.ts'
import { Icon } from './Icon.tsx'
import { useCurrentWorkspaceId } from './parts.tsx'
import { SidebarToggle } from './SidebarToggle.tsx'
import { TabList } from './TabList.tsx'
import './TabBar.css'

/** Barra de pestañas de la zona principal: todas las del espacio o, en la ventana de agentes, las que tienen uno. */
export function TabBar() {
  const { store, roster, window: view } = useModel()
  const currentId = useCurrentWorkspaceId()
  const workspace = () => findWorkspace(store.state, currentId())
  return (
    <div class="tabbar">
      <SidebarToggle />
      <TabList
        label={view.agentsWindow() ? es.window.tabs : es.tabs.label}
        tabs={view.tabsIn(workspace(), 'stage')}
        selectedId={view.tabIn(workspace(), 'stage')?.id}
        titleOf={(t) => (view.agentsWindow() ? roster.tabTitle(t) : t.title)}
        onSelect={(id) => {
          const w = workspace()
          if (w !== undefined) view.selectStage(w.id, id)
        }}
      />
      <div class="tabbar-actions">
        <Show when={view.agentsWindow()} fallback={<ClassicActions />}>
          <AgentActions />
        </Show>
      </div>
    </div>
  )
}

function useNewAgentHint() {
  const { ui } = useModel()
  return (text: string) => `${text} (${keyLabel(ui.keymap['agent.new-tab'][0] ?? '')})`
}

function ClassicActions() {
  const { actions } = useModel()
  const hint = useNewAgentHint()
  return (
    <>
      <button
        type="button"
        class="icon-button"
        title={es.tabs.newTab}
        aria-label={es.tabs.newTab}
        onClick={() => void actions.newTab()}
      >
        <Icon name="plus" />
      </button>
      <button
        type="button"
        class="icon-button"
        title={hint(es.agent.newTab)}
        aria-label={es.agent.newTab}
        onClick={() => void actions.newAgentTab()}
      >
        <Icon name="sparkle" />
      </button>
    </>
  )
}

function AgentActions() {
  const { actions, settings, window: view } = useModel()
  const hint = useNewAgentHint()
  const focusedPane = () => view.stageTab()?.focusedPaneId
  const detailsLabel = () =>
    settings.detailsOpen() ? es.window.hideDetails : es.window.showDetails
  return (
    <>
      <button
        type="button"
        class="icon-button"
        title={hint(es.window.newAgent)}
        aria-label={es.window.newAgent}
        onClick={() => void view.newAgent()}
      >
        <Icon name="plus" />
      </button>
      <button
        type="button"
        class="icon-button"
        title={es.window.twoAgents}
        aria-label={es.window.twoAgents}
        onClick={() => {
          const paneId = focusedPane()
          void (paneId == null ? view.newAgent() : actions.splitAgent(paneId, 'row'))
        }}
      >
        <Icon name="split-right" />
      </button>
      <button
        type="button"
        class="icon-button details-toggle"
        classList={{ active: settings.detailsOpen() }}
        title={detailsLabel()}
        aria-label={detailsLabel()}
        aria-pressed={settings.detailsOpen()}
        onClick={() => settings.setDetailsOpen(!settings.detailsOpen())}
      >
        <Icon name="panel-right" />
      </button>
    </>
  )
}
