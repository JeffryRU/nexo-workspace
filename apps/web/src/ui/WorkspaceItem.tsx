import type { WorkspaceId } from '@nexo/contracts'
import { createUniqueId, type JSX, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es, plural } from '../i18n/es.ts'
import type { WorkspaceState } from '../state/model.ts'
import { watchUserFocus } from '../state/ui.ts'
import { Icon } from './Icon.tsx'
import {
  AttentionDot,
  AttentionLabel,
  attentionDescribedBy,
  attentionDescription,
  InlineEdit,
  isPlainKey,
  useCurrentWorkspaceId,
} from './parts.tsx'
import { FolderField } from './WorkspaceFolder.tsx'
import './Sidebar.css'

/** Un espacio de la barra lateral: elegir, renombrar, cerrar y cambiar su carpeta. */
export function WorkspaceItem(props: {
  workspace: WorkspaceState
  current: boolean
  onSelect: () => void
  /** `Supr` sobre el nombre (ver `useWorkspaceClosing`). */
  onDeleteKey: () => void
  /** Número de agentes: con él la fila lleva la carpeta delante y el estado y el número al final. */
  agents?: number
  /** `false`: sin la línea de la carpeta. */
  showFolder?: boolean
  children?: JSX.Element
}) {
  const { ui, actions, attention } = useModel()
  const descriptionId = createUniqueId()
  const state = () => attention.workspaceAttention(props.workspace)
  const pending = () => attention.workspacePending(props.workspace)
  return (
    <li class="ws-item" classList={{ active: props.current }}>
      <div class="ws-row">
        <InlineEdit
          value={props.workspace.name}
          editing={ui.editing() === `ws:${props.workspace.id}`}
          label={es.sidebar.renameLabel}
          onCommit={(v) => {
            ui.setEditing(undefined)
            void actions.renameWorkspace(props.workspace.id, v)
          }}
          onCancel={() => ui.setEditing(undefined)}
        >
          <button
            type="button"
            class="ws-name"
            data-workspace-id={props.workspace.id}
            title={es.sidebar.renameHint}
            aria-current={props.current ? 'true' : undefined}
            aria-keyshortcuts="F2 Delete"
            aria-describedby={attentionDescribedBy(descriptionId, state(), pending())}
            onClick={() => props.onSelect()}
            onDblClick={() => ui.setEditing(`ws:${props.workspace.id}`)}
            onKeyDown={(e) => {
              if (e.key === 'F2') ui.setEditing(`ws:${props.workspace.id}`)
              else if (isPlainKey(e, 'Delete')) {
                e.preventDefault()
                if (!e.repeat) props.onDeleteKey()
              }
            }}
          >
            <Show
              when={props.agents !== undefined}
              fallback={
                <AttentionLabel
                  id={descriptionId}
                  name={props.workspace.name}
                  attention={state()}
                  pending={pending()}
                />
              }
            >
              <Icon name="folder" size="sm" />
              <span class="ws-label ellipsis">{props.workspace.name}</span>
              <Show when={(props.agents ?? 0) > 0}>
                <AttentionDot attention={state()} decorative />
              </Show>
              <span class="ws-agents muted" title={plural(es.window.agentCount, props.agents ?? 0)}>
                {props.agents}
              </span>
              <span id={descriptionId} hidden>
                {attentionDescription(state(), pending())}
              </span>
            </Show>
          </button>
        </InlineEdit>
        <button
          type="button"
          class="icon-button subtle"
          title={es.sidebar.closeWorkspace}
          aria-label={`${es.sidebar.closeWorkspace}: ${props.workspace.name}`}
          onClick={() => void actions.closeWorkspace(props.workspace.id)}
        >
          <Icon name="x" size="sm" />
        </button>
      </div>
      <Show when={props.showFolder !== false}>
        <Show
          when={ui.editing() === `wsdir:${props.workspace.id}`}
          fallback={
            <button
              type="button"
              class="ws-folder"
              title={props.workspace.cwd ?? es.sidebar.folderDefault}
              aria-label={`${es.sidebar.changeFolder}: ${props.workspace.cwd ?? es.sidebar.folderDefault}`}
              onClick={() => ui.setEditing(`wsdir:${props.workspace.id}`)}
            >
              <Icon name="folder" size="sm" />
              <span class="ellipsis">{props.workspace.cwd ?? es.sidebar.folderDefault}</span>
            </button>
          }
        >
          <FolderField
            label={`${es.sidebar.changeFolder}: ${props.workspace.name}`}
            {...(props.workspace.cwd === undefined ? {} : { initial: props.workspace.cwd })}
            submitLabel={es.sidebar.save}
            onSubmit={async (cwd) => {
              const failure = await actions.setWorkspaceCwd(props.workspace.id, cwd ?? null)
              if (failure === undefined) ui.setEditing(undefined)
              return failure
            }}
            {...(props.workspace.cwd === undefined
              ? {}
              : {
                  onClear: async () => {
                    const failure = await actions.setWorkspaceCwd(props.workspace.id, null)
                    if (failure === undefined) ui.setEditing(undefined)
                    return failure
                  },
                })}
            onCancel={() => ui.setEditing(undefined)}
          />
        </Show>
      </Show>
      {props.children}
    </li>
  )
}

/** Formulario de un espacio nuevo (carpeta opcional); Intro con el campo vacío lo crea sin carpeta. */
export function NewWorkspaceField(props: { onDone: () => void }) {
  const { actions } = useModel()
  return (
    <div class="ws-create">
      <FolderField
        label={es.sidebar.newWorkspaceFolder}
        submitLabel={es.sidebar.create}
        onSubmit={async (cwd) => {
          const failure = await actions.newWorkspaceIn(cwd)
          if (failure === undefined) props.onDone()
          return failure
        }}
        onCancel={props.onDone}
      />
    </div>
  )
}

/** Cierre de espacios con el teclado; `list` contiene los nombres y `fallback` recibe el foco si no queda ninguno. */
export function useWorkspaceClosing(
  list: () => HTMLElement | undefined,
  fallback: () => HTMLElement | undefined,
) {
  const { actions } = useModel()
  const current = useCurrentWorkspaceId()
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
    const names = [...(list()?.querySelectorAll<HTMLElement>('.ws-name') ?? [])]
    const target = names.find((el) => el.dataset.workspaceId === next && next !== workspaceId)
    const landing = target ?? fallback()
    landing?.focus()
  }

  return closeFromKeyboard
}
