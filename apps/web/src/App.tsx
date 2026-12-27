import { useQuery } from '@tanstack/solid-query'
import { createEffect, createMemo, Match, onCleanup, onMount, Show, Switch } from 'solid-js'
import { type AppModel, ModelProvider } from './app/model.tsx'
import { useAttentionEffects } from './attention/effects.ts'
import { CompanionProvider, createCompanionModel } from './companion/model.tsx'
import type { InfoFailure } from './daemon/info.ts'
import { es } from './i18n/es.ts'
import { paneIdsOf } from './layout/tree.ts'
import { LimitsIndicator } from './limits/LimitsIndicator.tsx'
import { useMemoryEvents } from './memory/queries.ts'
import { useSettingsEvents } from './settings/queries.ts'
import { installShortcuts } from './shortcuts/handler.ts'
import { activeTabOf } from './state/store.ts'
import { ConfirmDialog } from './ui/ConfirmDialog.tsx'
import {
  CompanionDialog,
  GoToDialog,
  HelpDialog,
  HistoryDialog,
  MemoryDialog,
  SettingsDialog,
} from './ui/lazy-dialogs.tsx'
import {
  ConnectionScreen,
  NoDaemonScreen,
  ReconnectBanner,
  SearchBar,
  Toast,
} from './ui/Overlays.tsx'
import { NotificationToggle } from './ui/parts.tsx'
import { SideColumn, type SideMode } from './ui/SideColumn.tsx'
import { Skeleton } from './ui/Skeleton.tsx'
import { Stage } from './ui/Stage.tsx'
import {
  CompanionToggle,
  HelpToggle,
  HistoryToggle,
  MemoryToggle,
  SettingsToggle,
} from './ui/StatusToggles.tsx'
import { TabBar } from './ui/TabBar.tsx'
import { createNarrow } from './ui/use-narrow.ts'
import { UpdateIndicator } from './update/UpdateIndicator.tsx'
import { useViewerHistoryTracking } from './viewer/history.ts'
import { Board } from './window/Board.tsx'
import { DetailsPanel } from './window/DetailsPanel.tsx'
import { TerminalDrawer } from './window/TerminalDrawer.tsx'
import { zoneOf } from './window/tabs.ts'
import './styles/app.css'

export type AppProps =
  | { kind: 'no-daemon'; reason: InfoFailure; onRetry: () => void }
  | { kind: 'ready'; model: AppModel }

export function App(props: { state: AppProps | undefined }) {
  return (
    <Switch>
      <Match when={props.state === undefined}>
        <Skeleton />
      </Match>
      <Match when={props.state?.kind === 'ready' && (props.state as { model: AppModel }).model}>
        {(model) => (
          <ModelProvider value={model()}>
            <Workbench model={model()} />
          </ModelProvider>
        )}
      </Match>
      <Match
        when={
          props.state?.kind === 'no-daemon' &&
          (props.state as { reason: InfoFailure; onRetry: () => void })
        }
      >
        {(p) => <NoDaemonScreen reason={p().reason} onRetry={p().onRetry} />}
      </Match>
    </Switch>
  )
}

function Workbench(props: { model: AppModel }) {
  const { store, status, sessions, agents, request, ui, settings, window: view } = props.model
  // Hasta tener el primer snapshot no hay nada que mostrar salvo el estado de la conexión.
  const everOpened = createMemo<boolean>((was) => was || status() === 'open', false)

  useAttentionEffects(props.model)
  useViewerHistoryTracking(props.model.viewerHistory, () => props.model.store.state.workspaces)
  useMemoryEvents()
  useSettingsEvents()
  const companion = createCompanionModel(props.model)
  // Ventana estrecha: la barra lateral pasa a ser un cajón. Colapsada y con mascota queda un carril; sin ella, nada.
  const narrow = createNarrow()
  createEffect(() => {
    ui.setNarrow(narrow())
    // En la ventana de agentes estrecha la lista es la pantalla de inicio; en la clásica, un cajón que empieza cerrado.
    ui.setDrawerOpen(narrow() && view.agentsWindow())
  })
  // Al ir y volver del cajón la zona principal recuerda la última pestaña que mostró cada espacio.
  createEffect(() => {
    for (const w of store.state.workspaces) {
      const tab = activeTabOf(w)
      if (tab !== undefined && zoneOf(tab) === 'stage') view.rememberStage(w.id, tab.id)
    }
  })
  const sideMode = (): SideMode =>
    narrow()
      ? view.listCovers()
        ? 'page'
        : view.agentsWindow()
          ? 'hidden'
          : 'drawer'
      : !settings.sidebarCollapsed()
        ? 'full'
        : companion.shown() === undefined
          ? 'hidden'
          : 'rail'
  onMount(() => {
    const stop = installShortcuts(props.model)
    onCleanup(stop)
  })
  onCleanup(() => {
    sessions.disposeAll()
    agents.disposeAll()
  })

  // Libera las terminales de paneles que ya no existen.
  createEffect(() => {
    const live = new Set<string>()
    for (const w of store.state.workspaces) {
      for (const t of w.tabs) for (const id of paneIdsOf(t.layout)) live.add(id)
    }
    sessions.prune(live)
    agents.prune(live)
  })

  const info = useQuery(() => ({
    queryKey: ['daemon.info', status() === 'open'],
    queryFn: () => request('daemon.info', {}),
    enabled: status() === 'open',
    staleTime: Number.POSITIVE_INFINITY,
  }))

  return (
    <Show
      when={everOpened()}
      fallback={
        <Skeleton>
          <ConnectionScreen />
        </Skeleton>
      }
    >
      <CompanionProvider value={companion}>
        <div
          class="workbench"
          data-window={settings.windowStyle()}
          data-sidebar={sideMode() === 'drawer' ? 'hidden' : sideMode()}
        >
          <SideColumn mode={sideMode()} />
          <div class="main" hidden={view.listCovers()}>
            <Show when={!view.boardShown() && !view.terminalCovers()}>
              <TabBar />
            </Show>
            <div class="stage-row" hidden={!view.stageShown()}>
              <Stage />
              <Show when={view.agentsWindow() && settings.detailsOpen()}>
                <DetailsPanel />
              </Show>
            </div>
            <Show when={view.boardShown() && !view.terminalCovers()}>
              <Board />
            </Show>
            <Show when={view.terminalShown()}>
              <TerminalDrawer />
            </Show>
            <SearchBar />
            <Show when={!view.agentsWindow()}>
              <footer class="statusbar">
                <div class="statusbar-start">
                  <span class="statusbar-name ellipsis" title={es.appName}>
                    {es.appName}
                  </span>
                  <LimitsIndicator />
                </div>
                <div class="statusbar-end">
                  <UpdateIndicator />
                  <HistoryToggle />
                  <MemoryToggle />
                  <CompanionToggle />
                  <SettingsToggle />
                  <NotificationToggle />
                  <HelpToggle />
                  <Show when={info.data}>
                    {(d) => <span class="statusbar-version muted">v{d().version}</span>}
                  </Show>
                </div>
              </footer>
            </Show>
          </div>
          <ReconnectBanner />
          {/* Diálogos diferidos: su módulo se descarga al abrirlos (o antes, en reposo o al apuntar su botón). Sin Suspense: las consultas de dentro no deben ocultar todo el diálogo mientras cargan. */}
          <Show when={ui.helpOpen()}>
            <HelpDialog />
          </Show>
          <Show when={ui.goToOpen()}>
            <GoToDialog />
          </Show>
          <Show when={ui.memoryOpen()}>
            <MemoryDialog />
          </Show>
          <Show when={ui.historyOpen()}>
            <HistoryDialog />
          </Show>
          <Show when={ui.companionOpen()}>
            <CompanionDialog />
          </Show>
          <Show when={ui.settingsOpen()}>
            <SettingsDialog />
          </Show>
          <ConfirmDialog />
          <Toast />
        </div>
      </CompanionProvider>
    </Show>
  )
}
