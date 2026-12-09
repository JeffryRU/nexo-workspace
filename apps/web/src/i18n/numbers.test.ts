import { describe, expect, it } from 'vitest'
import { formatBytes, formatCost, formatDuration, formatNumber, formatTokens } from './numbers.ts'

const NB = '\u00a0'

describe('cifras en español', () => {
  it('números con coma decimal y punto de millares desde 10 000', () => {
    expect(formatNumber(1234)).toBe('1234')
    expect(formatNumber(12345.67)).toBe('12.345,7')
    expect(formatNumber(0.25)).toBe('0,3')
  })

  it('tokens, costo, tamaños y duraciones', () => {
    expect(formatTokens(950)).toBe('950')
    expect(formatTokens(12_345)).toBe('12,3 k')
    expect(formatTokens(2_500_000)).toBe('2,5 M')
    expect(formatCost(1.5)).toBe(`1,50${NB}$`)
    expect(formatCost(0.0042)).toBe(`0,0042${NB}$`)
    expect(formatCost(12_345.6)).toBe(`12.345,60${NB}$`)
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1,5 KiB')
    expect(formatBytes(3.2 * 1024 * 1024)).toBe('3,2 MiB')
    expect(formatBytes(1.1 * 1024 ** 3)).toBe('1,1 GiB')
    expect(formatDuration(850)).toBe('850 ms')
    expect(formatDuration(59_960)).toBe('1 min 0 s')
    expect(formatDuration(125_000)).toBe('2 min 5 s')
  })
})
