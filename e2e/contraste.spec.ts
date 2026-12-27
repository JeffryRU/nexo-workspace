import { mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { formatFinding, splitFindings, toFindings, WCAG_TAGS } from './accesibilidad.ts'
import { buildScene, narrow, type Scene, tab, VIEWS } from './escena.ts'
import { expect, prepare, test } from './stack.ts'

/**
 * Contraste alto (forced-colors). Con un tema de contraste de Windows, WebView2 sustituye fondos y colores por los del
 * sistema y `box-shadow` desaparece: un estado que solo se marca con sombra, fondo o color deja de verse. Esta
 * especificación emula `forced-colors: active` (con esquema oscuro y claro, porque Windows trae temas de contraste de
 * ambos) sobre las vistas de `escena.ts`, a 1280×720 y 480×360, y comprueba que cada estado sigue siendo visible con
 * un contorno o un borde reales, que las separaciones y las barras no se pintan del color del lienzo y que axe no
 * encuentra violaciones graves. `NEXO_CONTRASTE_CAPTURAS=<carpeta>` guarda una captura por vista (para mirarlas).
 */

const SIZES = [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '480x360', width: 480, height: 360 },
] as const
const SCHEMES = ['dark', 'light'] as const

const CAPTURAS = process.env.NEXO_CONTRASTE_CAPTURAS

let scene: Scene | undefined

type Probe = { problems: string[]; checked: Record<string, number> }

/** Lo que se mide dentro de la página: todo con `getComputedStyle`, sin mirar el CSS. */
async function probe(app: Page, focusAfterTab: boolean): Promise<Probe> {
  if (focusAfterTab) await app.keyboard.press('Tab')
  return app.evaluate(() => {
    const problems: string[] = []
    const checked: Record<string, number> = {}
    const count = (k: string) => {
      checked[k] = (checked[k] ?? 0) + 1
    }
    const canvas = getComputedStyle(document.body).backgroundColor
    const transparent = (c: string) => c === 'transparent' || /^rgba\(.*,\s*0\)$/.test(c)
    const shown = (c: string) => !transparent(c) && c !== canvas
    const visible = (v: string) => v !== 'none' && v !== 'hidden'
    const ring = (el: Element) => {
      const s = getComputedStyle(el)
      const outline =
        visible(s.outlineStyle) &&
        Number.parseFloat(s.outlineWidth) >= 1 &&
        !transparent(s.outlineColor)
      const border = ['Top', 'Right', 'Bottom', 'Left'].some((side) => {
        const get = (p: string) => s.getPropertyValue(`border-${side.toLowerCase()}-${p}`)
        return (
          visible(get('style')) &&
          Number.parseFloat(get('width')) >= 1 &&
          !transparent(get('color'))
        )
      })
      return outline || border
    }
    const name = (el: Element) =>
      `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`
    const on = (el: Element | null) => el !== null && el.getClientRects().length > 0

    if (!matchMedia('(forced-colors: active)').matches)
      problems.push('forced-colors no está activo')

    // Panel con foco: contorno o borde propios (antes, solo `box-shadow: inset`).
    for (const el of document.querySelectorAll('.tab-panel:not([hidden]) .pane.focused')) {
      count('panel-enfocado')
      if (!ring(el)) problems.push(`panel enfocado sin contorno ni borde: ${name(el)}`)
    }
    for (const el of document.querySelectorAll('.pane.swap-source')) {
      count('panel-origen')
      if (!ring(el)) problems.push(`panel de intercambio sin contorno ni borde: ${name(el)}`)
    }
    // Pestaña activa: borde inferior visible, y distinta de las demás (fondo o borde).
    const selected = document.querySelector('.tab-wrap.selected')
    if (on(selected) && selected !== null) {
      count('pestana-activa')
      if (!ring(selected)) problems.push('pestaña activa sin contorno ni borde')
      const other = document.querySelector('.tab-wrap:not(.selected)')
      if (other !== null) {
        const a = getComputedStyle(selected)
        const b = getComputedStyle(other)
        const same =
          a.backgroundColor === b.backgroundColor &&
          a.borderBottomColor === b.borderBottomColor &&
          a.borderBottomStyle === b.borderBottomStyle
        if (same) problems.push('la pestaña activa se ve igual que las demás')
      }
    }
    // Pestañas con atención: se distinguen de una pestaña normal (borde distinto).
    const plain = document.querySelector('.tab-wrap:not(.selected):not([data-attention])')
    for (const el of document.querySelectorAll('.tab-wrap[data-attention]:not(.selected)')) {
      if (plain === null || !on(el)) continue
      count('pestana-atencion')
      const a = getComputedStyle(el)
      const b = getComputedStyle(plain)
      if (
        a.borderBottomColor === b.borderBottomColor &&
        a.borderBottomStyle === b.borderBottomStyle
      )
        problems.push(`pestaña con atención ${el.getAttribute('data-attention')} sin distinguirse`)
    }
    // Elemento con foco por teclado.
    const active = document.activeElement
    if (
      active !== null &&
      active !== document.body &&
      !active.classList.contains('xterm-helper-textarea') &&
      active.matches(':focus-visible')
    ) {
      count('foco')
      if (!ring(active)) problems.push(`foco sin contorno ni borde: ${name(active)}`)
    }
    // Fila activa de la barra lateral y botones activos: fondo propio o contorno.
    for (const el of document.querySelectorAll('.tab-row.active, .icon-button.active')) {
      if (!on(el)) continue
      count('seleccion')
      if (!shown(getComputedStyle(el).backgroundColor) && !ring(el))
        problems.push(`selección sin fondo ni contorno: ${name(el)}`)
    }
    // Separaciones y barras: no pueden pintarse del color del lienzo.
    for (const el of document.querySelectorAll('.divider, .statusbar-sep')) {
      if (!on(el)) continue
      count('separador')
      if (!shown(getComputedStyle(el).backgroundColor) && !ring(el))
        problems.push(`separador invisible: ${name(el)}`)
    }
    for (const el of document.querySelectorAll('.limits-bar-fill')) {
      if (!on(el)) continue
      count('barra-limites')
      if (!shown(getComputedStyle(el).backgroundColor))
        problems.push('relleno de la barra de límites del color del lienzo')
      const track = el.parentElement
      if (track !== null && !ring(track)) problems.push('barra de límites sin borde ni contorno')
    }
    // Iconos de estado: pintados de un color que se ve y con una silueta distinta para cada estado.
    const outlines = new Map<string, string>()
    for (const el of document.querySelectorAll('.attention-dot')) {
      if (!on(el)) continue
      count('punto-atencion')
      const state = el.getAttribute('data-attention') ?? ''
      const icon = el.querySelector('svg')
      const size = icon?.getBoundingClientRect().width ?? 0
      if (icon === null || size < 12 || !shown(getComputedStyle(icon).stroke))
        problems.push(`icono de estado invisible (${state})`)
      const outline = [...el.querySelectorAll('path')].map((p) => p.getAttribute('d')).join()
      const twin = outlines.get(outline)
      if (twin !== undefined && twin !== state)
        problems.push(`«${state}» y «${twin}» tienen el mismo icono de estado`)
      outlines.set(outline, state)
    }
    for (const el of document.querySelectorAll('.attention-count')) {
      if (!on(el)) continue
      count('contador-atencion')
      if (!ring(el)) problems.push('contador de atención sin borde ni contorno')
    }
    // Cabecera de panel con atención: borde inferior propio.
    const urgent =
      '.pane[data-attention="needs-input"] .pane-header, .pane[data-attention="error"] .pane-header'
    for (const el of document.querySelectorAll(urgent)) {
      if (!on(el)) continue
      count('cabecera-atencion')
      if (!ring(el)) problems.push('cabecera de panel con atención sin borde ni contorno')
    }
    return { problems, checked }
  })
}

test.describe('contraste alto: forced-colors (WebView2 con tema de contraste de Windows)', () => {
  test.beforeAll(async () => {
    scene = await buildScene()
  })
  test.afterAll(async () => {
    if (scene === undefined) return
    await scene.stack.dispose()
    rmSync(scene.tmp, { recursive: true, force: true })
  })

  for (const scheme of SCHEMES) {
    for (const size of SIZES) {
      test(`${scheme}, ${size.name}: estados visibles y axe sin violaciones graves`, async ({
        browser,
      }) => {
        if (scene === undefined) throw new Error('sin escena')
        const context = await browser.newContext({
          viewport: { width: size.width, height: size.height },
          colorScheme: scheme,
          forcedColors: 'active',
        })
        const app = await context.newPage()
        await prepare(app)
        const problems: string[] = []
        const totals: Record<string, number> = {}
        const findings = []
        // axe es lo lento: una vez por esquema (oscuro en ventana ancha, claro en la mínima); las mediciones, siempre.
        const withAxe = (scheme === 'dark') === (size.width === 1280)
        try {
          await app.goto(scene.stack.url())
          await expect(tab(app, 'base')).toBeAttached()
          for (const view of VIEWS) {
            if (view.only === 'narrow' && !narrow(app)) continue
            if (view.only === 'wide' && narrow(app)) continue
            await view.enter(app)
            await app.waitForTimeout(300)
            const result = await probe(app, view.name !== 'busqueda-terminal')
            for (const p of result.problems) problems.push(`${view.name}: ${p}`)
            for (const [k, n] of Object.entries(result.checked)) totals[k] = (totals[k] ?? 0) + n
            if (withAxe) {
              const axe = await new AxeBuilder({ page: app })
                .withTags([...WCAG_TAGS])
                // `color-contrast` lee los colores del autor (#d7dae0 sobre el lienzo claro), no los del sistema que se
                // pintan: con forced-colors da falsos positivos y los colores los garantiza el tema de Windows. El
                // contraste de los tokens ya lo vigila accesibilidad.spec.ts.
                .disableRules(['color-contrast'])
                .analyze()
              findings.push(...toFindings(view.name, axe.violations))
            }
            if (CAPTURAS !== undefined) {
              mkdirSync(resolve(CAPTURAS), { recursive: true })
              await app.screenshot({
                path: join(resolve(CAPTURAS), `${scheme}-${size.name}__${view.name}.png`),
              })
            }
            await view.leave?.(app)
          }
        } finally {
          await context.close()
        }
        console.log(`CONTRASTE ${scheme} ${size.name} ${JSON.stringify(totals)}`)
        // Que las comprobaciones no sean vacías: la escena trae estos estados.
        for (const key of ['panel-enfocado', 'pestana-activa', 'foco', 'separador'])
          expect(totals[key] ?? 0, `comprobaciones de ${key}`).toBeGreaterThan(0)
        expect([...new Set(problems)]).toEqual([])
        expect(splitFindings(findings).blocking.map((f) => formatFinding(f))).toEqual([])
      })
    }
  }
})
