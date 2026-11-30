import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Regresión de teclado (issue #94): un control oculto con `visibility: hidden` no recibe foco, así
 * que con Shift+Tab se salta (el botón de cerrar un espacio solo se mostraba con el foco ya dentro de su fila). Los
 * controles que aparecen al pasar el ratón se ocultan con `opacity`, que los deja en el orden de Tab.
 */

const root =
  [`${process.cwd()}/src/`, `${process.cwd()}/apps/web/src/`].find((d) =>
    existsSync(`${d}ui/Icon.tsx`),
  ) ?? ''

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return cssFiles(path)
    return name.endsWith('.css') ? [path] : []
  })
}

type Rule = { file: string; selector: string; body: string }

/** Reglas planas (sin anidar `@media`: se aplanan) de un CSS sencillo. */
function rulesOf(file: string): Rule[] {
  const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const rules: Rule[] = []
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (m[1] ?? '').trim()
    if (selector.startsWith('@')) continue
    rules.push({ file, selector, body: m[2] ?? '' })
  }
  return rules
}

const all = cssFiles(root).flatMap(rulesOf)

// Controles que se ocultan a propósito porque tampoco están en el orden de Tab (`tabindex="-1"` y `aria-hidden`).
const OUT_OF_TAB_ORDER = ['.tab-close']

describe('CSS: los controles ocultos siguen alcanzables con teclado', () => {
  it('lee las reglas de los CSS de la web', () => {
    expect(all.length).toBeGreaterThan(100)
  })

  it('ningún botón o enlace se oculta con visibility: hidden salvo los que están fuera de Tab', () => {
    // `display: none` quita el control también de la vista: no es una trampa de foco.
    const hiding = /visibility\s*:\s*hidden/
    const offenders = all
      .filter((r) => hiding.test(r.body))
      .flatMap((r) => r.selector.split(',').map((s) => ({ ...r, selector: s.trim() })))
      .filter((r) => /(^|[\s>+~.])(button|a|input|select|textarea|[\w-]*button)\b/.test(r.selector))
      .filter((r) => !OUT_OF_TAB_ORDER.some((ok) => r.selector.includes(ok)))
      // `[hidden]` y los estados de una vista que no se muestra son ocultar de verdad (no se debe enfocar).
      .filter((r) => !r.selector.includes('[hidden]'))
      .map((r) => `${r.file.split(/[\\/]/).slice(-2).join('/')}: ${r.selector}`)
    expect(offenders).toEqual([])
  })

  it('el botón de cerrar un espacio se oculta con opacity', () => {
    const rule = all.find((r) => r.selector === '.ws-row .icon-button')
    expect(rule?.body).toMatch(/opacity\s*:\s*0/)
    expect(rule?.body).not.toMatch(/visibility/)
  })

  it('el detector detecta lo que busca (una regla hostil)', () => {
    const fake = '.row .icon-button { visibility: hidden; }'
    expect(/visibility\s*:\s*hidden/.test(fake)).toBe(true)
    expect(
      /(^|[\s>+~.])(button|a|input|select|textarea|[\w-]*button)\b/.test('.row .icon-button'),
    ).toBe(true)
  })
})
