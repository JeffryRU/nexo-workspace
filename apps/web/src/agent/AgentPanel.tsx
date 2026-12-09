import { agentApi } from '@nexo/client'
import { useQuery } from '@tanstack/solid-query'
import { createEffect, createMemo, Show, untrack } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es, format, plural } from '../i18n/es.ts'
import { MemoryBar } from '../memory/MemoryBar.tsx'
import { useSettings } from '../settings/queries.ts'
import { keyLabel } from '../shortcuts/key-label.ts'
import { Icon } from '../ui/Icon.tsx'
import { useVisible } from '../ui/visibility.ts'
import { AgentEmpty } from './AgentEmpty.tsx'
import { AgentModelContext, BlockView, estimateHeight } from './blocks.tsx'
import { Composer } from './Composer.tsx'
import {
  CompactContext,
  createCompact,
  createNarrow,
  NarrowContext,
  type PendingNav,
  PendingNavContext,
} from './compact.ts'
import { VirtualList, type VirtualListApi } from './VirtualList.tsx'
import './agent.css'

const PROVIDERS_TIMEOUT_MS = 60_000
const PROVIDERS_RETRY_MS = 10_000
const PROVIDERS_STALE_MS = 5 * 60_000

/** Panel de un agente: documento virtualizado, avisos de lo pendiente y redactor. */
export function AgentPanel(props: {
  paneId: string
  sessionId: string | undefined
  defaultCwd: string | undefined
  focused: boolean
}) {
  const app = useModel()
  const agent = app.agents.ensure(props.paneId)
  const visible = useVisible()
  let root!: HTMLDivElement
  let list: VirtualListApi | undefined

  createEffect(() => {
    const client = app.status() === 'open' ? app.agentClient() : undefined
    const id = props.sessionId
    untrack(() => agent.bind(id, client))
  })

  // Los proveedores se piden sin bloquear nada (Claude real puede tardar más de 10 s en responder): sirven para
  // elegir (panel sin sesión) y para dar nombre a los chips de una sesión. El resultado se comparte por `queryKey`.
  const providers = useQuery(() => ({
    queryKey: ['agent.providers'],
    queryFn: async () => {
      const client = app.agentClient()
      if (client === undefined) throw new Error(es.status.offline)
      return (await agentApi(client).providers({ timeoutMs: PROVIDERS_TIMEOUT_MS })).providers
    },
    enabled: app.status() === 'open',
    // Con un proveedor caído (p. ej. Ollama sin arrancar) se vuelve a preguntar pronto, al enfocar la ventana.
    staleTime: (query) =>
      query.state.data?.some((p) => !p.available) === true
        ? PROVIDERS_RETRY_MS
        : PROVIDERS_STALE_MS,
  }))
  // Carpeta que usará el daemon si ni el espacio ni el campo traen una (ajustes en caliente).
  const settings = useSettings()
  const providersState = createMemo(() => ({
    loading: providers.isPending && !providers.isError,
    error: providers.isError ? String(providers.error?.message ?? providers.error) : undefined,
    providers: providers.data ?? [],
    retry: () => void providers.refetch(),
  }))

  // Salto al bloque de origen de una observación (lo pide la vista de memoria).
  createEffect(() => {
    const jump = app.ui.jump()
    const ids = agent.ids()
    if (jump === undefined || agent.sessionId !== jump.sessionId || ids.length === 0) return
    const at = untrack(() => agent.positionOfBlockRange(jump))
    if (at === undefined) return
    app.ui.setJump(undefined)
    // Tras revelar el panel (que puede estar oculto) la lista ya tiene su altura.
    queueMicrotask(() => list?.scrollToIndex(agent.preludeCount + at))
  })

  // Al enviar un mensaje (el bloque `user` nuevo) la lista baja al final aunque se estuviera leyendo lo anterior.
  let knownIds: string[] | undefined
  createEffect(() => {
    const ids = agent.ids()
    const before = knownIds
    knownIds = ids
    if (before === undefined) return
    const added = ids.slice(before.length)
    if (added.length === 0) return
    // Los bloques de un mismo fotograma llegan juntos (el mensaje y ya su respuesta): basta con que haya uno `user`.
    queueMicrotask(() => {
      if (added.some((id) => agent.block(id)()?.type === 'user')) list?.scrollToEnd()
    })
  })

  const noneReady = () => {
    const p = providersState()
    return (
      !hasSession() && !p.loading && p.error === undefined && p.providers.every((x) => !x.available)
    )
  }
  const pending = () => agent.pendingIds()
  const listFocusable = createMemo(() => agent.preludeCount > 0 && agent.status() !== 'working')
  const hasSession = () => props.sessionId !== undefined || agent.sessionId !== undefined

  const focusPending = (step: 1 | -1) => {
    const ids = pending()
    if (ids.length === 0) return
    const current = (document.activeElement as HTMLElement | null)
      ?.closest('[data-block-id]')
      ?.getAttribute('data-block-id')
    const at = current === null || current === undefined ? -1 : ids.indexOf(current)
    const next = at < 0 ? (step === 1 ? 0 : ids.length - 1) : (at + step + ids.length) % ids.length
    const id = ids[next] as string
    list?.scrollToIndex(agent.preludeCount + Math.max(0, agent.ids().indexOf(id)))
    queueMicrotask(() => {
      const block = `[data-block-id="${id}"]`
      // La tarjeta compacta lleva antes un botón «Ir al siguiente»: el foco va a la respuesta, no a él.
      const el =
        root.querySelector<HTMLElement>(`${block} [data-autofocus]`) ??
        root.querySelector<HTMLElement>(`${block} input, ${block} button:not(.icon-button)`)
      el?.focus()
    })
  }

  const compact = createCompact(() => root)
  const narrow = createNarrow(() => root)
  const nav: PendingNav = { ids: pending, go: focusPending }

  return (
    <AgentModelContext.Provider value={agent}>
      <CompactContext.Provider value={compact}>
        <NarrowContext.Provider value={narrow}>
          <PendingNavContext.Provider value={nav}>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: recoge el atajo de navegación entre pendientes */}
            <div
              ref={root}
              class="agent-panel"
              data-status={agent.status()}
              onKeyDown={(e) => {
                if (e.altKey && e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                  e.preventDefault()
                  e.stopPropagation()
                  focusPending(e.key === 'ArrowDown' ? 1 : -1)
                }
              }}
            >
              <div class="sr-only" role="status" aria-live="polite">
                {es.attention[agent.status()]}
              </div>
              <Show when={agent.docState() === 'failed'}>
                <div class="agent-banner error" role="alert">
                  {format(es.agent.openFailed, { message: agent.docError() ?? '' })}{' '}
                  <button type="button" class="text-button" onClick={() => agent.retry()}>
                    {es.status.retry}
                  </button>
                </div>
              </Show>
              <Show when={agent.removed()}>
                <div class="agent-banner" role="status">
                  {es.agent.closed}
                </div>
              </Show>
              <div class="agent-doc">
                <Show when={hasSession()} fallback={<AgentEmpty providers={providersState()} />}>
                  <VirtualList
                    ids={agent.listIds()}
                    label={es.agent.document}
                    busy={
                      agent.syncing() || agent.docState() === 'opening' || agent.preludeLoading()
                    }
                    onNearStart={() => agent.loadOlder()}
                    focusable={listFocusable()}
                    estimate={(id) => untrack(() => estimateHeight(agent.block(id)()))}
                    renderItem={(id) => <BlockView id={id} />}
                    frame={app.frame}
                    api={(a) => {
                      list = a
                    }}
                  />
                </Show>
              </div>
              <Show when={pending().length > 0}>
                <Show
                  when={!compact()}
                  fallback={
                    // Compacto: el contador y «Ir al siguiente» viven en la cabecera de cada tarjeta pendiente; aquí queda
                    // solo el aviso para lectores de pantalla.
                    <div class="sr-only" role="status">
                      {plural(es.agent.pendingCount, pending().length)}
                    </div>
                  }
                >
                  <div class="agent-banner pending" role="status">
                    <span>{plural(es.agent.pendingCount, pending().length)}</span>
                    <button type="button" class="text-button" onClick={() => focusPending(1)}>
                      {es.agent.goToPending}
                    </button>
                    <kbd>{keyLabel('Alt+Shift+ArrowDown')}</kbd>
                  </div>
                </Show>
              </Show>
              <Show when={!compact()}>
                <MemoryBar model={agent} />
              </Show>
              {/* Fallos de las órdenes y de la sesión: dentro del panel, sobre el redactor, hasta que se cierran. */}
              <Show when={agent.error()}>
                {(message) => (
                  <div class="agent-banner error agent-error" role="alert">
                    <span class="agent-error-text">{message()}</span>
                    <button
                      type="button"
                      class="icon-button subtle"
                      title={es.agent.dismissError}
                      aria-label={es.agent.dismissError}
                      onClick={() => agent.dismissError()}
                    >
                      <Icon name="x" />
                    </button>
                  </div>
                )}
              </Show>
              {/* Sin ningún proveedor listo no hay a dónde enviar: el panel (AgentEmpty) lo explica y el redactor se oculta. */}
              <Show when={!noneReady()}>
                <Composer
                  model={agent}
                  providers={providersState()}
                  defaultCwd={props.defaultCwd}
                  fallbackCwd={settings.data?.defaultCwd}
                  trailing={compact() ? <MemoryBar model={agent} inline /> : undefined}
                  autoFocus={props.focused && visible()}
                  focusTick={app.ui.paneFocusTick()}
                />
              </Show>
            </div>
          </PendingNavContext.Provider>
        </NarrowContext.Provider>
      </CompactContext.Provider>
    </AgentModelContext.Provider>
  )
}
