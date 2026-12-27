import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { blocks } from '../agent/test-helpers.ts'
import {
  agentDetail,
  agentTitle,
  changedFiles,
  diffOf,
  formatAgo,
  isDefaultTabTitle,
  pendingBlock,
  sessionAge,
} from './describe.ts'

const title = (over: Partial<Parameters<typeof agentTitle>[0]> = {}) =>
  agentTitle({
    tabTitle: 'Pestaña 1',
    alone: true,
    sessionTitle: undefined,
    firstMessage: undefined,
    ...over,
  })

const detail = (over: Partial<Parameters<typeof agentDetail>[0]> = {}) =>
  agentDetail({
    attention: 'idle',
    hasSession: true,
    pending: undefined,
    recent: [],
    changedFiles: 0,
    ...over,
  })

const patch = (added: number, removed: number) =>
  `@@ -1,${removed} +1,${added} @@\n${'-a\n'.repeat(removed)}${'+b\n'.repeat(added)}`

describe('título de un agente', () => {
  it('manda el nombre que puso el usuario, luego la sesión, el primer mensaje y «Nuevo agente»', () => {
    const all = { sessionTitle: 'De la sesión', firstMessage: 'Arregla esto' }
    expect(title({ ...all, tabTitle: 'Pagos' })).toBe('Pagos')
    expect(title(all)).toBe('De la sesión')
    expect(title({ firstMessage: 'Arregla esto' })).toBe('Arregla esto')
    expect(title()).toBe('Nuevo agente')
  })

  it('con dos agentes en la pestaña su nombre no sirve para distinguirlos', () => {
    expect(title({ tabTitle: 'Pagos', alone: false, firstMessage: 'uno' })).toBe('uno')
  })

  it('reconoce el título que pone el daemon', () => {
    expect(isDefaultTabTitle('Pestaña 12')).toBe(true)
    expect(isDefaultTabTitle('')).toBe(true)
    expect(isDefaultTabTitle('Pestaña 12 bis')).toBe(false)
    expect(isDefaultTabTitle('Pagos')).toBe(false)
  })
})

describe('qué hace un agente', () => {
  it('dice lo que espera: un permiso, una pregunta o solo que necesita algo', () => {
    const permission = pendingBlock(blocks.permission(0))
    const question = pendingBlock(blocks.question(0))
    expect(detail({ attention: 'needs-input', pending: permission })).toBe('Pide permiso')
    expect(detail({ attention: 'needs-input', pending: question })).toBe('Pregunta')
    expect(detail({ attention: 'needs-input' })).toBe('Necesita tu respuesta')
  })

  it('trabajando: la acción en curso, con el nombre del archivo y no su ruta', () => {
    const running = blocks.action(1, {
      kind: 'edit',
      status: 'running',
      title: 'Editar',
      path: 'src/pagos/cobro.ts',
    })
    expect(detail({ attention: 'working', recent: [blocks.text(2), running] })).toBe(
      'Edita cobro.ts',
    )
    expect(
      detail({ attention: 'working', recent: [blocks.action(1, { status: 'running' })] }),
    ).toBe('Ejecuta ls -la')
    // Una acción que ya acabó no es lo que hace ahora.
    expect(detail({ attention: 'working', recent: [blocks.action(1)] })).toBe('Trabajando')
  })

  it('con error, el mensaje; terminado, cuántos archivos cambió; en reposo, si tiene tarea', () => {
    expect(detail({ attention: 'error', recent: [blocks.error(1)] })).toBe('algo falló')
    expect(detail({ attention: 'error' })).toBe('Con error')
    expect(detail({ attention: 'done' })).toBe('Terminado')
    expect(detail({ attention: 'done', changedFiles: 1 })).toBe('1 archivo')
    expect(detail({ attention: 'done', changedFiles: 3 })).toBe('3 archivos')
    expect(detail()).toBe('En reposo')
    expect(detail({ hasSession: false })).toBe('Sin tarea')
  })

  it('solo se responde a lo que sigue pendiente', () => {
    expect(pendingBlock(undefined)).toBeUndefined()
    expect(pendingBlock(blocks.text(0))).toBeUndefined()
    expect(pendingBlock(blocks.permission(0, { state: 'accepted' }))).toBeUndefined()
    expect(pendingBlock(blocks.permission(0))?.type).toBe('permission')
  })
})

describe('archivos cambiados', () => {
  it('suma las ediciones de un archivo y conserva el orden en que se tocaron', () => {
    expect(
      changedFiles([
        { path: 'b.ts', patch: patch(2, 1) },
        undefined,
        { path: 'a.ts', patch: patch(1, 0) },
        { path: 'b.ts', patch: patch(3, 4) },
      ]),
    ).toEqual([
      { path: 'b.ts', added: 5, removed: 5 },
      { path: 'a.ts', added: 1, removed: 0 },
    ])
  })

  it('solo cuenta las ediciones que terminaron bien', () => {
    const diff = { path: 'a', patch: patch(1, 1) }
    expect(diffOf(blocks.action(0, { kind: 'edit', diff }))).toEqual(diff)
    expect(diffOf(blocks.action(0, { kind: 'edit', status: 'error', diff }))).toBeUndefined()
    expect(diffOf(blocks.action(0, { kind: 'edit', status: 'running', diff }))).toBeUndefined()
    expect(diffOf(blocks.text(0))).toBeUndefined()
    expect(diffOf(undefined)).toBeUndefined()
  })
})

describe('tiempos', () => {
  it('ahora, minutos, horas y días', () => {
    const min = 60_000
    expect(formatAgo(0, 59_999)).toBe('ahora')
    expect(formatAgo(0, 2 * min)).toBe('2 min')
    expect(formatAgo(0, 59 * min)).toBe('59 min')
    expect(formatAgo(0, 60 * min)).toBe('1 h')
    expect(formatAgo(0, 24 * 60 * min)).toBe('1 d')
  })

  it('la duración de una sesión es como poco de un minuto', () => {
    expect(sessionAge({ createdAt: 5, updatedAt: 5 })).toBe('1 min')
    expect(sessionAge({ createdAt: 0, updatedAt: 3 * 3_600_000 })).toBe('3 h')
  })

  it('propiedad: nunca muestra números negativos, NaN ni infinitos', () => {
    fc.assert(
      fc.property(fc.double(), fc.double(), (from, now) => {
        expect(formatAgo(from, now)).toMatch(/^(ahora|\d[\d.e+]* (min|h|d))$/)
      }),
    )
  })
})
