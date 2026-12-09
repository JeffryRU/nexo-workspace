import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { status } from './test-helpers.ts'
import {
  detectInvoke,
  errorMessage,
  formatDate,
  formatMegabytes,
  hasUpdate,
  progressPercent,
} from './view.ts'

describe('vista de actualizaciones', () => {
  it('hasUpdate: activada y con versión nueva o ya lista', () => {
    expect(hasUpdate(undefined)).toBe(false)
    expect(hasUpdate(status())).toBe(true)
    expect(hasUpdate(status({ available: false }))).toBe(false)
    expect(hasUpdate(status({ available: false, ready: 'relaunch' }))).toBe(true)
    expect(hasUpdate(status({ enabled: false }))).toBe(false)
  })

  it('progressPercent acota a 0..100 y sin total es indefinido', () => {
    expect(progressPercent(undefined)).toBeUndefined()
    expect(progressPercent({ phase: 'downloading', receivedBytes: 5 })).toBeUndefined()
    expect(progressPercent({ phase: 'downloading', receivedBytes: 5, totalBytes: 10 })).toBe(50)
    fc.assert(
      fc.property(fc.nat(), fc.integer({ min: 1 }), (received, total) => {
        const pct = progressPercent({
          phase: 'downloading',
          receivedBytes: received,
          totalBytes: total,
        })
        return pct !== undefined && pct >= 0 && pct <= 100 && Number.isInteger(pct)
      }),
    )
  })

  it('formatMegabytes y formatDate', () => {
    expect(formatMegabytes(1_048_576)).toBe('1,0 MB')
    expect(formatMegabytes(Number.NaN)).toBe('0,0 MB')
    expect(formatMegabytes(-5)).toBe('0,0 MB')
    expect(formatDate(undefined)).toBeUndefined()
    expect(formatDate('no es fecha')).toBeUndefined()
    expect(formatDate('2026-12-01T12:00:00Z')).toMatch(/2026/)
  })

  it('detectInvoke solo acepta una función', () => {
    const fn = async () => undefined
    expect(detectInvoke({})).toBeUndefined()
    expect(detectInvoke({ __TAURI__: null })).toBeUndefined()
    expect(detectInvoke({ __TAURI__: 'x' })).toBeUndefined()
    expect(detectInvoke({ __TAURI__: { core: { invoke: 1 } } })).toBeUndefined()
    expect(detectInvoke({ __TAURI__: { core: { invoke: fn } } })).toBe(fn)
    expect(detectInvoke({ __TAURI__: { invoke: fn } })).toBe(fn)
  })

  it('errorMessage acepta cadenas, errores y lo demás', () => {
    expect(errorMessage('fallo')).toBe('fallo')
    expect(errorMessage(new Error('otro'))).toBe('otro')
    expect(errorMessage({})).toBe('error desconocido')
    expect(errorMessage('')).toBe('error desconocido')
    expect(errorMessage('x'.repeat(2000))).toHaveLength(512)
  })
})
