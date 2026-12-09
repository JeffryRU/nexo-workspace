import { QueryClient, QueryClientProvider } from '@tanstack/solid-query'
import { createSignal } from 'solid-js'
import { render } from 'solid-js/web'
import { App, type AppProps } from './App.tsx'
import { createAppModel } from './app/model.tsx'
import { detectNotifier } from './attention/notifier.ts'
import { detectSource } from './daemon/info.ts'
import { createDaemonSession, DEFAULT_BOOT_RETRY } from './daemon/session.ts'
import { whenIdle } from './idle.ts'
import { browserStorage } from './state/settings.ts'
import { createXtermLoader } from './terminal/xterm-loader.ts'
import { preloadDialogs } from './ui/lazy-dialogs.tsx'
import { preloadPanels } from './ui/lazy-panels.tsx'

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.getElementById('root')
if (root === null) throw new Error('falta el elemento #root')

const source = detectSource(window)
const xtermLoader = createXtermLoader()
const [app, setApp] = createSignal<AppProps | undefined>()

async function load(): Promise<void> {
  const result = await source.getDaemonInfo()
  if (!result.ok) {
    setApp({ kind: 'no-daemon', reason: result.reason, onRetry: () => void load() })
    return
  }
  const session = createDaemonSession({
    info: result.info,
    source,
    queryClient,
    // El renderer DOM de xterm repinta todas las filas en cada desplazamiento, también con el panel oculto
    // (y midiendo sin layout), lo que satura el hilo principal: una terminal oculta no recibe salida hasta
    // que se muestra (el hub acota lo pendiente).
    hiddenBudget: 0,
    // Un daemon que tarda en arrancar no debe dejar al usuario ante «sin conexión»: se reintenta solo.
    bootRetry: DEFAULT_BOOT_RETRY,
  })
  setApp({
    kind: 'ready',
    model: createAppModel(session, xtermLoader, undefined, {
      notifier: detectNotifier(window as unknown as Parameters<typeof detectNotifier>[0]),
      storage: browserStorage(window),
    }),
  })
  await session.start()
}

void load()

// Lo diferido se precarga cuando el navegador queda en reposo, después del primer pintado: xterm primero (casi
// siempre hay una terminal) y luego, de uno en uno, los diálogos. Así el primer uso no se nota.
whenIdle(() => {
  xtermLoader.load().catch(() => {})
  preloadDialogs((cb) => whenIdle(cb))
  preloadPanels((cb) => whenIdle(cb))
})

// Sustituye el esqueleto estático de index.html; el componente `Skeleton` pinta lo mismo hasta tener estado.
root.replaceChildren()
render(
  () => (
    <QueryClientProvider client={queryClient}>
      <App state={app()} />
    </QueryClientProvider>
  ),
  root,
)
