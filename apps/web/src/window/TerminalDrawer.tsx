import { Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es, format } from '../i18n/es.ts'
import { keyLabel } from '../shortcuts/key-label.ts'
import { findWorkspace } from '../state/store.ts'
import { EmptyState } from '../ui/EmptyState.tsx'
import { Icon } from '../ui/Icon.tsx'
import { useCurrentWorkspaceId } from '../ui/parts.tsx'
import { TabList } from '../ui/TabList.tsx'
import { TabPanels } from '../ui/TabPanels.tsx'
import './window.css'

/** Las terminales del espacio, debajo de los agentes. Ocultarlo no las cierra: siguen en marcha en el daemon. */
export function TerminalDrawer() {
  const { store, ui, window: view } = useModel()
  const currentId = useCurrentWorkspaceId()
  const workspace = () => findWorkspace(store.state, currentId())
  const tabs = () => view.tabsIn(workspace(), 'terminal')
  const sizeLabel = () =>
    view.terminalMaximized() ? es.window.restoreTerminal : es.window.maximizeTerminal
  const hideHint = () =>
    `${es.window.hideTerminal} (${keyLabel(ui.keymap['terminal.toggle'][0] ?? '')})`
  return (
    <section
      class="terminal-drawer"
      classList={{ covers: view.terminalCovers() }}
      aria-label={es.window.terminal}
      onPointerDown={() => view.setZone('terminal')}
      onFocusIn={() => view.setZone('terminal')}
    >
      <header class="tabbar">
        <span class="terminal-drawer-title">
          <Icon name="terminal" />
          {es.window.terminal}
        </span>
        <TabList
          label={es.window.terminalTabs}
          tabs={tabs()}
          selectedId={view.tabIn(workspace(), 'terminal')?.id}
          titleOf={(t) => t.title}
          onSelect={(id) => {
            const w = workspace()
            if (w !== undefined) view.selectTerminal(w.id, id)
          }}
        />
        <div class="tabbar-actions">
          <button
            type="button"
            class="icon-button"
            title={es.window.newTerminal}
            aria-label={es.window.newTerminal}
            onClick={() => void view.newTerminal()}
          >
            <Icon name="plus" />
          </button>
          <Show when={!ui.narrow()}>
            <button
              type="button"
              class="icon-button"
              title={sizeLabel()}
              aria-label={sizeLabel()}
              aria-pressed={view.terminalMaximized()}
              onClick={() => view.setTerminalMaximized(!view.terminalMaximized())}
            >
              <Icon name="expand" />
            </button>
          </Show>
          <button
            type="button"
            class="icon-button"
            title={hideHint()}
            aria-label={es.window.hideTerminal}
            onClick={() => view.hideTerminal()}
          >
            <Icon name="x" />
          </button>
        </div>
      </header>
      <div class="terminal-drawer-body">
        <TabPanels zone="terminal" shown />
        <Show when={workspace() !== undefined && tabs().length === 0}>
          <div class="empty-fill">
            <EmptyState
              icon="terminal"
              title={format(es.window.noTerminals, { name: workspace()?.name ?? '' })}
            >
              <button
                type="button"
                class="text-button primary"
                onClick={() => void view.newTerminal()}
              >
                <Icon name="plus" />
                {es.tabs.newTerminal}
              </button>
            </EmptyState>
          </div>
        </Show>
      </div>
    </section>
  )
}
