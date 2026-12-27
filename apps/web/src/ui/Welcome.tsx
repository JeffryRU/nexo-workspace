import { For, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es } from '../i18n/es.ts'
import { keyLabel } from '../shortcuts/key-label.ts'
import type { ShortcutAction } from '../shortcuts/keymap.ts'
import { EmptyState } from './EmptyState.tsx'
import { Icon } from './Icon.tsx'

/** Atajos que se enseñan en la bienvenida: lo mínimo para empezar; el resto está en la ayuda. */
const FIRST_SHORTCUTS = [
  'tab.new',
  'agent.new-tab',
  'pane.split-right',
] as const satisfies readonly ShortcutAction[]
const FIRST_SHORTCUTS_AGENTS = [
  'agent.new-tab',
  'goto.open',
  'terminal.toggle',
] as const satisfies readonly ShortcutAction[]

/** Primer arranque: sin espacios ni pestañas. La acción siguiente es crear un espacio (terminal o agente). */
export function Welcome() {
  const { actions, ui, window: view } = useModel()
  return (
    <div class="empty-fill stage-empty welcome">
      <EmptyState
        icon={view.agentsWindow() ? 'agent' : 'layers'}
        title={es.welcome.title}
        hint={view.agentsWindow() ? es.welcome.agentsHint : es.welcome.hint}
        extra={
          <>
            <dl class="empty-keys" aria-label={es.welcome.shortcutsTitle}>
              <For each={view.agentsWindow() ? FIRST_SHORTCUTS_AGENTS : FIRST_SHORTCUTS}>
                {(action) => (
                  <>
                    <dt>{es.shortcuts[action]}</dt>
                    <dd>
                      <kbd>{keyLabel(ui.keymap[action][0] ?? '')}</kbd>
                    </dd>
                  </>
                )}
              </For>
            </dl>
            <button
              type="button"
              class="text-button"
              aria-haspopup="dialog"
              onClick={() => ui.setHelpOpen(true)}
            >
              <Icon name="help" />
              {es.welcome.allShortcuts}
            </button>
          </>
        }
      >
        <Show
          when={view.agentsWindow()}
          fallback={
            <>
              <button
                type="button"
                class="text-button primary"
                onClick={() => void actions.newWorkspace()}
              >
                <Icon name="plus" />
                {es.welcome.newWorkspace}
              </button>
              <button
                type="button"
                class="text-button"
                onClick={() => void actions.newAgentWorkspace()}
              >
                <Icon name="sparkle" />
                {es.welcome.newAgent}
              </button>
            </>
          }
        >
          <AgentFirst />
        </Show>
      </EmptyState>
    </div>
  )
}

/** Espacio con pestañas cerradas: ofrece abrir una terminal o un agente. */
export function EmptyWorkspace() {
  const { actions, window: view } = useModel()
  const text = () =>
    view.agentsWindow()
      ? ({ icon: 'agent', title: es.window.emptyTitle, hint: es.window.emptyHint } as const)
      : ({
          icon: 'terminal',
          title: es.tabs.emptyWorkspace,
          hint: es.tabs.emptyWorkspaceHint,
        } as const)
  return (
    <div class="empty-fill stage-empty">
      <EmptyState icon={text().icon} title={text().title} hint={text().hint} live>
        <Show
          when={view.agentsWindow()}
          fallback={
            <>
              <button
                type="button"
                class="text-button primary"
                onClick={() => void actions.newTab()}
              >
                <Icon name="terminal" />
                {es.tabs.newTerminal}
              </button>
              <button type="button" class="text-button" onClick={() => void actions.newAgentTab()}>
                <Icon name="sparkle" />
                {es.tabs.newAgent}
              </button>
            </>
          }
        >
          <AgentFirst />
        </Show>
      </EmptyState>
    </div>
  )
}

/** En la ventana de agentes lo primero es un agente; la terminal queda a mano, en segundo plano. */
function AgentFirst() {
  const { window: view } = useModel()
  return (
    <>
      <button type="button" class="text-button primary" onClick={() => void view.newAgent()}>
        <Icon name="plus" />
        {es.window.newAgent}
      </button>
      <button type="button" class="text-button" onClick={() => void view.openTerminal()}>
        <Icon name="terminal" />
        {es.tabs.newTerminal}
      </button>
    </>
  )
}
