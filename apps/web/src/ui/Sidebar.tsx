import type { WorkspaceId } from '@nexo/contracts'
import { createSignal, createUniqueId, For, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es } from '../i18n/es.ts'
import { activeTabOf } from '../state/store.ts'
import { watchUserFocus } from '../state/ui.ts'
import { Icon } from './Icon.tsx'
import {
  AttentionLabel,
  attentionDescribedBy,
  InlineEdit,
  isPlainKey,
  useCurrentWorkspaceId,
} from './parts.tsx'
import { FolderField } from './WorkspaceFolder.tsx'
import './Sidebar.css'

export function Sidebar(props: { onClose?: () => void }) {
  const { store, ui, actions, attention } = useModel()
  const current = useCurrentWorkspaceId()
  // «+» abre el formulario de espacio nuevo (carpeta opcional); Intro con el campo vacío lo crea sin carpeta.
  const [creating, setCreating] = createSignal(false)
  let nav: HTMLElement | undefined
  let newButton: HTMLButtonElement | undefined

  /**
   * `Supr` sobre el nombre de un espacio lo cierra, siempre con confirmación; el foco pasa al espacio que queda a la
   * vista o, si no queda ninguno, a «Nuevo espacio», salvo que mientras tanto el usuario lo haya llevado a otro sitio.
   * Uno que ya se está cerrando no se repite.
   */
  const closing = new Set<WorkspaceId>()
  const closeFromKeyboard = async (workspaceId: WorkspaceId) => {
    if (closing.has(workspaceId)) return
    closing.add(workspaceId)
    const focus = watchUserFocus()
    try {
      if (!(await actions.closeWorkspace(workspaceId, { fromKeyboard: true }))) return
    } finally {
      closing.delete(workspaceId)
      focus.stop()
    }
    if (focus.moved()) return
    const next = current()
    const names = [...(nav?.querySelectorAll<HTMLElement>('.ws-name') ?? [])]
    const target = names.find((el) => el.dataset.workspaceId === next && next !== workspaceId)
    const fallback = target ?? newButton
    fallback?.focus()
  }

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
        <div class="ws-create">
          <FolderField
            label={es.sidebar.newWorkspaceFolder}
            submitLabel={es.sidebar.create}
            onSubmit={async (cwd) => {
              const failure = await actions.newWorkspaceIn(cwd)
              if (failure === undefined) setCreating(false)
              return failure
            }}
            onCancel={() => setCreating(false)}
          />
        </div>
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
            {(w) => {
              const descriptionId = createUniqueId()
              return (
                <li class="ws-item" classList={{ active: current() === w.id }}>
                  <div class="ws-row">
                    <InlineEdit
                      value={w.name}
                      editing={ui.editing() === `ws:${w.id}`}
                      label={es.sidebar.renameLabel}
                      onCommit={(v) => {
                        ui.setEditing(undefined)
                        void actions.renameWorkspace(w.id, v)
                      }}
                      onCancel={() => ui.setEditing(undefined)}
                    >
                      <button
                        type="button"
                        class="ws-name"
                        data-workspace-id={w.id}
                        title={es.sidebar.renameHint}
                        aria-current={current() === w.id ? 'true' : undefined}
                        aria-keyshortcuts="F2 Delete"
                        aria-describedby={attentionDescribedBy(
                          descriptionId,
                          attention.workspaceAttention(w),
                          attention.workspacePending(w),
                        )}
                        onClick={() => actions.selectWorkspace(w.id)}
                        onDblClick={() => ui.setEditing(`ws:${w.id}`)}
                        onKeyDown={(e) => {
                          if (e.key === 'F2') ui.setEditing(`ws:${w.id}`)
                          else if (isPlainKey(e, 'Delete')) {
                            e.preventDefault()
                            if (!e.repeat) void closeFromKeyboard(w.id)
                          }
                        }}
                      >
                        <AttentionLabel
                          id={descriptionId}
                          name={w.name}
                          attention={attention.workspaceAttention(w)}
                          pending={attention.workspacePending(w)}
                        />
                      </button>
                    </InlineEdit>
                    <button
                      type="button"
                      class="icon-button subtle"
                      title={es.sidebar.closeWorkspace}
                      aria-label={`${es.sidebar.closeWorkspace}: ${w.name}`}
                      onClick={() => void actions.closeWorkspace(w.id)}
                    >
                      <Icon name="x" />
                    </button>
                  </div>
                  <Show
                    when={ui.editing() === `wsdir:${w.id}`}
                    fallback={
                      <button
                        type="button"
                        class="ws-folder"
                        title={w.cwd ?? es.sidebar.folderDefault}
                        aria-label={`${es.sidebar.changeFolder}: ${w.cwd ?? es.sidebar.folderDefault}`}
                        onClick={() => ui.setEditing(`wsdir:${w.id}`)}
                      >
                        <Icon name="folder" />
                        <span class="ellipsis">{w.cwd ?? es.sidebar.folderDefault}</span>
                      </button>
                    }
                  >
                    <FolderField
                      label={`${es.sidebar.changeFolder}: ${w.name}`}
                      {...(w.cwd === undefined ? {} : { initial: w.cwd })}
                      submitLabel={es.sidebar.save}
                      onSubmit={async (cwd) => {
                        const failure = await actions.setWorkspaceCwd(w.id, cwd ?? null)
                        if (failure === undefined) ui.setEditing(undefined)
                        return failure
                      }}
                      {...(w.cwd === undefined
                        ? {}
                        : {
                            onClear: async () => {
                              const failure = await actions.setWorkspaceCwd(w.id, null)
                              if (failure === undefined) ui.setEditing(undefined)
                              return failure
                            },
                          })}
                      onCancel={() => ui.setEditing(undefined)}
                    />
                  </Show>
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
                </li>
              )
            }}
          </For>
        </ul>
      </Show>
    </nav>
  )
}
