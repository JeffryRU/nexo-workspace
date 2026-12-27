import type { PaneId, WorkspaceId } from '@nexo/contracts'
import { createEffect, createMemo, createSignal, createUniqueId, For, on, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { useProviderNames } from '../history/queries.ts'
import { es, format, plural } from '../i18n/es.ts'
import { Dialog } from '../ui/Dialog.tsx'
import { Icon, type IconName } from '../ui/Icon.tsx'
import { AttentionDot, useCurrentWorkspaceId } from '../ui/parts.tsx'
import { type GoToGroup, type GoToItem, searchGoTo } from './goto.ts'
import './window.css'

const GROUP_TITLE = {
  agents: es.window.agents,
  spaces: es.window.spaces,
  actions: es.window.goToActions,
} as const satisfies Record<GoToGroup['id'], string>

type Shown = { icon: IconName; label: string; hint?: string }

function describe(item: Exclude<GoToItem, { type: 'agent' }>): Shown {
  switch (item.type) {
    case 'space':
      return {
        icon: 'folder',
        label: item.space.name,
        hint: plural(es.window.agentCount, item.space.agents),
      }
    case 'new-agent':
      return { icon: 'plus', label: format(es.window.newAgentIn, { name: item.space.name }) }
    case 'terminal':
      return {
        icon: 'terminal',
        label: format(es.window.openTerminalIn, { name: item.space.name }),
      }
    case 'board':
      return { icon: 'board', label: es.window.board }
    case 'history':
      return { icon: 'clock', label: format(es.window.searchHistory, { query: item.query }) }
  }
}

/** «Ir a»: un campo que lleva a un agente o a un espacio, o ejecuta una acción, sin soltar el teclado. */
export function GoToDialog() {
  const app = useModel()
  const { store, ui, roster, window: view } = app
  const names = useProviderNames()
  const currentSpace = useCurrentWorkspaceId()
  const [query, setQuery] = createSignal('')
  const [active, setActive] = createSignal(0)
  const listId = createUniqueId()
  let list!: HTMLDivElement

  const agents = createMemo(() =>
    roster
      .ordered()
      .map((id) => roster.entry(id))
      .filter((e) => e !== undefined)
      .map((e) => ({
        paneId: e.paneId,
        title: e.title,
        attention: e.attention,
        workspace: e.workspace.name,
        provider: e.provider === undefined ? '' : names.name(e.provider),
      })),
  )
  const spaces = createMemo(() =>
    store.state.workspaces.map((w) => ({
      id: w.id,
      name: w.name,
      agents: w.tabs.flatMap((t) => t.panes).filter((p) => p.kind === 'agent').length,
    })),
  )
  const groups = createMemo(() => {
    let index = 0
    return searchGoTo({
      query: query(),
      agents: agents(),
      spaces: spaces(),
      currentSpaceId: currentSpace(),
      boardWords: es.window.board,
    }).map((g) => ({ id: g.id, items: g.items.map((item) => ({ item, index: index++ })) }))
  })
  const flat = createMemo(() => groups().flatMap((g) => g.items))
  // La lista puede encoger bajo la selección (un agente que se cierra): nunca apunta fuera.
  const selected = () => Math.min(active(), flat().length - 1)
  const optionId = (index: number) => `${listId}-${index}`

  createEffect(on(query, () => setActive(0), { defer: true }))
  createEffect(() => {
    const id = optionId(selected())
    queueMicrotask(() =>
      list?.querySelector(`[id="${id}"]`)?.scrollIntoView?.({ block: 'nearest' }),
    )
  })

  const close = () => ui.setGoToOpen(false)
  const run = (item: GoToItem) => {
    // Primero se cierra (devuelve el foco) y luego se actúa: el destino se queda con él.
    close()
    switch (item.type) {
      case 'agent':
        return void view.reveal(item.agent.paneId as PaneId)
      case 'space':
        return view.selectWorkspace(item.space.id as WorkspaceId)
      case 'new-agent':
        return void view.newAgent(item.space.id as WorkspaceId)
      case 'terminal':
        return void view.openTerminal(item.space.id as WorkspaceId)
      case 'board':
        return view.showView('board')
      case 'history':
        ui.setHistoryQuery(item.query)
        ui.setHistoryOpen(true)
    }
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing) return
    const n = flat().length
    if (n === 0) return
    if (e.key === 'ArrowDown') setActive((selected() + 1) % n)
    else if (e.key === 'ArrowUp') setActive((selected() - 1 + n) % n)
    else if (e.key === 'Enter') {
      const hit = flat()[selected()]
      if (hit !== undefined) run(hit.item)
    } else return
    e.preventDefault()
  }

  return (
    <Dialog
      label={es.window.goTo}
      closeLabel={es.window.goToClose}
      class="goto-dialog"
      onClose={close}
      header={
        <header class="goto-head">
          <Icon name="search" />
          <input
            data-dialog-focus
            type="text"
            role="combobox"
            aria-label={es.window.goToPlaceholder}
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={flat().length === 0 ? undefined : optionId(selected())}
            placeholder={es.window.goToPlaceholder}
            autocomplete="off"
            spellcheck={false}
            maxLength={200}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={onKeyDown}
          />
          <button
            type="button"
            class="icon-button"
            title={es.window.goToClose}
            aria-label={es.window.goToClose}
            onClick={close}
          >
            <Icon name="x" />
          </button>
        </header>
      }
    >
      <div ref={list} id={listId} role="listbox" aria-label={es.window.goToResults}>
        <For each={groups()}>
          {(group) => (
            // biome-ignore lint/a11y/useSemanticElements: un grupo de opciones de un listbox no es un fieldset
            <div role="group" aria-labelledby={`${listId}-${group.id}`}>
              <h3 class="goto-group" id={`${listId}-${group.id}`} role="presentation">
                {GROUP_TITLE[group.id]}
              </h3>
              <For each={group.items}>
                {({ item, index }) => (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: el teclado lo atiende el campo (combobox)
                  <div
                    id={optionId(index)}
                    class="goto-option"
                    role="option"
                    tabIndex={-1}
                    aria-selected={selected() === index}
                    onPointerMove={() => setActive(index)}
                    onClick={() => run(item)}
                  >
                    <GoToRow item={item} />
                  </div>
                )}
              </For>
            </div>
          )}
        </For>
      </div>
      <Show when={flat().length === 0}>
        <p class="muted" role="status">
          {es.window.goToEmpty}
        </p>
      </Show>
    </Dialog>
  )
}

function GoToRow(props: { item: GoToItem }) {
  return (
    <Show
      when={props.item.type === 'agent' && props.item.agent}
      fallback={<ActionRow {...describe(props.item as Exclude<GoToItem, { type: 'agent' }>)} />}
    >
      {(a) => (
        <>
          <AttentionDot attention={a().attention} />
          <span class="goto-label ellipsis" title={a().title}>
            {a().title}
          </span>
          <span class="goto-hint ellipsis" title={a().workspace}>
            {[a().workspace, a().provider].filter((part) => part !== '').join(' · ')}
          </span>
        </>
      )}
    </Show>
  )
}

function ActionRow(props: Shown) {
  return (
    <>
      <Icon name={props.icon} />
      <span class="goto-label ellipsis" title={props.label}>
        {props.label}
      </span>
      <Show when={props.hint}>
        <span class="goto-hint">{props.hint}</span>
      </Show>
    </>
  )
}
