import { createEffect, For, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import type { InfoFailure } from '../daemon/info.ts'
import { es, format } from '../i18n/es.ts'
import type { ShortcutAction } from '../shortcuts/keymap.ts'
import { Dialog } from './Dialog.tsx'
import { Icon } from './Icon.tsx'
import { useCurrentTab } from './parts.tsx'
import './EmptyState.css'
import './Overlays.css'

const NO_INFO_TEXT: Record<InfoFailure, string> = {
  'missing-token': es.status.noInfo.missingToken,
  'invalid-port': es.status.noInfo.invalidPort,
  'invalid-token': es.status.noInfo.invalidToken,
  'tauri-error': es.status.noInfo.tauri,
}

/** Pantalla completa cuando no hay datos del daemon. */
export function NoDaemonScreen(props: { reason: InfoFailure; onRetry: () => void }) {
  return (
    <main class="status-screen" role="alert">
      <span class="empty-icon" data-tone="warn" aria-hidden="true">
        <Icon name="alert" size="lg" />
      </span>
      <h1>{es.status.noInfo.title}</h1>
      <p>{NO_INFO_TEXT[props.reason]}</p>
      <button type="button" class="text-button primary" onClick={props.onRetry}>
        <Icon name="refresh-cw" />
        {es.status.retry}
      </button>
    </main>
  )
}

function offlineMessage(failure: string | undefined): string {
  if (failure === 'closed') return es.status.closed
  if (failure === 'restarted') return es.status.restarted
  return es.status.unreachable
}

/** Pantalla de estado mientras se conecta o si no hay conexión; con reconexión automática. */
export function ConnectionScreen() {
  const { status, failure, retry, slow } = useModel()
  const offline = () => status() === 'offline'
  return (
    <main class="status-screen" role="status" aria-live="polite" data-status={status()}>
      <span class="empty-icon" data-tone={offline() ? 'warn' : undefined} aria-hidden="true">
        <Icon name={offline() ? 'alert' : 'refresh-cw'} size="lg" class={offline() ? '' : 'spin'} />
      </span>
      <h1>{es.appName}</h1>
      <p>
        {status() === 'connecting'
          ? es.status.connecting
          : status() === 'reconnecting'
            ? es.status.reconnecting
            : es.status.offline}
      </p>
      <Show when={status() === 'connecting' && slow()}>
        <p class="muted">{es.status.slowStart}</p>
      </Show>
      <Show when={offline()}>
        <p class="muted">{offlineMessage(failure())}</p>
        <p class="muted status-help">{es.status.offlineHelp}</p>
        <button type="button" class="text-button primary" onClick={() => void retry()}>
          <Icon name="refresh-cw" />
          {es.status.retry}
        </button>
      </Show>
    </main>
  )
}

/** Franja sobre la interfaz cuando se pierde la conexión pero ya había estado. */
export function ReconnectBanner() {
  const { status, failure, retry } = useModel()
  return (
    <Show when={status() === 'reconnecting' || status() === 'offline'}>
      <div class="banner" role="status" aria-live="polite">
        <Icon name={status() === 'reconnecting' ? 'refresh-cw' : 'alert'} class="banner-icon" />
        <span>
          {status() === 'reconnecting'
            ? es.status.reconnecting
            : failure() === 'restarted'
              ? es.status.restarted
              : es.status.offline}
        </span>
        <Show when={status() === 'offline'}>
          <button type="button" class="text-button" onClick={() => void retry()}>
            <Icon name="refresh-cw" />
            {es.status.retry}
          </button>
        </Show>
      </div>
    </Show>
  )
}

export function Toast() {
  const { ui } = useModel()
  return (
    <Show when={ui.error()}>
      {(message) => (
        <div class="toast" role="alert">
          <span>{message()}</span>
          <button type="button" class="text-button" onClick={() => ui.dismissError()}>
            {es.errors.dismiss}
          </button>
        </div>
      )}
    </Show>
  )
}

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

/** Botón de la barra de estado que abre la ayuda: los atajos se descubren sin tener que adivinar «?». */
export function HelpToggle() {
  const { ui } = useModel()
  const title = () => format(es.help.openHint, { key: ui.keymap['help.toggle'][0] ?? '?' })
  return (
    <button
      type="button"
      class="status-toggle help-toggle"
      title={title()}
      aria-label={es.help.open}
      aria-haspopup="dialog"
      onClick={() => ui.setHelpOpen(true)}
    >
      <Icon name="help" />
    </button>
  )
}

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

export function SearchBar() {
  const { ui, sessions } = useModel()
  const tab = useCurrentTab()
  let input!: HTMLInputElement
  createEffect(() => {
    if (ui.searchOpen()) input?.focus()
  })
  const session = () => {
    const id = tab()?.focusedPaneId
    return id === null || id === undefined ? undefined : sessions.get(id)
  }
  const close = () => {
    session()?.clearSearch()
    ui.setSearchOpen(false)
    session()?.focus()
  }
  return (
    <Show when={ui.searchOpen()}>
      <search class="searchbar" aria-label={es.search.label}>
        <input
          ref={input}
          type="search"
          placeholder={es.search.placeholder}
          aria-label={es.search.label}
          onInput={(e) => session()?.find(e.currentTarget.value, 'next')}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Escape') close()
            else if (e.key === 'Enter') {
              session()?.find(e.currentTarget.value, e.shiftKey ? 'prev' : 'next')
            }
          }}
        />
        <button
          type="button"
          class="icon-button subtle"
          aria-label={es.search.previous}
          title={es.search.previous}
          onClick={() => session()?.find(input.value, 'prev')}
        >
          <Icon name="arrow-up" />
        </button>
        <button
          type="button"
          class="icon-button subtle"
          aria-label={es.search.next}
          title={es.search.next}
          onClick={() => session()?.find(input.value, 'next')}
        >
          <Icon name="arrow-down" />
        </button>
        <button
          type="button"
          class="icon-button subtle"
          aria-label={es.search.close}
          title={es.search.close}
          onClick={close}
        >
          <Icon name="x" />
        </button>
      </search>
    </Show>
  )
}
