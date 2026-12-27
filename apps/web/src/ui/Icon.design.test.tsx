import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { render } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { ICON_NAMES, Icon } from './Icon.tsx'

/** Reglas de diseño de los iconos (issue #90): registro, tamaños en tokens, trazo único y botones solo-icono con nombre. */

const SRC =
  [`${process.cwd()}/src/`, `${process.cwd()}/apps/web/src/`].find((d) =>
    existsSync(`${d}ui/Icon.tsx`),
  ) ?? ''
const read = (rel: string): string => readFileSync(`${SRC}${rel}`, 'utf8')

const sources = (): { file: string; text: string }[] =>
  (readdirSync(SRC, { recursive: true }) as string[])
    .map((f) => f.replaceAll('\\', '/'))
    .filter((f) => /\.tsx$/.test(f) && !/\.test\.tsx$/.test(f))
    .map((file) => ({ file, text: read(file) }))

/** Rellenos permitidos: solo estos iconos pintan una forma sólida (el resto es trazo). */
const FILLED = new Set(['stop', 'circle-half', 'ellipsis', 'state-needs-input', 'state-done'])

describe('registro de iconos', () => {
  it('todos usan el mismo viewBox 24, trazo currentColor de 1,75 y extremos redondeados', () => {
    for (const name of ICON_NAMES) {
      const svg = render(() => <Icon name={name} />).container.querySelector('svg')
      expect(svg?.getAttribute('viewBox'), name).toBe('0 0 24 24')
      expect(svg?.getAttribute('fill'), name).toBe('none')
      expect(svg?.getAttribute('stroke'), name).toBe('currentColor')
      expect(svg?.getAttribute('stroke-width'), name).toBe('1.75')
      expect(svg?.getAttribute('stroke-linecap'), name).toBe('round')
      expect(svg?.getAttribute('stroke-linejoin'), name).toBe('round')
    }
  })

  it('las coordenadas caben en la rejilla de 24 y no llevan más de dos decimales', () => {
    for (const name of ICON_NAMES) {
      const svg = render(() => <Icon name={name} />).container.querySelector('svg')
      for (const p of svg?.querySelectorAll('path') ?? []) {
        const numbers = (p.getAttribute('d') ?? '').match(/-?\d*\.?\d+/g) ?? []
        for (const n of numbers) {
          expect(Math.abs(Number(n)), `${name}: ${n}`).toBeLessThanOrEqual(24)
          expect(n.split('.')[1]?.length ?? 0, `${name}: ${n}`).toBeLessThanOrEqual(2)
        }
      }
    }
  })

  it('solo stop, circle-half, ellipsis y los estados macizos llevan relleno, y siempre currentColor', () => {
    for (const name of ICON_NAMES) {
      const svg = render(() => <Icon name={name} />).container.querySelector('svg')
      const fills = [...(svg?.querySelectorAll('path') ?? [])]
        .map((p) => p.getAttribute('fill'))
        .filter((f) => f !== null)
      if (FILLED.has(name)) expect(fills.length, name).toBeGreaterThan(0)
      else expect(fills, name).toEqual([])
      for (const f of fills) expect(f, name).toBe('currentColor')
    }
  })

  it('los nombres son kebab-case sin repetirse', () => {
    expect(new Set(ICON_NAMES).size).toBe(ICON_NAMES.length)
    for (const name of ICON_NAMES) expect(name).toMatch(/^[a-z]+(-[a-z]+)*$/)
  })
})

describe('tamaños de icono', () => {
  const tokens = (): Record<string, number> => {
    const css = read('styles/app.css')
    return Object.fromEntries(
      [...css.matchAll(/--icon-(sm|md|lg):\s*(\d+)px/g)].map((m) => [m[1] ?? '', Number(m[2])]),
    )
  }

  it('hay un conjunto corto de tamaños en tokens, pares y crecientes (caen en píxeles enteros al centrar)', () => {
    const t = tokens()
    expect(Object.keys(t).sort()).toEqual(['lg', 'md', 'sm'])
    for (const [name, px] of Object.entries(t)) expect(px % 2, name).toBe(0)
    expect(t.sm).toBeLessThan(t.md ?? 0)
    expect(t.md).toBeLessThan(t.lg ?? 0)
  })

  it('el CSS no fija el tamaño de ningún icono en píxeles sueltos', () => {
    const css = (readdirSync(SRC, { recursive: true }) as string[])
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => f.endsWith('.css'))
    for (const f of css) {
      const text = read(f)
      for (const m of text.matchAll(/(^|\n)([^{}\n]*\.(?:icon|status-icon)[^{}\n]*)\{([^}]*)\}/g)) {
        expect(m[3], `${f}: ${m[2]}`).not.toMatch(/(^|[\s;])(width|height)\s*:\s*\d+px/)
      }
    }
  })

  it('el componente solo se usa con tamaños del conjunto', () => {
    for (const { file, text } of sources()) {
      for (const m of text.matchAll(/<Icon\b[^>]*\bsize=["{']+([^"'}]+)/g))
        expect(['sm', 'md', 'lg'], `${file}: ${m[1]}`).toContain(m[1])
    }
  })
})

describe('glifos y botones con solo icono', () => {
  it('ningún texto ni emoji hace de icono donde existe un <Icon>', () => {
    const glyphs = /[×↑⋯▸▾✓✕✔○●◐▶⏹…]/
    for (const { file, text } of sources()) {
      text.split('\n').forEach((line, i) => {
        const code = line.trim()
        if (/^(\/\/|\*|\/\*|\{\/\*)/.test(code)) return
        if (!glyphs.test(code)) return
        // «…» de «Cargando…» en textos va en es.ts, no aquí; en TSX no debe haber ninguno suelto.
        expect.soft(code, `${file}:${i + 1}`).not.toMatch(glyphs)
      })
    }
  })

  it('todo botón con solo un icono lleva aria-label y title', () => {
    let seen = 0
    for (const { file, text } of sources()) {
      for (const m of text.matchAll(/<button\b[\s\S]*?<\/button>/g)) {
        const block = m[0]
        const at = block.indexOf('<Icon')
        if (at < 0) continue
        // Con texto después del icono (`{es.history.back}`, un `<span>`) el botón ya tiene nombre visible.
        const rest = block
          .slice(at)
          .replace(/<Icon[^>]*\/>/, '')
          .replace('</button>', '')
          .trim()
        if (rest !== '') continue
        seen++
        const opening = block.slice(0, at)
        expect(opening, `${file}: ${block.slice(0, 60)}`).toMatch(/aria-label=/)
        expect(opening, `${file}: ${block.slice(0, 60)}`).toMatch(/title=/)
      }
    }
    expect(seen).toBeGreaterThan(10)
  })
})
