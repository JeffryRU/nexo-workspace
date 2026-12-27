import type { Attention, Block } from '@nexo/contracts'
import { fireEvent, screen, within } from '@solidjs/testing-library'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bid, blocks, settle } from '../agent/test-helpers.ts'
import { mkTab, mkWorkspace, pid, snapshotOf, stubViewport } from '../test-helpers.ts'
import { agentTab, type FakeAgent, mountWindow, sid } from './test-helpers.ts'

const asking: FakeAgent = {
  attention: 'needs-input',
  session: { status: 'needs-input' },
  blocks: [blocks.user(0, 'Borra la carpeta build'), blocks.permission(1)],
}
const named = (attention: Attention, text: string, rest: Block[] = []): FakeAgent => ({
  attention,
  blocks: [blocks.user(0, text), ...rest],
})

const rows = (root: ParentNode) =>
  [...root.querySelectorAll('.agent-row')].map((r) => [
    r.querySelector('.agent-row-title')?.textContent,
    r.querySelector('.agent-row-sub')?.textContent,
  ])
const press = (init: KeyboardEventInit, target: EventTarget = document.body) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
const altShift = (key: string) => press({ key, code: `Key${key}`, altKey: true, shiftKey: true })

afterEach(() => vi.unstubAllGlobals())

describe('lista de agentes', () => {
  it('ordena por urgencia y dice de cada uno su tarea, su espacio y qué hace', async () => {
    const h = await mountWindow({
      a: { withSession: false },
      b: named('working', 'Migrar pagos', [
        blocks.action(1, { status: 'running', kind: 'edit', path: 'src/cobro.ts' }),
      ]),
      c: asking,
      d: named('error', 'Subir cobertura', [blocks.error(1)]),
    })
    expect(rows(h.container)).toEqual([
      ['Borra la carpeta build', 'tienda · Pide permiso'],
      ['Subir cobertura', 'tienda · algo falló'],
      ['Migrar pagos', 'tienda · Edita cobro.ts'],
      ['Nuevo agente', 'tienda · Sin tarea'],
    ])
    const row = screen.getByRole('button', { name: 'Migrar pagos' })
    const description = row.getAttribute('aria-describedby') ?? ''
    expect(document.getElementById(description)?.textContent).toBe(
      'Trabajando, tienda, Edita cobro.ts, Proveedor falso',
    )
  })

  it('cambia de sitio cuando un agente pide algo y al pulsarlo se abre', async () => {
    const h = await mountWindow({ a: named('idle', 'uno'), b: named('working', 'dos') })
    expect(rows(h.container).map(([t]) => t)).toEqual(['dos', 'uno'])
    h.emitAttention('a', 'needs-input', 2)
    await h.flush()
    expect(rows(h.container).map(([t]) => t)).toEqual(['uno', 'dos'])
    fireEvent.click(screen.getByRole('button', { name: 'dos' }))
    await settle()
    expect(h.client.callsOf('tab.focus').map((c) => c.params)).toEqual([{ tabId: 't-b' }])
  })

  it('sin agentes lo dice, y crear uno abre una pestaña de agente', async () => {
    const h = await mountWindow({}, { workspaces: [mkWorkspace('w1', [])] })
    expect(h.container.textContent).toContain('Aún no hay agentes.')
    fireEvent.click(screen.getAllByRole('button', { name: 'Nuevo agente' })[0] as HTMLElement)
    await settle()
    expect(h.client.callsOf('tab.create')).toHaveLength(1)
  })

  it('los espacios dicen cuántos agentes tienen y se cambian con un clic', async () => {
    const h = await mountWindow(
      { a: named('idle', 'uno') },
      {
        workspaces: [
          mkWorkspace('w1', [agentTab('a')], { name: 'tienda' }),
          mkWorkspace('w2', [], { name: 'blog' }),
        ],
      },
    )
    const list = screen.getByRole('region', { name: 'Espacios' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    fireEvent.click(within(list).getByText('blog'))
    expect(h.model.ui.activeWorkspaceId()).toBe('w2')
    expect(h.container.textContent).toContain('Este espacio no tiene agentes.')
  })
})

describe('ventana estrecha', () => {
  it('empieza por los que esperan, con el primero listo para responder, y abrir uno quita la lista', async () => {
    stubViewport(true)
    const h = await mountWindow({ a: named('working', 'dos'), b: asking })
    await settle()
    const waiting = screen.getByRole('region', { name: 'Te esperan' })
    expect(within(waiting).getByRole('article', { name: 'Borra la carpeta build' })).toBeTruthy()
    expect(rows(screen.getByRole('region', { name: 'Los demás' })).map(([t]) => t)).toEqual(['dos'])
    fireEvent.click(screen.getByRole('button', { name: 'dos' }))
    await settle()
    expect(h.container.querySelector('.agent-sidebar')).toBeNull()
    expect(h.model.window.stageShown()).toBe(true)
  })
})

describe('tablero', () => {
  const agents = () => ({
    a: asking,
    b: named('working', 'Migrar pagos'),
    c: named('idle', 'Ordenar CSS'),
  })

  it('reparte los agentes en columnas y Alt+Shift+B lo muestra y lo oculta', async () => {
    const h = await mountWindow(agents())
    altShift('B')
    const column = (name: string) => screen.getByRole('region', { name })
    expect(within(column('Te necesita')).getAllByRole('article')).toHaveLength(1)
    expect(within(column('Trabajando')).getAllByRole('article')).toHaveLength(1)
    expect(within(column('Terminado')).getByText('Ninguno')).toBeTruthy()
    expect(within(column('En reposo')).getByRole('button', { name: 'Dar una tarea' })).toBeTruthy()
    altShift('B')
    expect(h.container.querySelector('.board')).toBeNull()
  })

  it('responde al permiso exacto desde la tarjeta, sin abrir el agente', async () => {
    const h = await mountWindow(agents())
    h.client.handlers.set('agent.respond', () => ({}))
    altShift('B')
    await settle()
    const card = screen.getByRole('article', { name: 'Borra la carpeta build' })
    fireEvent.click(within(card).getByRole('button', { name: /Permitir una vez/ }))
    await settle()
    expect(h.client.callsOf('agent.respond').map((c) => c.params)).toEqual([
      { type: 'permission', sessionId: sid('a'), blockId: bid(1), optionId: 'once' },
    ])
    expect(h.model.window.boardShown()).toBe(true)
  })

  it('filtra por espacio, y un filtro cuyo espacio se cierra deja de aplicarse', async () => {
    const h = await mountWindow(
      { a: named('idle', 'uno'), b: named('idle', 'dos') },
      {
        workspaces: [
          mkWorkspace('w1', [agentTab('a')], { name: 'tienda' }),
          mkWorkspace('w2', [agentTab('b')], { name: 'blog' }),
        ],
      },
    )
    h.model.window.showView('board')
    const titles = () => screen.queryAllByRole('article').map((a) => a.getAttribute('aria-label'))
    fireEvent.change(screen.getByRole('combobox', { name: 'Espacio' }), { target: { value: 'w2' } })
    expect(titles()).toEqual(['dos'])
    h.model.store.applySnapshot(snapshotOf([mkWorkspace('w1', [agentTab('a')])], 9))
    await h.flush()
    expect(titles()).toEqual(['uno'])
  })
})

describe('cajón de la terminal', () => {
  const withTerminals = () =>
    mountWindow(
      { a: named('idle', 'uno') },
      {
        workspaces: [
          mkWorkspace(
            'w1',
            [agentTab('a'), mkTab('sh', ['s1'], { title: 'bash' }), mkTab('sh2', ['s2'])],
            { name: 'tienda' },
          ),
        ],
      },
    )

  it('las terminales no salen entre los agentes, sino en el cajón, y ocultarlo no las cierra', async () => {
    const h = await withTerminals()
    const agentTabs = screen.getByRole('tablist', { name: 'Agentes abiertos' })
    expect(within(agentTabs).getAllByRole('tab')).toHaveLength(1)
    press({ key: 'ñ', code: 'Semicolon', ctrlKey: true })
    await settle()
    const terminals = screen.getByRole('tablist', { name: 'Terminales' })
    expect(within(terminals).getAllByRole('tab')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar la terminal' }))
    expect(h.container.querySelector('.terminal-drawer')).toBeNull()
    expect(h.client.callsOf('tab.close')).toHaveLength(0)
    expect(h.client.callsOf('pane.close')).toHaveLength(0)
  })

  it('los atajos van a la zona que tiene el teclado', async () => {
    const h = await withTerminals()
    expect(h.model.window.currentTab()?.id).toBe('t-a')
    await h.model.window.openTerminal()
    expect(h.model.window.currentTab()?.id).toBe('sh')
    h.model.window.setZone('stage')
    expect(h.model.window.currentTab()?.id).toBe('t-a')
  })

  it('ampliada tapa a los agentes; volver a un agente la reduce', async () => {
    const h = await withTerminals()
    await h.model.window.openTerminal()
    fireEvent.click(screen.getByRole('button', { name: 'Ampliar la terminal' }))
    expect(h.model.window.stageShown()).toBe(false)
    await h.model.window.reveal(pid('a'))
    expect(h.model.window.stageShown()).toBe(true)
    expect(h.model.window.terminalShown()).toBe(true)
  })

  it('un aviso de una terminal abre el cajón en esa pestaña', async () => {
    const h = await withTerminals()
    await h.model.window.reveal(pid('s2'))
    expect(h.model.window.terminalShown()).toBe(true)
    expect(h.model.window.currentTab()?.id).toBe('sh2')
  })

  it('sin terminales, abrirlo crea una y deja al agente como pestaña activa', async () => {
    const h = await mountWindow({ a: named('idle', 'uno') })
    await h.model.window.openTerminal()
    expect(h.model.window.terminalShown()).toBe(true)
    expect(h.client.callsOf('tab.create')).toHaveLength(1)
    expect(h.client.callsOf('tab.focus').at(-1)?.params).toEqual({ tabId: 't-a' })
  })
})

describe('«Ir a»', () => {
  const open = async (agents: Record<string, FakeAgent>) => {
    const h = await mountWindow(agents)
    press({ key: 'k', code: 'KeyK', ctrlKey: true })
    await settle()
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: /Busca un agente/ })
    const type = (value: string) => fireEvent.input(input, { target: { value } })
    const active = () =>
      document.getElementById(input.getAttribute('aria-activedescendant') ?? '')?.textContent
    return { ...h, input, type, active }
  }

  it('se abre con Ctrl+K, se recorre con las flechas y Intro lleva al agente', async () => {
    const h = await open({ a: named('idle', 'Ordenar CSS'), b: named('idle', 'Migración') })
    expect(document.activeElement).toBe(h.input)
    expect(h.active()).toContain('Ordenar CSS')
    fireEvent.keyDown(h.input, { key: 'ArrowUp' })
    expect(h.active()).toContain('Tablero')
    h.type('migracion')
    expect(h.active()).toContain('Migración')
    fireEvent.keyDown(h.input, { key: 'Enter' })
    await settle()
    expect(h.model.ui.goToOpen()).toBe(false)
    expect(h.client.callsOf('tab.focus').at(-1)?.params).toEqual({ tabId: 't-b' })
  })

  it('lo buscado se puede llevar al historial', async () => {
    const h = await open({ a: named('idle', 'uno') })
    h.type('factura')
    fireEvent.keyDown(h.input, { key: 'Enter' })
    expect(h.model.ui.historyOpen()).toBe(true)
    expect(h.model.ui.historyQuery()).toBe('factura')
  })

  it('las acciones muestran el tablero, crean un agente o abren la terminal', async () => {
    const h = await open({ a: named('idle', 'uno') })
    h.type('tablero')
    fireEvent.click(screen.getByRole('option', { name: 'Tablero' }))
    expect(h.model.window.boardShown()).toBe(true)
    h.model.ui.setGoToOpen(true)
    fireEvent.click(screen.getByRole('option', { name: 'Nuevo agente en tienda' }))
    await settle()
    expect(h.client.callsOf('tab.create')).toHaveLength(1)
    expect(h.model.window.boardShown()).toBe(false)
    h.model.ui.setGoToOpen(true)
    fireEvent.click(screen.getByRole('option', { name: 'Abrir terminal en tienda' }))
    await settle()
    expect(h.client.callsOf('tab.create')).toHaveLength(2)
  })
})

describe('detalles del agente', () => {
  it('enseña el plan, los archivos cambiados y la sesión; un archivo se abre en el visor', async () => {
    const diff = { path: 'src/a.ts', patch: '@@ -1 +1,2 @@\n-a\n+b\n+c' }
    const h = await mountWindow({
      a: {
        blocks: [blocks.plan(0), blocks.action(1, { kind: 'edit', diff })],
        session: { cwd: '/proyecto', permissionMode: 'plan' },
      },
    })
    const panel = screen.getByRole('complementary', { name: 'Detalles' })
    expect(within(panel).getByText('Editar')).toBeTruthy()
    const file = within(panel).getByRole('button', { name: /src\/a\.ts/ })
    expect(file.textContent).toBe('src/a.ts+2−1')
    expect(panel.textContent).toContain('/proyecto')
    fireEvent.click(file)
    await settle()
    expect(h.client.callsOf('pane.split')[0]?.params).toMatchObject({
      paneId: 'a',
      kind: 'viewer',
      path: 'src/a.ts',
    })
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar los detalles' }))
    expect(screen.queryByRole('complementary', { name: 'Detalles' })).toBeNull()
  })

  it('un agente sin sesión no tiene detalles', async () => {
    await mountWindow({ a: { withSession: false } })
    expect(screen.queryByRole('complementary', { name: 'Detalles' })).toBeNull()
  })
})
