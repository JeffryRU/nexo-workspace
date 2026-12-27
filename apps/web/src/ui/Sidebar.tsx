import { createSignal, createUniqueId, For, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es } from '../i18n/es.ts'
import { activeTabOf } from '../state/store.ts'
import { Icon } from './Icon.tsx'
import { AttentionLabel, attentionDescribedBy, useCurrentWorkspaceId } from './parts.tsx'
import { NewWorkspaceField, useWorkspaceClosing, WorkspaceItem } from './WorkspaceItem.tsx'
import './Sidebar.css'

export function Sidebar(props: { onClose?: () => void }) {
  const { store, actions, attention } = useModel()
  const current = useCurrentWorkspaceId()
  // «+» abre el formulario de espacio nuevo (carpeta opcional); Intro con el campo vacío lo crea sin carpeta.
  const [creating, setCreating] = createSignal(false)
  let nav: HTMLElement | undefined
  let newButton: HTMLButtonElement | undefined

  const closeFromKeyboard = useWorkspaceClosing(
    () => nav,
    () => newButton,
  )

  return (
    <nav class="sidebar" aria-label={es.sidebar.label} ref={nav}>
      <header class="sidebar-header">
        <span class="sidebar-title ellipsis">{es.sidebar.label}</span>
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
        <Show when={props.onClose}>
          {(close) => (
            <button
              type="button"
              class="icon-button"
              title={es.sidebar.closeMenu}
              aria-label={es.sidebar.closeMenu}
              onClick={() => close()()}
            >
              <Icon name="x" />
            </button>
          )}
        </Show>
      </header>
      <Show when={creating()}>
        <NewWorkspaceField onDone={() => setCreating(false)} />
      </Show>
      <Show
        when={store.state.workspaces.length > 0 || creating()}
        fallback={
          <div class="sidebar-empty">
            <p class="sidebar-empty-title">{es.sidebar.empty}</p>
            <p>{es.sidebar.emptyHint}</p>
          </div>
        }
      >
        <ul class="ws-list">
          <For each={store.state.workspaces}>
            {(w) => (
              <WorkspaceItem
                workspace={w}
                current={current() === w.id}
                onSelect={() => actions.selectWorkspace(w.id)}
                onDeleteKey={() => void closeFromKeyboard(w.id)}
              >
                <ul class="tab-list">
                  <For each={w.tabs}>
                    {(t) => {
                      const tabDescriptionId = createUniqueId()
                      return (
                        <li class="tab-item">
                          <button
                            type="button"
                            class="tab-row"
                            classList={{
                              active: current() === w.id && activeTabOf(w)?.id === t.id,
                            }}
                            aria-describedby={attentionDescribedBy(
                              tabDescriptionId,
                              attention.tabAttention(t),
                              attention.tabPending(t),
                            )}
                            onClick={() => void actions.selectTab(w.id, t.id)}
                          >
                            <AttentionLabel
                              id={tabDescriptionId}
                              name={t.title === '' ? es.tabs.untitled : t.title}
                              attention={attention.tabAttention(t)}
                              pending={attention.tabPending(t)}
                            />
                          </button>
                        </li>
                      )
                    }}
                  </For>
                </ul>
              </WorkspaceItem>
            )}
          </For>
        </ul>
      </Show>
    </nav>
  )
}
