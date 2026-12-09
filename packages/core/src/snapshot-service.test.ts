import { methods } from '@nexo/contracts'
import { bootHarness, createHarness } from '@nexo/testkit'
import { describe, expect, it } from 'vitest'
import { SnapshotService } from './snapshot-service.ts'

describe('SnapshotService', () => {
  it('daemon.info valida con el esquema y fija el protocolo 1', () => {
    const h = createHarness()
    const info = h.snapshot.daemonInfo()
    expect(methods['daemon.info'].result.parse(info)).toEqual(info)
    expect(info).toEqual({
      version: '0.0.0-test',
      protocol: 1,
      pid: 1,
      startedAt: '2026-01-01T00:00:00.000Z',
    })
  })

  it('snapshot incluye el seq actual y el estado completo, y valida', async () => {
    const t = await bootHarness()
    await t.spawn()
    const snap = t.snapshot.snapshot()
    expect(methods.snapshot.result.parse(snap)).toBeDefined()
    expect(snap.seq).toBe(t.bus.events.length)
    expect(snap.workspaces[0]?.tabs[0]?.panes[0]?.terminalId).toBeDefined()
  })

  it('lleva las terminales que ya terminaron (para quien recarga o se reconecta tras terminal.exit)', async () => {
    const t = await bootHarness()
    const { terminalId, proc } = await t.spawn()
    expect(t.snapshot.snapshot().exits).toEqual([])
    proc.exit({ exitCode: 7 })
    const snap = t.snapshot.snapshot()
    expect(methods.snapshot.result.parse(snap)).toBeDefined()
    expect(snap.exits).toEqual([{ terminalId, exitCode: 7, signal: null }])
    // Al cerrar el panel la terminal se olvida y deja de aparecer.
    t.terminals.closePane(t.paneId)
    expect(t.snapshot.snapshot().exits).toEqual([])
  })

  it('una señal larga o un código no entero no invalidan el snapshot', async () => {
    const t = await bootHarness()
    const { terminalId, proc } = await t.spawn()
    proc.exit({ exitCode: 1.5 as number, signal: 'S'.repeat(500) })
    const snap = t.snapshot.snapshot()
    expect(methods.snapshot.result.parse(snap)).toBeDefined()
    expect(snap.exits).toEqual([{ terminalId, exitCode: null, signal: 'S'.repeat(32) }])
  })

  it('sin fuente de seq devuelve 0', () => {
    const h = createHarness()
    const s = new SnapshotService({
      layout: h.layout,
      identity: { version: '1', pid: 2, startedAt: 'x' },
    })
    expect(s.snapshot()).toEqual({ seq: 0, workspaces: [] })
  })
})
