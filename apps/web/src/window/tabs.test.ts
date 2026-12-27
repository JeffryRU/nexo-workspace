import type { PaneKind, Tab } from '@nexo/contracts'
import { describe, expect, it } from 'vitest'
import { mkPane, mkTab, mkWorkspace } from '../test-helpers.ts'
import { pickTab, zoneOf } from './tabs.ts'

const tab = (id: string, ...kinds: PaneKind[]) => ({
  ...mkTab(
    id,
    kinds.map((_, i) => `${id}-${i}`),
  ),
  panes: kinds.map((kind, i) => mkPane(`${id}-${i}`, { kind })),
})

const space = (...tabs: Tab[]) => mkWorkspace('w1', tabs)

describe('zona de cada pestaña', () => {
  it('solo terminales, al cajón; con un agente o un visor, a la zona principal', () => {
    expect(zoneOf(tab('a', 'terminal', 'terminal'))).toBe('terminal')
    expect(zoneOf(tab('a', 'terminal', 'agent'))).toBe('stage')
    expect(zoneOf(tab('a', 'viewer'))).toBe('stage')
  })

  it('sin conocer sus paneles todavía no tiene zona', () => {
    expect(zoneOf({ panes: [] })).toBeUndefined()
  })
})

describe('pestaña que muestra una zona', () => {
  const w = space(
    tab('t1', 'terminal'),
    tab('t2', 'agent'),
    tab('t3', 'agent'),
    tab('t4', 'terminal'),
  )

  it('la primera candidata que sea de la zona', () => {
    expect(pickTab(w, 'stage', ['t3', 't2'])?.id).toBe('t3')
    expect(pickTab(w, 'stage', ['t1', 't3'])?.id).toBe('t3')
    expect(pickTab(w, 'terminal', [undefined, 't4'])?.id).toBe('t4')
  })

  it('sin candidata válida, la primera de la zona; sin ninguna en la zona, nada', () => {
    expect(pickTab(w, 'stage', ['cerrada', undefined])?.id).toBe('t2')
    expect(pickTab(space(tab('t1', 'terminal')), 'stage', ['t1'])).toBeUndefined()
  })
})
