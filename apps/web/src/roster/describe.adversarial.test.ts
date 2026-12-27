import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { blocks } from '../agent/test-helpers.ts'
import { agentDetail, agentTitle, changedFiles } from './describe.ts'

const titleFrom = (firstMessage: string) =>
  agentTitle({ tabTitle: '', alone: true, sessionTitle: undefined, firstMessage })

describe('resumen de un agente con datos hostiles', () => {
  it('propiedad: el título es siempre una línea corta, no vacía y sin caracteres de control ni de dirección', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 2000 }), (text) => {
        const title = titleFrom(text)
        expect(title).not.toBe('')
        expect([...title].length).toBeLessThanOrEqual(80)
        expect(title).not.toMatch(/[\p{Cc}\p{Cf}\n]/u)
      }),
    )
  })

  it('un mensaje enorme no se recorre entero', () => {
    const started = performance.now()
    expect([...titleFrom('a '.repeat(5_000_000))].length).toBeLessThanOrEqual(80)
    expect(performance.now() - started).toBeLessThan(500)
  })

  it('un título que invierte el texto (RLO) o solo tiene invisibles no engaña', () => {
    expect(titleFrom('\u202Egpj.exe')).toBe('gpj.exe')
    expect(titleFrom('\u200B\u200B\n\t')).toBe('Nuevo agente')
  })

  it('una acción con marcadores o rutas raras se muestra literal', () => {
    const doing = (over: Record<string, unknown>) =>
      agentDetail({
        attention: 'working',
        hasSession: true,
        pending: undefined,
        recent: [blocks.action(0, { status: 'running', ...over })],
        changedFiles: 0,
      })
    expect(doing({ title: '{what} $& <img src=x>' })).toBe('Ejecuta {what} $& <img src=x>')
    expect(doing({ kind: 'read', path: '///' })).toBe('Lee ///')
    expect(doing({ kind: 'read', path: 'C:\\datos\\secreto.txt' })).toBe('Lee secreto.txt')
  })

  it('un parche roto o una ruta con nombre de propiedad no rompen el recuento', () => {
    expect(changedFiles([{ path: '__proto__', patch: 'esto no es un parche' }])).toEqual([
      { path: '__proto__', added: 0, removed: 0 },
    ])
    expect(changedFiles([{ path: 'constructor', patch: '@@ -1 +1 @@\n+a' }])).toEqual([
      { path: 'constructor', added: 1, removed: 0 },
    ])
  })
})
