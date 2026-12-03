import type { HistorySession } from '@nexo/contracts'
import { describe, expect, it } from 'vitest'
import {
  decodeHistoryCursor,
  encodeHistoryCursor,
  keyOfSession,
  NO_FOLDER_NAME,
  orderSessions,
  pageHistory,
  projectDisplayName,
} from './history-paging.ts'

const s = (
  over: Partial<HistorySession> & { sessionId: string; updatedAt: number },
): HistorySession => ({
  provider: 'claude',
  resumable: true,
  readable: true,
  ...over,
})

const noControl = (v: string): boolean => !Array.from(v).some((c) => c.charCodeAt(0) < 0x20)

describe('orden y agrupado del historial', () => {
  it('ordena de la sesión más reciente a la más antigua y agrupa las consecutivas por carpeta', () => {
    const all = [
      s({ sessionId: 'a1', cwd: '/w/a', updatedAt: 10 }),
      s({ sessionId: 'b1', cwd: '/w/b', updatedAt: 50 }),
      s({ sessionId: 'a2', cwd: '/w/a', updatedAt: 100 }),
      s({ sessionId: 'a3', cwd: '/w/a', updatedAt: 90 }),
      s({ sessionId: 'n1', updatedAt: 20 }),
    ]
    const page = pageHistory(all, { limit: 10 })
    expect(page.projects.map((p) => p.name)).toEqual(['a', 'b', NO_FOLDER_NAME, 'a'])
    expect(page.projects[0]?.sessions.map((x) => x.sessionId)).toEqual(['a2', 'a3'])
    expect(page.projects[2]?.cwd).toBeNull()
    expect(page.nextCursor).toBeNull()
    expect(page.satisfied).toBe(true)
  })

  it('agrupa C:\\Work\\App y c:/work/app/ como la misma carpeta de Windows', () => {
    const page = pageHistory(
      [
        s({ sessionId: 'x', cwd: 'C:\\Work\\App', updatedAt: 2 }),
        s({ sessionId: 'y', cwd: 'c:/work/app/', updatedAt: 1 }),
      ],
      { limit: 10 },
    )
    expect(page.projects).toHaveLength(1)
  })

  it('pagina con cursor y sin repetir ni perder', () => {
    const all = Array.from({ length: 23 }, (_, i) =>
      s({ sessionId: `s${i}`, cwd: `/w/p${i % 4}`, updatedAt: 1000 + ((i * 7) % 23) }),
    )
    const seen: string[] = []
    let cursor: string | null = null
    for (let n = 0; n < 20; n++) {
      const key = cursor === null ? undefined : decodeHistoryCursor(cursor)
      const page = pageHistory(all, { limit: 5, ...(key === undefined ? {} : { cursor: key }) })
      for (const p of page.projects) for (const x of p.sessions) seen.push(x.sessionId)
      cursor = page.nextCursor
      if (cursor === null) break
    }
    expect(seen).toEqual(orderSessions(all).map((x) => x.sessionId))
    expect(new Set(seen).size).toBe(23)
  })

  it('un cursor al final del orden devuelve una página vacía', () => {
    const all = [s({ sessionId: 'a', cwd: '/w', updatedAt: 5 })]
    const page = pageHistory(all, { limit: 5, cursor: keyOfSession(all[0] as HistorySession) })
    expect(page.projects).toEqual([])
    expect(page.nextCursor).toBeNull()
  })

  it('con horizonte solo cuenta lo fiable y pide más si no alcanza', () => {
    const all = [10, 9, 8, 7, 6].map((u) => s({ sessionId: `s${u}`, updatedAt: u }))
    const horizon = keyOfSession(all[3] as HistorySession) // s7: lo anterior aún no se ha cargado
    const short = pageHistory(all, { limit: 4, horizon })
    expect(short.satisfied).toBe(false)
    expect(short.projects.flatMap((p) => p.sessions).map((x) => x.sessionId)).toEqual([
      's10',
      's9',
      's8',
      's7',
    ])
    const ok = pageHistory(all, { limit: 3, horizon })
    expect(ok.satisfied).toBe(true)
    expect(ok.nextCursor).not.toBeNull()
  })

  it('el nombre de carpeta se limpia de caracteres de control', () => {
    expect(projectDisplayName('/w/a\u0000b\nc')).toSatisfy(noControl)
    expect(projectDisplayName(null)).toBe(NO_FOLDER_NAME)
    expect(projectDisplayName('/')).toBe('/')
    expect(projectDisplayName(`/w/${'x'.repeat(2000)}`).length).toBeLessThanOrEqual(256)
  })
})

describe('cursor del historial', () => {
  it('ida y vuelta con ids de caracteres especiales', () => {
    for (const i of ['a-b_c', 'ñ/日本', 'x.y:z@1+2=', '-', '_', '%41']) {
      const key = { u: 4, p: 'codex', i }
      const text = encodeHistoryCursor(key)
      expect(text).toMatch(/^[A-Za-z0-9_-]+$/)
      expect(decodeHistoryCursor(text)).toEqual(key)
    }
  })
})
