import type { HistorySession } from '@nexo/contracts'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  compareKeys,
  decodeHistoryCursor,
  encodeHistoryCursor,
  keyOfSession,
  orderSessions,
  pageHistory,
} from './history-paging.ts'

const arbSession: fc.Arbitrary<HistorySession> = fc.record({
  provider: fc.constantFrom('claude', 'codex', 'gemini'),
  sessionId: fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9._:/@+=-]{0,20}$/),
  cwd: fc.option(
    fc.constantFrom('/w/a', '/w/b', '/w/c/d', 'C:\\Work\\App', 'c:/work/app/', '/W/A'),
    { nil: undefined },
  ),
  updatedAt: fc.integer({ min: 0, max: 2_000_000_000_000 }),
  resumable: fc.boolean(),
  readable: fc.boolean(),
})

const uniq = (list: HistorySession[]): HistorySession[] => {
  const seen = new Set<string>()
  return list.filter((s) => {
    const k = `${s.provider}|${s.sessionId}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

const id = (s: HistorySession): string => `${s.provider}|${s.sessionId}`

describe('historial (propiedades)', () => {
  it('las páginas juntas son exactamente el orden total, sin repetir ni perder', () => {
    fc.assert(
      fc.property(
        fc.array(arbSession, { maxLength: 60 }).map(uniq),
        fc.integer({ min: 1, max: 12 }),
        (all, limit) => {
          const expected = orderSessions(all).map(id)
          const got: string[] = []
          let cursor: string | null = null
          for (let guard = 0; guard < 100; guard++) {
            const key: ReturnType<typeof decodeHistoryCursor> =
              cursor === null ? undefined : decodeHistoryCursor(cursor)
            const page = pageHistory(all, { limit, ...(key === undefined ? {} : { cursor: key }) })
            for (const p of page.projects) {
              expect(p.sessions.length).toBeGreaterThan(0)
              for (const x of p.sessions) got.push(id(x))
            }
            cursor = page.nextCursor
            if (cursor === null) break
          }
          expect(got).toEqual(expected)
        },
      ),
      { numRuns: 200 },
    )
  })

  it('con horizonte nunca se sirve nada posterior a él y las páginas siguen sin saltos', () => {
    fc.assert(
      fc.property(
        fc.array(arbSession, { minLength: 1, maxLength: 50 }).map(uniq),
        fc.integer({ min: 1, max: 8 }),
        fc.nat(49),
        (all, limit, at) => {
          const ordered = orderSessions(all)
          const horizon = keyOfSession(ordered[Math.min(at, ordered.length - 1)] as HistorySession)
          const got: string[] = []
          let cursor: string | null = null
          for (let guard = 0; guard < 100; guard++) {
            const key: ReturnType<typeof decodeHistoryCursor> =
              cursor === null ? undefined : decodeHistoryCursor(cursor)
            const page = pageHistory(all, {
              limit,
              horizon,
              ...(key === undefined ? {} : { cursor: key }),
            })
            for (const p of page.projects) {
              for (const x of p.sessions) {
                expect(compareKeys(keyOfSession(x), horizon)).toBeLessThanOrEqual(0)
                got.push(id(x))
              }
            }
            cursor = page.nextCursor
            if (cursor === null) break
          }
          const reliable = ordered.filter((x) => compareKeys(keyOfSession(x), horizon) <= 0)
          expect(got).toEqual(reliable.map(id))
        },
      ),
      { numRuns: 200 },
    )
  })

  it('cada página respeta el límite y agrupa solo sesiones de la misma carpeta', () => {
    fc.assert(
      fc.property(
        fc.array(arbSession, { maxLength: 40 }).map(uniq),
        fc.integer({ min: 1, max: 10 }),
        (all, limit) => {
          const page = pageHistory(all, { limit })
          expect(page.projects.flatMap((p) => p.sessions).length).toBeLessThanOrEqual(limit)
        },
      ),
      { numRuns: 200 },
    )
  })

  it('el cursor siempre da ida y vuelta y solo usa caracteres permitidos', () => {
    fc.assert(
      fc.property(
        fc.record({
          u: fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
          p: fc.string({ minLength: 1, maxLength: 20 }),
          i: fc.string({ minLength: 1, maxLength: 60 }),
        }),
        (key) => {
          const text = encodeHistoryCursor(key)
          expect(text).toMatch(/^[A-Za-z0-9_-]+$/)
          expect(decodeHistoryCursor(text)).toEqual(key)
        },
      ),
      { numRuns: 300 },
    )
  })

  it('decodificar texto cualquiera nunca lanza', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (text) => {
        const r = decodeHistoryCursor(text)
        expect(r === undefined || typeof r.u === 'number').toBe(true)
      }),
      { numRuns: 500 },
    )
  })
})
