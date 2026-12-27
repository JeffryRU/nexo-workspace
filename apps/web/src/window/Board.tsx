import type { Attention } from '@nexo/contracts'
import { createMemo, createSignal, For } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { useProviderNames } from '../history/queries.ts'
import { es } from '../i18n/es.ts'
import { AttentionDot } from '../ui/parts.tsx'
import { SidebarToggle } from '../ui/SidebarToggle.tsx'
import { AgentCard } from './AgentCard.tsx'
import { COLUMNS, type Column, toColumns } from './columns.ts'
import './window.css'

const HEADS = {
  needs: { attention: 'needs-input', title: es.window.needsYou },
  working: { attention: 'working', title: es.attention.working },
  done: { attention: 'done', title: es.attention.done },
  idle: { attention: 'idle', title: es.attention.idle },
} as const satisfies Record<Column, { attention: Attention; title: string }>

/** Todos los agentes en columnas según su estado; lo que espera respuesta se contesta desde la tarjeta. */
export function Board() {
  const { store, roster } = useModel()
  const names = useProviderNames()
  const [workspaceId, setWorkspaceId] = createSignal('')
  const [provider, setProvider] = createSignal('')
  const cards = createMemo(() =>
    roster
      .ordered()
      .map((id) => roster.entry(id))
      .filter((e) => e !== undefined),
  )
  const providers = createMemo(() => [
    ...new Set(
      cards()
        .map((c) => c.provider)
        .filter((p) => p !== undefined),
    ),
  ])
  // Un filtro cuyo espacio o proveedor ya no existe deja de aplicarse, en vez de vaciar el tablero.
  const activeWorkspace = () =>
    store.state.workspaces.some((w) => w.id === workspaceId()) ? workspaceId() : undefined
  const activeProvider = () => (providers().includes(provider()) ? provider() : undefined)
  const columns = createMemo(() =>
    toColumns(cards(), { workspaceId: activeWorkspace(), provider: activeProvider() }),
  )
  return (
    <main class="board" aria-labelledby="board-title">
      <header class="board-head">
        <SidebarToggle />
        <h1 id="board-title">{es.window.board}</h1>
        <select
          aria-label={es.window.filterSpace}
          onChange={(e) => setWorkspaceId(e.currentTarget.value)}
        >
          <option value="">{es.window.allSpaces}</option>
          <For each={store.state.workspaces}>
            {(w) => (
              <option value={w.id} selected={activeWorkspace() === w.id}>
                {w.name}
              </option>
            )}
          </For>
        </select>
        <select
          aria-label={es.window.filterProvider}
          onChange={(e) => setProvider(e.currentTarget.value)}
        >
          <option value="">{es.window.allProviders}</option>
          <For each={providers()}>
            {(id) => (
              <option value={id} selected={activeProvider() === id}>
                {names.name(id)}
              </option>
            )}
          </For>
        </select>
      </header>
      <div class="board-columns">
        <For each={COLUMNS}>
          {(column) => (
            <section class="board-column" data-column={column} aria-label={HEADS[column].title}>
              <h2>
                <AttentionDot attention={HEADS[column].attention} decorative />
                <span>{HEADS[column].title}</span>
                <span class="muted">{columns()[column].length}</span>
              </h2>
              <For
                each={columns()[column]}
                fallback={<p class="board-empty muted">{es.window.columnEmpty}</p>}
              >
                {(id) => <AgentCard paneId={id} providerName={names.name} />}
              </For>
            </section>
          )}
        </For>
      </div>
    </main>
  )
}
