import { fireEvent, render, waitFor } from '@solidjs/testing-library'
import { QueryClient, QueryClientProvider } from '@tanstack/solid-query'
import { describe, expect, it, vi } from 'vitest'
import { App } from '../App.tsx'
import { createAppModel } from '../app/model.tsx'
import { createDaemonSession } from '../daemon/session.ts'
import { es } from '../i18n/es.ts'
import { createXtermLoader } from '../terminal/xterm-loader.ts'
import { info, mountApp } from '../test-app.tsx'
import {
  FakeClient,
  FakeXterm,
  manualFrames,
  mkTab,
  mkWorkspace,
  snapshotOf,
} from '../test-helpers.ts'
import { DIALOG_NAMES, preload, preloadDialogs } from './lazy-dialogs.tsx'
import { AgentPanel, loadPanels, Markdown, preloadPanels } from './lazy-panels.tsx'

const tick = () => new Promise((r) => setTimeout(r, 0))

/** Como `mountApp`, pero con un cargador de xterm que controla la prueba. */
async function mountWithLoader(importer: Parameters<typeof createXtermLoader>[0]) {
  const client = new FakeClient()
  client.snapshot = snapshotOf([mkWorkspace('w1', [mkTab('t1', ['p1'])])])
  const frames = manualFrames()
  const created: FakeXterm[] = []
  const loader = createXtermLoader(importer)
  const session = createDaemonSession({ info, makeClient: () => client, frame: frames.frame })
  const model = createAppModel(session, loader, frames.frame, {
    webglDelayMs: 0,
    settingsDefaults: { windowStyle: 'classic' },
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(() => (
    <QueryClientProvider client={queryClient}>
      <App state={{ kind: 'ready', model }} />
    </QueryClientProvider>
  ))
  await session.start()
  return { ...view, loader, created, model, client }
}

describe('xterm diferido', () => {
  it('la primera terminal visible dispara la carga y se crea al llegar el módulo, no antes', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((r) => {
      release = r
    })
    const created: FakeXterm[] = []
    const importer = vi.fn(async () => {
      await gate
      return {
        createXtermHandle: () => {
          const x = new FakeXterm()
          created.push(x)
          return x
        },
      }
    })
    const view = await mountWithLoader(importer)
    await tick()
    expect(importer).toHaveBeenCalledTimes(1)
    expect(created).toHaveLength(0)
    expect(view.model.sessions.get('p1')).toBeUndefined()
    release?.()
    await waitFor(() => expect(created).toHaveLength(1))
    expect(view.model.sessions.get('p1')).toBeDefined()
    // Sigue habiendo una sola carga aunque haya más re-renderizados.
    expect(importer).toHaveBeenCalledTimes(1)
  })

  it('si el módulo no llega, la terminal avisa y no rompe el resto de la interfaz', async () => {
    const view = await mountWithLoader(async () => {
      throw new Error('sin red')
    })
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain(es.pane.loadFailed))
    expect(view.container.querySelector('.tabbar')).not.toBeNull()
  })
})

describe('diálogos diferidos', () => {
  it('no se montan hasta abrirlos y se abren aunque su módulo aún no esté descargado', async () => {
    const { container, getByRole, findByRole } = await mountApp(snapshotOf([]))
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    fireEvent.click(getByRole('button', { name: es.help.open }))
    expect(await findByRole('dialog', { name: es.help.title })).toBeTruthy()
  })

  it('apuntar al botón precarga su módulo (el primer uso no espera a la red)', async () => {
    const { getByRole, findByRole } = await mountApp(snapshotOf([]))
    const button = getByRole('button', { name: es.help.open })
    fireEvent.pointerEnter(button)
    fireEvent.focus(button)
    fireEvent.click(button)
    expect(await findByRole('dialog', { name: es.help.title })).toBeTruthy()
  })

  it('preloadDialogs recorre todos los diálogos de uno en uno cediendo el hilo entre cada uno', async () => {
    const turns: (() => void)[] = []
    preloadDialogs((cb) => turns.push(cb))
    // Hasta que se cede el hilo por primera vez no se pide nada.
    expect(turns).toHaveLength(1)
    let steps = 0
    while (turns.length > 0 && steps < 20) {
      turns.shift()?.()
      steps++
      await tick()
    }
    // Un paso por diálogo más el que comprueba que la cola está vacía.
    expect(steps).toBe(DIALOG_NAMES.length + 1)
  })

  it('precargar el mismo diálogo varias veces no lanza', () => {
    expect(() => {
      for (const name of DIALOG_NAMES) {
        preload(name)
        preload(name)
      }
    }).not.toThrow()
  })
})

describe('panel de agente y Markdown diferidos', () => {
  it('preloadPanels no pide nada hasta que se cede el hilo', async () => {
    const turns: (() => void)[] = []
    preloadPanels((cb) => turns.push(cb))
    expect(turns).toHaveLength(1)
    turns.shift()?.()
    await expect(loadPanels()).resolves.toBeDefined()
  })

  it('una vez descargados, el Markdown diferido se monta en el acto y precargar de nuevo no lanza', async () => {
    await loadPanels()
    expect(() => {
      AgentPanel.preload()
      Markdown.preload()
      preloadPanels((cb) => cb())
    }).not.toThrow()
    const view = render(() => <Markdown text={'# Hola\n\n- [x] hecho'} />)
    expect(view.container.textContent).toContain('Hola')
    expect(view.container.querySelector('input[type="checkbox"]')).not.toBeNull()
  })
})
