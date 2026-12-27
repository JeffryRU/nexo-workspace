import { createMemo, createSignal, For, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { WAITING } from '../attention/urgency.ts'
import { useProviderNames } from '../history/queries.ts'
import { es, format } from '../i18n/es.ts'
import { LimitsIndicator } from '../limits/LimitsIndicator.tsx'
import { keyLabel } from '../shortcuts/key-label.ts'
import type { WorkspaceState } from '../state/model.ts'
import { Icon } from '../ui/Icon.tsx'
import { NotificationToggle, useCurrentWorkspaceId } from '../ui/parts.tsx'
import {
  CompanionToggle,
  HelpToggle,
  HistoryToggle,
  MemoryToggle,
  SettingsToggle,
} from '../ui/StatusToggles.tsx'
import { NewWorkspaceField, useWorkspaceClosing, WorkspaceItem } from '../ui/WorkspaceItem.tsx'
import { UpdateIndicator } from '../update/UpdateIndicator.tsx'
import { AgentCard } from './AgentCard.tsx'
import { AgentRow } from './AgentRow.tsx'
import type { WindowView } from './model.ts'
import './window.css'

const VIEWS = [
  { view: 'agents', icon: 'list' },
  { view: 'board', icon: 'board' },
] as const satisfies readonly { view: WindowView; icon: 'list' | 'board' }[]

/**
 * Barra lateral de la ventana de agentes: los agentes por urgencia y sus espacios. En una ventana estrecha (`narrow`)
 * es la pantalla de inicio: primero los que esperan al usuario, y el más urgente se puede responder sin abrirlo.
 */
export function AgentSidebar(props: { narrow: boolean }) {
  const { ui, roster, window: view } = useModel()
  const names = useProviderNames()
  const ordered = createMemo(() => roster.ordered())
  const goToKey = () => keyLabel(ui.keymap['goto.open'][0] ?? '')
  const terminalKey = () => keyLabel(ui.keymap['terminal.toggle'][0] ?? '')
  return (
    <nav class="agent-sidebar" aria-label={es.window.label}>
      <header class="agent-sidebar-head">
        <span class="agent-sidebar-brand">{es.window.brand}</span>
        <button
          type="button"
          class="icon-button"
          title={format(es.window.goToHint, { key: goToKey() })}
          aria-label={es.window.goTo}
          aria-haspopup="dialog"
          onClick={() => ui.setGoToOpen(true)}
        >
          <Icon name="search" />
        </button>
        <NotificationToggle />
      </header>
      <fieldset class="view-switch">
        <legend class="sr-only">{es.window.views}</legend>
        <For each={VIEWS}>
          {(v) => (
            <button
              type="button"
              aria-pressed={view.view() === v.view}
              onClick={() => view.showView(v.view)}
            >
              <Icon name={v.icon} />
              {es.window[v.view]}
            </button>
          )}
        </For>
      </fieldset>
      <button
        type="button"
        class="text-button primary new-agent"
        onClick={() => void view.newAgent()}
      >
        <Icon name="plus" />
        {es.window.newAgent}
      </button>
      <div class="agent-sidebar-body">
        <Show when={!props.narrow}>
          <Spaces />
        </Show>
        <Show
          when={ordered().length > 0}
          fallback={
            <section class="side-section" aria-label={es.window.agents}>
              <SectionHead title={es.window.agents} />
              <p class="side-empty muted">{es.window.noAgents}</p>
            </section>
          }
        >
          <Show
            when={props.narrow}
            fallback={
              <section class="side-section" aria-label={es.window.agents}>
                <SectionHead title={es.window.agents} note={es.window.byUrgency} />
                <AgentList ids={ordered()} providerName={names.name} />
              </section>
            }
          >
            <ByNeed ids={ordered()} providerName={names.name} />
          </Show>
        </Show>
        <Show when={props.narrow}>
          <Spaces />
        </Show>
      </div>
      <footer class="agent-sidebar-foot">
        <LimitsIndicator bars />
        <UpdateIndicator />
        <div class="side-tools">
          <HistoryToggle />
          <MemoryToggle />
          <CompanionToggle />
          <SettingsToggle />
          <HelpToggle />
          <button
            type="button"
            class="side-terminal"
            title={`${es.window.terminal} (${terminalKey()})`}
            aria-pressed={view.terminalShown()}
            onClick={() => view.toggleTerminal()}
          >
            <Icon name="terminal" />
            {es.window.terminal}
          </button>
        </div>
      </footer>
    </nav>
  )
}

function SectionHead(props: { title: string; note?: string }) {
  return (
    <h2 class="side-head">
      <span>{props.title}</span>
      <Show when={props.note}>
        <span class="side-note">{props.note}</span>
      </Show>
    </h2>
  )
}

type ListProps = { ids: readonly string[]; providerName: (id: string) => string }

function AgentList(props: ListProps) {
  return (
    <ul class="agent-list">
      <For each={props.ids}>
        {(id) => (
          <li>
            <AgentRow paneId={id} providerName={props.providerName} />
          </li>
        )}
      </For>
    </ul>
  )
}

/** La lista partida en dos: los que esperan al usuario (el primero, como tarjeta con sus respuestas) y el resto. */
function ByNeed(props: ListProps) {
  const { roster } = useModel()
  // `ordered` viene por urgencia: los que esperan van seguidos al principio.
  const waiting = createMemo(() => {
    const until = props.ids.findIndex((id) => {
      const attention = roster.entry(id)?.attention
      return attention === undefined || !WAITING.includes(attention)
    })
    return until < 0 ? props.ids.length : until
  })
  const first = () => (waiting() > 0 ? props.ids[0] : undefined)
  const others = () => props.ids.slice(waiting())
  return (
    <>
      <Show when={first()} keyed>
        {(id) => (
          <section class="side-section" aria-label={es.window.waiting}>
            <SectionHead title={es.window.waiting} />
            <AgentCard paneId={id} providerName={props.providerName} />
            <AgentList ids={props.ids.slice(1, waiting())} providerName={props.providerName} />
          </section>
        )}
      </Show>
      <Show when={others().length > 0}>
        <section
          class="side-section"
          aria-label={waiting() > 0 ? es.window.others : es.window.agents}
        >
          <SectionHead title={waiting() > 0 ? es.window.others : es.window.agents} />
          <AgentList ids={others()} providerName={props.providerName} />
        </section>
      </Show>
    </>
  )
}

function Spaces() {
  const { store, window: view } = useModel()
  const current = useCurrentWorkspaceId()
  const [creating, setCreating] = createSignal(false)
  let list: HTMLElement | undefined
  let newButton: HTMLButtonElement | undefined
  const closeFromKeyboard = useWorkspaceClosing(
    () => list,
    () => newButton,
  )
  const agentsIn = (w: WorkspaceState) =>
    w.tabs.reduce((n, t) => n + t.panes.filter((p) => p.kind === 'agent').length, 0)
  return (
    <section class="side-section" aria-label={es.window.spaces} ref={list}>
      <h2 class="side-head">
        <span>{es.window.spaces}</span>
        <button
          ref={newButton}
          type="button"
          class="icon-button"
          title={es.sidebar.newWorkspace}
          aria-label={es.sidebar.newWorkspace}
          aria-expanded={creating()}
          onClick={() => setCreating(true)}
        >
          <Icon name="plus" />
        </button>
      </h2>
      <Show when={creating()}>
        <NewWorkspaceField onDone={() => setCreating(false)} />
      </Show>
      <ul class="ws-list">
        <For each={store.state.workspaces}>
          {(w) => (
            <WorkspaceItem
              workspace={w}
              current={current() === w.id}
              agents={agentsIn(w)}
              showFolder={current() === w.id}
              onSelect={() => view.selectWorkspace(w.id)}
              onDeleteKey={() => void closeFromKeyboard(w.id)}
            />
          )}
        </For>
      </ul>
    </section>
  )
}
