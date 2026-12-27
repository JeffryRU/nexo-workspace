import { fireEvent, screen, within } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { bid, blocks, settle } from '../agent/test-helpers.ts'
import { layoutEvent, mkTab, mkWorkspace, pid, tid, workspaceEvent } from '../test-helpers.ts'
import { agentTab, mountWindow, sid } from './test-helpers.ts'

const EVIL = '<img src=x onerror="globalThis.pwned=1">{name}\u202E'

describe('ventana de agentes con datos hostiles', () => {
  it('títulos, espacios, rutas y errores con HTML se muestran como texto en todas las vistas', async () => {
    const h = await mountWindow(
      {
        a: {
          attention: 'error',
          blocks: [
            blocks.user(0, EVIL),
            blocks.error(1, { message: EVIL }),
            blocks.action(2, { kind: 'edit', diff: { path: EVIL, patch: '@@ -1 +1 @@\n+x' } }),
          ],
        },
      },
      { workspaces: [mkWorkspace('w1', [agentTab('a', { attention: 'error' })], { name: EVIL })] },
    )
    h.model.window.showView('board')
    h.model.ui.setGoToOpen(true)
    await settle()
    expect(document.querySelectorAll('img')).toHaveLength(0)
    expect((globalThis as { pwned?: number }).pwned).toBeUndefined()
    expect(h.container.querySelector('.agent-row-title')?.textContent).toContain('<img src=x')
  })

  it('si el permiso cambia mientras se decide, la respuesta es la del que se ve y nunca la del anterior', async () => {
    const h = await mountWindow({
      a: {
        attention: 'needs-input',
        session: { status: 'needs-input' },
        blocks: [blocks.user(0, 'tarea'), blocks.permission(1, { title: 'ls' })],
      },
    })
    h.client.handlers.set('agent.respond', () => ({}))
    h.model.window.showView('board')
    await settle()
    const card = () => screen.getByRole('article', { name: 'tarea' })
    const stale = within(card()).getByRole('button', { name: /Permitir una vez/ })
    h.emitBlock('a', blocks.permission(1, { title: 'ls', state: 'cancelled' }))
    h.emitBlock('a', blocks.permission(2, { title: 'rm -rf /' }))
    await h.flush()
    expect(card().textContent).toContain('rm -rf /')
    expect(stale.isConnected).toBe(false)
    fireEvent.click(stale)
    await settle()
    expect(h.client.callsOf('agent.respond')).toHaveLength(0)
    fireEvent.click(within(card()).getByRole('button', { name: /Rechazar$/ }))
    await settle()
    expect(h.client.callsOf('agent.respond').map((c) => c.params)).toEqual([
      { type: 'permission', sessionId: sid('a'), blockId: bid(2), optionId: 'no' },
    ])
  })

  it('un agente que se cierra con el tablero y «Ir a» abiertos desaparece sin romper nada', async () => {
    const h = await mountWindow({
      a: { blocks: [blocks.user(0, 'uno')] },
      b: { blocks: [blocks.user(0, 'dos')] },
    })
    h.model.window.showView('board')
    h.model.ui.setGoToOpen(true)
    await settle()
    const input = screen.getByRole('combobox', { name: /Busca un agente/ })
    fireEvent.input(input, { target: { value: 'dos' } })
    const gone = layoutEvent('w1', null, 2, 't-b')
    h.client.emit(gone.event, gone.data, gone.seq)
    await h.flush()
    const results = screen.getByRole('listbox', { name: 'Resultados' })
    const options = within(results)
      .getAllByRole('option')
      .map((o) => o.textContent)
    expect(options).toEqual(['Buscar «dos» en el historial'])
    const active = input.getAttribute('aria-activedescendant') ?? ''
    expect(document.getElementById(active)).not.toBeNull()
    await h.model.window.reveal(pid('b'))
    expect(h.client.callsOf('tab.focus')).toHaveLength(0)
  })

  it.each(['agents', 'classic'] as const)(
    'ventana %s: al cerrar la pestaña activa no asoma otra hasta que el daemon dice cuál toca',
    async (windowStyle) => {
      const agents = { a: {}, b: {}, c: {} }
      const tabs = [agentTab('a'), agentTab('b'), agentTab('c')]
      const h = await mountWindow(agents, {
        workspaces: [mkWorkspace('w1', tabs, { activeTabId: tid('t-c') })],
        app: { settingsDefaults: { windowStyle } },
      })
      const selected = () =>
        screen.queryAllByRole('tab', { selected: true }).map((t) => t.getAttribute('id'))
      const gone = layoutEvent('w1', null, 2, 't-c')
      h.client.emit(gone.event, gone.data, gone.seq)
      expect(selected()).toEqual([])
      const next = workspaceEvent(
        mkWorkspace('w1', tabs.slice(0, 2), { activeTabId: tid('t-b') }),
        3,
      )
      h.client.emit(next.event, next.data, next.seq)
      expect(selected()).toHaveLength(1)
      expect(h.model.window.currentTab()?.id).toBe('t-b')
    },
  )

  it('un documento que no carga se puede reintentar desde su tarjeta', async () => {
    let fail = true
    const h = await mountWindow(
      { a: {} },
      {
        setup: (client) => {
          const serve = client.handlers.get('agent.snapshot')
          client.handlers.set('agent.snapshot', (p) => {
            if (fail) throw new Error('disco lleno')
            return serve?.(p)
          })
        },
      },
    )
    h.model.window.showView('board')
    await h.flush()
    const card = screen.getByRole('article', { name: 'Nuevo agente' })
    fail = false
    fireEvent.click(within(card).getByRole('button', { name: 'Reintentar' }))
    await h.flush()
    expect(within(card).queryByRole('button', { name: 'Reintentar' })).toBeNull()
  })

  it('cien agentes cambiando de estado: la lista los conserva a todos, una vez cada uno', async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `p${i}`)
    const h = await mountWindow(
      Object.fromEntries(ids.map((id) => [id, { blocks: [blocks.user(0, id)] }])),
    )
    const states = ['working', 'needs-input', 'done', 'error', 'idle'] as const
    let seq = 1
    for (let i = 0; i < 500; i++)
      h.emitAttention(`p${(i * 37) % 100}`, states[i % 5] as (typeof states)[number], ++seq)
    await h.flush()
    const shown = [...h.container.querySelectorAll('.agent-row')].map((r) =>
      r.getAttribute('data-agent-pane'),
    )
    expect(shown).toHaveLength(100)
    expect(new Set(shown)).toEqual(new Set(ids))
  })

  it('en la ventana clásica no hay tablero ni cajón, aunque se pidan', async () => {
    const h = await mountWindow(
      { a: {} },
      {
        workspaces: [mkWorkspace('w1', [agentTab('a'), mkTab('sh')])],
        app: { settingsDefaults: { windowStyle: 'classic' } },
      },
    )
    h.model.window.showView('board')
    h.model.window.toggleTerminal()
    expect(h.model.window.boardShown()).toBe(false)
    expect(h.model.window.terminalShown()).toBe(false)
    expect(h.container.querySelectorAll('[role="tab"]')).toHaveLength(2)
  })
})
