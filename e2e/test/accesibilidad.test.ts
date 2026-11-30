import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  contrastRatio,
  formatFinding,
  formatReport,
  impactOf,
  over,
  parseColor,
  rootTokens,
  splitFindings,
  toFindings,
  tokenColor,
} from '../accesibilidad.ts'

const violation = (
  id: string,
  impact: string | null | undefined,
  targets: unknown[][] = [['#a']],
) => ({
  id,
  impact,
  help: `ayuda ${id}`,
  nodes: targets.map((target) => ({ target })),
})

describe('hallazgos de axe (issue #94)', () => {
  it('serious y critical bloquean; moderate y minor solo van al informe', () => {
    const f = toFindings('vista', [
      violation('a', 'critical'),
      violation('b', 'serious'),
      violation('c', 'moderate'),
      violation('d', 'minor'),
    ])
    const { blocking, report } = splitFindings(f)
    expect(blocking.map((x) => x.rule)).toEqual(['a', 'b'])
    expect(report.map((x) => x.rule)).toEqual(['c', 'd'])
  })

  it('un impacto ausente, nulo o desconocido cuenta como serious (nunca se esconde)', () => {
    for (const v of [undefined, null, '', 'catastrophic', 'SERIOUS', '__proto__']) {
      expect(impactOf(v)).toBe('serious')
    }
    expect(splitFindings(toFindings('v', [violation('x', undefined)])).blocking).toHaveLength(1)
  })

  it('aplana los selectores de iframes y sombras', () => {
    const [f] = toFindings('v', [violation('x', 'minor', [['iframe', '.dentro'], ['#solo']])])
    expect(f?.targets).toEqual(['iframe >> .dentro', '#solo'])
  })

  it('el mensaje limita los nodos mostrados aunque haya miles', () => {
    const targets = Array.from({ length: 5000 }, (_, i) => [`#n${i}`])
    const [f] = toFindings('v', [violation('x', 'serious', targets)])
    const line = formatFinding(f as NonNullable<typeof f>)
    expect(line).toContain('(+4996)')
    expect(line.length).toBeLessThan(300)
  })

  it('sin violaciones: listas vacías e informe vacío', () => {
    expect(splitFindings(toFindings('v', []))).toEqual({ blocking: [], report: [] })
    expect(formatReport([])).toBe('')
  })

  it('el informe no repite líneas y sale ordenado', () => {
    const f = toFindings('v', [
      violation('z', 'minor'),
      violation('a', 'minor'),
      violation('a', 'minor'),
    ])
    expect(formatReport(f).split('\n')).toHaveLength(2)
    expect(formatReport(f).startsWith('minor\ta')).toBe(true)
  })
})

describe('colores y contraste', () => {
  it('analiza hex, rgb con espacios o comas y alfa', () => {
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
    expect(parseColor('#15181D')).toEqual({ r: 21, g: 24, b: 29, a: 1 })
    expect(parseColor('rgb(171 178 191 / 0.1)')).toEqual({ r: 171, g: 178, b: 191, a: 0.1 })
    expect(parseColor('rgba(1, 2, 3, 50%)')).toEqual({ r: 1, g: 2, b: 3, a: 0.5 })
  })

  it('rechaza entradas hostiles o fuera de rango', () => {
    for (const bad of [
      '',
      'red',
      '#12',
      '#gggggg',
      'rgb(300 0 0)',
      'rgb(1 2 3 / 2)',
      'rgb(-1 0 0)',
      'rgb(1 2)',
      'x'.repeat(10_000),
    ])
      expect(parseColor(bad)).toBeNull()
  })

  it('blanco sobre negro es 21:1 y un color sobre sí mismo 1:1', () => {
    const w = parseColor('#fff')
    const k = parseColor('#000')
    if (w === null || k === null) throw new Error('color')
    expect(contrastRatio(w, k)).toBeCloseTo(21, 5)
    expect(contrastRatio(k, w)).toBeCloseTo(21, 5)
    expect(contrastRatio(w, w)).toBe(1)
  })

  it('compone el alfa sobre el fondo', () => {
    const bg = { r: 0, g: 0, b: 0, a: 1 }
    expect(over({ r: 255, g: 255, b: 255, a: 0.5 }, bg)).toEqual({
      r: 127.5,
      g: 127.5,
      b: 127.5,
      a: 1,
    })
    expect(over({ r: 9, g: 9, b: 9, a: 0 }, bg)).toEqual({ r: 0, g: 0, b: 0, a: 1 })
  })

  it('resuelve var() encadenadas y corta los ciclos', () => {
    const t = new Map([
      ['--a', 'var(--b)'],
      ['--b', '#000'],
      ['--x', 'var(--y)'],
      ['--y', 'var(--x)'],
    ])
    expect(tokenColor(t, '--a')).toEqual({ r: 0, g: 0, b: 0, a: 1 })
    expect(tokenColor(t, '--x')).toBeNull()
    expect(tokenColor(t, '--nada')).toBeNull()
  })
})

// Regresión del diseño: los textos y los anillos de foco de los tokens cumplen WCAG AA (issue #94).
const css = readFileSync(
  fileURLToPath(new URL('../../apps/web/src/styles/app.css', import.meta.url)),
  'utf8',
)
const tokens = rootTokens(css)
const color = (name: string) => {
  const c = tokenColor(tokens, name)
  if (c === null) throw new Error(`token ${name} sin color`)
  return c
}

describe('tokens de color de app.css', () => {
  const surfaces = ['--bg', '--bg-sunken', '--bg-elevated']
  const layered = (surface: string, layer: string) => over(color(layer), color(surface))

  it('encuentra los tokens del bloque :root', () => {
    expect(tokens.get('--bg')).toBeDefined()
    expect(tokens.size).toBeGreaterThan(20)
  })

  for (const surface of surfaces) {
    for (const fg of [
      '--fg',
      '--fg-strong',
      '--fg-muted',
      '--accent',
      '--ok',
      '--warn',
      '--danger',
    ]) {
      it(`${fg} sobre ${surface}: contraste de texto de al menos 4,5:1`, () => {
        expect(contrastRatio(color(fg), color(surface))).toBeGreaterThanOrEqual(4.5)
      })
    }
    it(`el anillo de foco sobre ${surface}: al menos 3:1`, () => {
      expect(contrastRatio(color('--focus-ring'), color(surface))).toBeGreaterThanOrEqual(3)
    })
  }

  it('el texto atenuado sigue legible sobre el fondo con hover y activo', () => {
    for (const layer of ['--bg-hover', '--bg-active']) {
      for (const surface of surfaces)
        expect(contrastRatio(color('--fg-muted'), layered(surface, layer))).toBeGreaterThanOrEqual(
          4.5,
        )
    }
  })
})
