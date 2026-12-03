import type { HistoryProject, HistorySession } from '@nexo/contracts'
import { createEffect, createMemo, createSignal, For, Show, untrack } from 'solid-js'
import { AgentModelContext, BlockView, estimateHeight } from '../agent/blocks.tsx'
import { MarkdownEnvContext } from '../agent/markdown.tsx'
import { VirtualList, type VirtualListApi } from '../agent/VirtualList.tsx'
import '../agent/agent.css'
import { useModel } from '../app/model.tsx'
import { es, format } from '../i18n/es.ts'
import { Dialog } from '../ui/Dialog.tsx'
import { EmptyState } from '../ui/EmptyState.tsx'
import { Icon } from '../ui/Icon.tsx'
import { useHistoryBlocks, useHistoryList, useProviderNames } from './queries.ts'
import { createReadOnlyModel } from './readonly-model.ts'
import {
  countSessions,
  filterProjects,
  flattenRows,
  formatLocalWhen,
  type HistoryRow,
  providerNotice,
  sessionTitle,
  toBlock,
} from './view.ts'
import './history.css'

type Picked = {
  provider: string
  sessionId: string
  cwd?: string
  title: string
  session: HistorySession
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Botón de la barra de estado que abre el historial. */
export function HistoryToggle() {
  const app = useModel()
  return (
    <button
      type="button"
      class="status-toggle history-toggle"
      title={es.history.openHint}
      aria-haspopup="dialog"
      onClick={() => app.ui.setHistoryOpen(true)}
    >
      <Icon name="clock" />
      <span class="status-label">{es.history.open}</span>
    </button>
  )
}

/**
 * Historial de los proveedores (F4.5): sesiones anteriores agrupadas por carpeta, con filtro por proveedor, búsqueda
 * y paginación incremental, y la lectura de una sesión antigua. Todo lo que viene del historial (títulos, carpetas,
 * mensajes) es dato ajeno: los títulos se pintan como texto plano y los bloques con el render seguro del panel.
 */
export function HistoryDialog() {
  const app = useModel()
  const [picked, setPicked] = createSignal<Picked | undefined>()
  // La sesión elegida no sobrevive al cierre, lo cierre quien lo cierre (p. ej. un enlace a un archivo).
  createEffect(() => {
    if (!app.ui.historyOpen()) setPicked(undefined)
  })
  const close = () => app.ui.setHistoryOpen(false)

  return (
    <Show when={app.ui.historyOpen()}>
      {/* Al cambiar de vista el botón pulsado desaparece: el foco vuelve a la caja para que Escape siga funcionando. */}
      <Dialog
        label={es.history.title}
        closeLabel={es.history.close}
        class="history-dialog"
        onClose={close}
        onEscape={() => (picked() === undefined ? close() : setPicked(undefined))}
        refocus={picked}
      >
        <Show when={picked()} fallback={<HistoryList onPick={setPicked} onResumed={close} />}>
          {(p) => (
            <SessionView picked={p()} onBack={() => setPicked(undefined)} onResumed={close} />
          )}
        </Show>
      </Dialog>
    </Show>
  )
}

/** Reanuda y, si el daemon creó la sesión, cierra la ventana. */
function useResume(onResumed: () => void) {
  const app = useModel()
  const [busy, setBusy] = createSignal(false)
  const resume = async (s: HistorySession) => {
    if (busy() || !s.resumable) return
    setBusy(true)
    try {
      const ok = await app.actions.resumeInNewTab({
        provider: s.provider,
        sessionId: s.sessionId,
        cwd: s.cwd,
      })
      if (ok) onResumed()
    } finally {
      setBusy(false)
    }
  }
  return { busy, resume }
}

function HistoryList(props: { onPick: (p: Picked) => void; onResumed: () => void }) {
  const [provider, setProvider] = createSignal<string | undefined>()
  const [query, setQuery] = createSignal('')
  const names = useProviderNames()
  const list = useHistoryList(provider)
  const { busy, resume } = useResume(props.onResumed)

  const filtered = createMemo(() => filterProjects(list.projects(), query()))
  const total = createMemo(() => countSessions(filtered()))
  const rows = createMemo(() => flattenRows(filtered()))
  const rowByKey = createMemo(() => new Map(rows().map((r) => [r.key, r])))
  const notices = createMemo(() =>
    list
      .statuses()
      .map((s) => providerNotice(s, names.name))
      .filter((n): n is string => n !== undefined),
  )
  const loaded = () => list.query.data !== undefined
  const hasNext = () => list.query.hasNextPage === true
  // `cancelRefetch: false`: pedir otra vez la página que ya está en camino no la cancela ni la repite.
  const loadMore = () => {
    if (!hasNext() || list.query.isError) return
    void list.query.fetchNextPage({ cancelRefetch: false })
  }
  // Al cambiar la búsqueda o el proveedor la lista vuelve arriba (lo que se miraba ya no tiene por qué estar).
  let listApi: VirtualListApi | undefined
  createEffect(() => {
    query()
    provider()
    untrack(() => listApi?.scrollToIndex(0))
  })
  // Buscar recorre todas las sesiones: mientras haya texto se siguen pidiendo páginas hasta agotarlas.
  createEffect(() => {
    if (query().trim() !== '' && hasNext() && !list.query.isFetchingNextPage) untrack(loadMore)
  })

  return (
    <div class="history-body">
      <div class="history-toolbar">
        <label class="history-field">
          <span>{es.history.providerFilter}</span>
          <select
            aria-label={es.history.providerFilter}
            onChange={(e) =>
              setProvider(e.currentTarget.value === '' ? undefined : e.currentTarget.value)
            }
          >
            <option value="">{es.history.allProviders}</option>
            <For each={names.providers()}>{(p) => <option value={p.id}>{p.name}</option>}</For>
          </select>
        </label>
        <label class="history-field history-search">
          <span class="sr-only">{es.history.search}</span>
          <input
            type="search"
            aria-label={es.history.search}
            placeholder={es.history.searchPlaceholder}
            maxLength={200}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
        </label>
      </div>
      <Show when={hasNext() && query().trim() !== ''}>
        <p class="muted history-hint">{es.history.searchHint}</p>
      </Show>

      <Show when={list.query.isPending}>
        <p class="muted" role="status">
          {es.history.loading}
        </p>
      </Show>
      <Show when={list.query.isError}>
        <p class="history-error" role="alert">
          {format(es.history.loadFailed, { message: errorText(list.query.error) })}{' '}
          <button type="button" class="text-button" onClick={() => void list.query.refetch()}>
            {es.history.retry}
          </button>
        </p>
      </Show>
      <For each={notices()}>
        {(n) => (
          <p class="history-notice" role="status">
            {n}
          </p>
        )}
      </For>

      <Show when={loaded() && total() === 0 && !list.query.isPending}>
        <EmptyState
          class="history-empty"
          icon="clock"
          title={query().trim() === '' ? es.history.empty : es.history.emptyFiltered}
          hint={query().trim() === '' ? es.history.emptyHint : undefined}
          live
        />
      </Show>
      <Show when={rows().length > 0}>
        <div class="history-scroll history-list">
          <VirtualList
            ids={rows().map((r) => r.key)}
            label={es.history.title}
            follow={false}
            busy={list.query.isFetchingNextPage}
            estimate={(key) => (key.startsWith('h:') ? HEAD_HEIGHT : SESSION_HEIGHT)}
            onNearEnd={loadMore}
            api={(a) => {
              listApi = a
            }}
            renderItem={(key) => {
              const row = () => rowByKey().get(key)
              return (
                <Show when={row()}>
                  {(r) => (
                    <HistoryRowView
                      row={r()}
                      providerName={names.name}
                      busy={busy()}
                      onPick={props.onPick}
                      onResume={(s) => void resume(s)}
                    />
                  )}
                </Show>
              )
            }}
          />
        </div>
      </Show>
      <Show when={list.query.isFetchingNextPage}>
        <p class="muted history-loading-more" role="status">
          {es.history.loadingMore}
        </p>
      </Show>
    </div>
  )
}

/** Alturas estimadas (px) de las filas aún no medidas de la lista virtual. */
const HEAD_HEIGHT = 34
const SESSION_HEIGHT = 56

function HistoryRowView(props: {
  row: HistoryRow
  providerName: (id: string) => string
  busy: boolean
  onPick: (p: Picked) => void
  onResume: (s: HistorySession) => void
}) {
  return (
    <Show
      when={props.row.kind === 'session' ? props.row : undefined}
      fallback={<ProjectHead project={props.row.project} />}
    >
      {(row) => (
        <SessionRow
          session={row().session}
          providerName={props.providerName}
          busy={props.busy}
          onPick={props.onPick}
          onResume={props.onResume}
        />
      )}
    </Show>
  )
}

function ProjectHead(props: { project: HistoryProject }) {
  const heading = () => props.project.name || es.history.noFolder
  return (
    <h3 class="history-project-head ellipsis" title={props.project.cwd ?? es.history.noFolder}>
      {heading()}
      <Show when={props.project.cwd}>
        {(cwd) => <span class="history-cwd muted">{cwd()}</span>}
      </Show>
    </h3>
  )
}

function SessionRow(props: {
  session: HistorySession
  providerName: (id: string) => string
  busy: boolean
  onPick: (p: Picked) => void
  onResume: (s: HistorySession) => void
}) {
  const s = () => props.session
  return (
    <div class="history-session" data-provider={s().provider}>
      <div class="history-session-main">
        <span class="history-session-title ellipsis" title={sessionTitle(s())}>
          {sessionTitle(s())}
        </span>
        <span class="history-session-meta muted">
          <span class="history-tag">{props.providerName(s().provider)}</span>
          {` · ${formatLocalWhen(s().updatedAt)}`}
          <Show when={s().messageCount !== undefined}>
            {` · ${format(es.history.messages, { count: s().messageCount ?? 0 })}`}
          </Show>
        </span>
      </div>
      <div class="history-session-actions">
        <button
          type="button"
          class="text-button"
          title={s().readable ? es.history.viewTitle : es.history.notReadable}
          disabled={!s().readable}
          onClick={() =>
            props.onPick({
              provider: s().provider,
              sessionId: s().sessionId,
              ...(s().cwd === undefined ? {} : { cwd: s().cwd as string }),
              title: sessionTitle(s()),
              session: s(),
            })
          }
        >
          {es.history.view}
        </button>
        <button
          type="button"
          class="text-button"
          title={s().resumable ? es.history.resumeTitle : es.history.notResumable}
          disabled={!s().resumable || props.busy}
          onClick={() => props.onResume(s())}
        >
          {es.history.resume}
        </button>
      </div>
    </div>
  )
}

/** Sesión antigua de solo lectura: los mismos bloques del panel de agente, sin nada que responda ni envíe. */
function SessionView(props: { picked: Picked; onBack: () => void; onResumed: () => void }) {
  const app = useModel()
  const names = useProviderNames()
  const data = useHistoryBlocks(() => props.picked)
  const blocks = createMemo(() => data.blocks().map(toBlock))
  const model = createReadOnlyModel(blocks)
  const { busy, resume } = useResume(props.onResumed)
  const env = {
    baseDir: props.picked.cwd,
    openFile: (path: string) => {
      app.ui.setHistoryOpen(false)
      void app.actions.openInViewerHere(path)
    },
  }
  const s = () => props.picked.session

  return (
    <div class="history-body">
      <div class="history-session-head">
        <button type="button" class="text-button" onClick={props.onBack}>
          <Icon name="arrow-left" size="sm" />
          {es.history.back}
        </button>
        <div class="history-session-info">
          <strong class="ellipsis" title={props.picked.title}>
            {props.picked.title}
          </strong>
          <span class="history-session-info-meta muted">
            <span class="history-meta-fixed">
              {names.name(s().provider)}
              {` · ${formatLocalWhen(s().updatedAt)}`}
            </span>
            <Show when={props.picked.cwd}>
              {(cwd) => (
                <span class="history-meta-cwd ellipsis" title={cwd()}>
                  {` · ${cwd()}`}
                </span>
              )}
            </Show>
          </span>
        </div>
        <span class="history-tag history-readonly" title={es.history.readOnlyHint}>
          {es.history.readOnly}
        </span>
        <button
          type="button"
          class="text-button"
          title={s().resumable ? es.history.resumeTitle : es.history.notResumable}
          disabled={!s().resumable || busy()}
          onClick={() => void resume(s())}
        >
          {es.history.resume}
        </button>
      </div>

      <Show when={data.query.isPending}>
        <p class="muted" role="status">
          {es.history.blocksLoading}
        </p>
      </Show>
      <Show when={data.query.isError}>
        <p class="history-error" role="alert">
          {format(es.history.blocksFailed, { message: errorText(data.query.error) })}{' '}
          <button type="button" class="text-button" onClick={() => void data.query.refetch()}>
            {es.history.retry}
          </button>
        </p>
      </Show>
      <Show when={data.query.data !== undefined && blocks().length === 0}>
        <p class="muted" role="status">
          {es.history.blocksEmpty}
        </p>
      </Show>
      <Show when={blocks().length > 0}>
        <AgentModelContext.Provider value={model}>
          <MarkdownEnvContext.Provider value={env}>
            <div class="agent-panel history-transcript">
              <VirtualList
                ids={blocks().map((b) => b.id)}
                label={es.history.document}
                follow={false}
                busy={data.query.isFetchingNextPage}
                estimate={(id) => estimateHeight(model.block(id)())}
                onNearEnd={() => {
                  if (data.query.hasNextPage !== true || data.query.isError) return
                  void data.query.fetchNextPage({ cancelRefetch: false })
                }}
                renderItem={(id) => <BlockView id={id} />}
              />
            </div>
          </MarkdownEnvContext.Provider>
        </AgentModelContext.Provider>
      </Show>
      <Show when={data.query.isFetchingNextPage}>
        <p class="muted history-loading-more" role="status">
          {es.history.loadingMore}
        </p>
      </Show>
      <Show when={data.truncated()}>
        <p class="muted" role="status">
          {es.history.truncated}
        </p>
      </Show>
    </div>
  )
}
