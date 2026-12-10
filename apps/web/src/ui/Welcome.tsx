import { For } from 'solid-js'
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

/** Primer arranque: sin espacios ni pestañas. La acción siguiente es crear un espacio (terminal o agente). */
export function Welcome() {
  const { actions, ui } = useModel()
  return (
    <div class="empty-fill stage-empty welcome">
      <EmptyState
        icon="layers"
        title={es.welcome.title}
        hint={es.welcome.hint}
        extra={
          <>
            <dl class="empty-keys" aria-label={es.welcome.shortcutsTitle}>
              <For each={FIRST_SHORTCUTS}>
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
        <button
          type="button"
          class="text-button primary"
          onClick={() => void actions.newWorkspace()}
        >
          <Icon name="plus" />
          {es.welcome.newWorkspace}
        </button>
        <button type="button" class="text-button" onClick={() => void actions.newAgentWorkspace()}>
          <Icon name="sparkle" />
          {es.welcome.newAgent}
        </button>
      </EmptyState>
    </div>
  )
}

/** Espacio con pestañas cerradas: ofrece abrir una terminal o un agente. */
export function EmptyWorkspace() {
  const { actions } = useModel()
  return (
    <div class="empty-fill stage-empty">
      <EmptyState
        icon="terminal"
        title={es.tabs.emptyWorkspace}
        hint={es.tabs.emptyWorkspaceHint}
        live
      >
        <button type="button" class="text-button primary" onClick={() => void actions.newTab()}>
          <Icon name="terminal" />
          {es.tabs.newTerminal}
        </button>
        <button type="button" class="text-button" onClick={() => void actions.newAgentTab()}>
          <Icon name="sparkle" />
          {es.tabs.newAgent}
        </button>
      </EmptyState>
    </div>
  )
}
