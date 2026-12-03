import { For, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es } from '../i18n/es.ts'
import type { ShortcutAction } from '../shortcuts/keymap.ts'
import { Dialog } from './Dialog.tsx'
import './Overlays.css'

const HELP_ORDER = [
  'tab.new',
  'pane.close',
  'pane.split-right',
  'pane.split-down',
  'pane.focus-left',
  'pane.focus-right',
  'pane.focus-up',
  'pane.focus-down',
  'tab.next',
  'tab.prev',
  'agent.new-tab',
  'agent.split-right',
  'terminal.search',
  'attention.next',
  'help.toggle',
] as const satisfies readonly ShortcutAction[]

/** Ayuda con los atajos. Es un módulo aparte (`lazy-dialogs.tsx`): se descarga al abrirla o en reposo. */
export function HelpDialog() {
  const { ui } = useModel()
  const close = () => ui.setHelpOpen(false)
  return (
    <Show when={ui.helpOpen()}>
      <Dialog label={es.help.title} closeLabel={es.help.close} onClose={close} class="help-dialog">
        <dl class="shortcut-list">
          <For each={HELP_ORDER}>
            {(action) => (
              <>
                <dt>{es.shortcuts[action]}</dt>
                <dd>
                  <For each={ui.keymap[action]}>{(combo) => <kbd>{combo}</kbd>}</For>
                </dd>
              </>
            )}
          </For>
          <dt>{es.shortcuts['tab.goto']}</dt>
          <dd>
            <kbd>{ui.keymap['tab.goto-1'][0] ?? 'Alt+1'}</kbd>
          </dd>
        </dl>
        <p class="muted">{es.help.hint}</p>
      </Dialog>
    </Show>
  )
}
