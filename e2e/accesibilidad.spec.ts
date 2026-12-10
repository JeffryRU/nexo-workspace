import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import type { Browser, Page } from '@playwright/test'
import {
  contrastRatio,
  type Finding,
  formatFinding,
  formatReport,
  over,
  parseColor,
  splitFindings,
  toFindings,
  WCAG_TAGS,
} from './accesibilidad.ts'
import { buildScene, dialog, narrow, type Scene, tab, VIEWS } from './escena.ts'
import { expect, test } from './stack.ts'

/**
 * Auditoría de accesibilidad (issue #94) sobre la escena de `equipos.spec.ts` (#85):
 * 1. axe (WCAG 2.1 A y AA) en cada vista y estado, a 1280×720 y en el cajón (683×728). `serious` y `critical`
 *    fallan; `moderate` y `minor` quedan en un informe adjunto al resultado.
 * 2. Estructura de landmarks.
 * 3. Recorrido de teclado: Tab y Shift+Tab sin trampas, foco visible, orden lógico, diálogos que atrapan el foco y
 *    lo devuelven, y los atajos de la ayuda.
 * 4. `prefers-reduced-motion`: sin animaciones ni transiciones.
 */

const SIZES = [
  { name: '1280x720', width: 1280, height: 720 },
  { name: 'cajon-683x728', width: 683, height: 728 },
] as const

// NEXO_A11Y_CAPTURAS=<carpeta>: guarda una captura por vista y tamaño (para comparar antes y después de un cambio).
const CAPTURAS = process.env.NEXO_A11Y_CAPTURAS

let scene: Scene | undefined

async function open(browser: Browser, size: { width: number; height: number }, reduced = false) {
  if (scene === undefined) throw new Error('sin escena')
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  })
  const app = await context.newPage()
  await app.addInitScript(() => {
    globalThis.__NEXO_E2E__ = true
  })
  await app.goto(scene.stack.url())
  await expect(tab(app, 'base')).toBeAttached()
  return { app, context }
}

async function scan(app: Page, view: string): Promise<Finding[]> {
  // Sin exclusiones: axe analiza toda la página, también el DOM de xterm.
  const result = await new AxeBuilder({ page: app }).withTags([...WCAG_TAGS]).analyze()
  // axe retiró `duplicate-id` (ya no es un fallo de WCAG 4.1.1), pero un id repetido rompe `aria-labelledby`,
  // `aria-controls` y las etiquetas: se comprueba aparte.
  const ids = await app.evaluate(() => {
    const seen = new Map<string, number>()
    for (const el of document.querySelectorAll('[id]')) seen.set(el.id, (seen.get(el.id) ?? 0) + 1)
    return [...seen].filter(([, n]) => n > 1).map(([id]) => id)
  })
  return [
    ...toFindings(view, result.violations),
    ...toFindings(
      view,
      ids.length === 0
        ? []
        : [
            {
              id: 'duplicate-id',
              impact: 'serious',
              help: 'Los id deben ser únicos',
              nodes: ids.map((id) => ({ target: [`#${id}`] })),
            },
          ],
    ),
  ]
}

test.describe('accesibilidad (#94)', () => {
  test.beforeAll(async () => {
    scene = await buildScene()
  })
  test.afterAll(async () => {
    if (scene === undefined) return
    await scene.stack.dispose()
    rmSync(scene.tmp, { recursive: true, force: true })
  })

  for (const size of SIZES) {
    test(`axe WCAG 2.1 A/AA en todas las vistas, ${size.name}`, async ({ browser }, info) => {
      const { app, context } = await open(browser, size)
      const all: Finding[] = []
      try {
        for (const view of VIEWS) {
          if (view.only === 'narrow' && !narrow(app)) continue
          if (view.only === 'wide' && narrow(app)) continue
          await view.enter(app)
          await app.waitForTimeout(300)
          all.push(...(await scan(app, view.name)))
          if (CAPTURAS !== undefined) {
            mkdirSync(resolve(CAPTURAS), { recursive: true })
            await app.screenshot({
              path: join(resolve(CAPTURAS), `${size.name}__${view.name}.png`),
            })
          }
          await view.leave?.(app)
        }
      } finally {
        await context.close()
      }
      const { blocking, report } = splitFindings(all)
      const informe = formatReport(report) || 'sin hallazgos moderate ni minor'
      await info.attach(`axe-no-bloqueantes-${size.name}.txt`, {
        body: informe,
        contentType: 'text/plain',
      })
      // Además, en `e2e/results`, que el CI sube siempre como artefacto (junto a los resultados de rendimiento).
      const out = join(import.meta.dirname, 'results')
      mkdirSync(out, { recursive: true })
      writeFileSync(join(out, `axe-informe-${size.name}.txt`), `${informe}\n`)
      await info.attach(`axe-bloqueantes-${size.name}.txt`, {
        body: formatReport(blocking) || 'sin hallazgos serious ni critical',
        contentType: 'text/plain',
      })
      expect(blocking.map((f) => formatFinding(f))).toEqual([])
    })
  }

  test('landmarks: un main, una navegación con nombre y un pie de información', async ({
    browser,
  }) => {
    const { app, context } = await open(browser, SIZES[0])
    try {
      await expect(app.getByRole('main')).toHaveCount(1)
      await expect(app.getByRole('navigation', { name: 'Espacios de trabajo' })).toHaveCount(1)
      await expect(app.getByRole('contentinfo')).toHaveCount(1)
      // Las pestañas viven dentro de una lista de pestañas con nombre.
      await expect(app.getByRole('tablist').first()).toHaveAccessibleName(/.+/)
      // Un solo h1 como máximo y ningún salto de nivel en los encabezados visibles.
      const levels = await app
        .locator('h1, h2, h3, h4, h5, h6')
        .evaluateAll((els) =>
          els
            .filter((el) => el.getClientRects().length > 0)
            .map((el) => Number(el.tagName.slice(1))),
        )
      for (let i = 1; i < levels.length; i++)
        expect(levels[i] ?? 0, `encabezados ${levels.join(',')}`).toBeLessThanOrEqual(
          (levels[i - 1] ?? 0) + 1,
        )
    } finally {
      await context.close()
    }
  })

  test('nombres accesibles: primero el nombre; el estado y los pendientes, después y separados', async ({
    browser,
  }) => {
    const { app, context } = await open(browser, SIZES[0])
    try {
      // Antes se leía «Necesita tu respuesta permiso 1»: el estado delante y el contador pegado al nombre.
      const permiso = app.getByRole('tab', { name: 'permiso', exact: true })
      await expect(permiso).toHaveAccessibleName('permiso')
      await expect(permiso).toHaveAccessibleDescription('Necesita tu respuesta, 1 pendiente')
      const nav = app.getByRole('navigation', { name: 'Espacios de trabajo' })
      const workspace = nav.getByRole('button', { name: 'tienda-web', exact: true })
      await expect(workspace).toHaveAccessibleDescription(/^Necesita tu respuesta, \d+ pendientes$/)
      await expect(
        nav.getByRole('button', { name: 'permiso', exact: true }),
      ).toHaveAccessibleDescription('Necesita tu respuesta, 1 pendiente')
      // Una terminal en reposo no lleva descripción de estado.
      await expect(app.getByRole('tab', { name: 'base', exact: true })).not.toHaveAttribute(
        'aria-describedby',
      )
    } finally {
      await context.close()
    }
  })

  // --- Teclado ---------------------------------------------------------------------------------------------

  type Stop = { id: string; area: string; visible: string | null }

  /** Describe el elemento con foco, el área donde está y si su indicador de foco se ve con contraste. */
  const focused = (app: Page): Promise<Stop & { ring: string | null }> =>
    app.evaluate(() => {
      const el = document.activeElement
      if (el === null || el === document.body)
        return { id: 'body', area: 'body', visible: null, ring: null }
      const s = getComputedStyle(el)
      const label =
        el.getAttribute('aria-label') ?? el.getAttribute('title') ?? el.textContent ?? ''
      const area = el.closest('[role="dialog"]')
        ? 'dialogo'
        : el.closest('nav, .side-column')
          ? 'barra'
          : el.closest('[role="tablist"], .tabbar')
            ? 'pestañas'
            : el.closest('.statusbar')
              ? 'estado'
              : el.closest('.stage, main')
                ? 'panel'
                : 'otro'
      let problem: string | null = null
      const hasOutline = s.outlineStyle !== 'none' && Number.parseFloat(s.outlineWidth) >= 2
      const hasShadow = s.boxShadow !== 'none'
      if (!hasOutline && !hasShadow) problem = 'sin indicador de foco'
      // Colores del anillo y de los fondos hacia arriba, para medir el contraste en Node.
      const chain: string[] = []
      for (let p: Element | null = el; p !== null; p = p.parentElement)
        chain.push(getComputedStyle(p).backgroundColor)
      return {
        id: `${el.tagName.toLowerCase()}«${label.trim().replace(/\s+/g, ' ').slice(0, 24)}»`,
        area,
        visible: problem,
        ring:
          problem === null
            ? JSON.stringify({ ring: s.outlineColor, shadow: s.boxShadow, chain })
            : null,
      }
    })

  /** Contraste mínimo del anillo de foco frente a su fondo (WCAG 1.4.11: 3:1). */
  function ringContrast(ring: string | null): number | null {
    if (ring === null) return null
    const { ring: color, chain } = JSON.parse(ring) as { ring: string; chain: string[] }
    const fg = parseColor(color)
    if (fg === null) return null
    let bg = parseColor('rgb(21 24 29)') ?? { r: 0, g: 0, b: 0, a: 1 }
    for (const c of [...chain].reverse()) {
      const p = parseColor(c)
      if (p !== null && p.a > 0) bg = over(p, bg)
    }
    return contrastRatio(over(fg, bg), bg)
  }

  test('Tab y Shift+Tab recorren la ventana sin trampas, con foco visible y en orden lógico', async ({
    browser,
  }) => {
    const { app, context } = await open(browser, SIZES[0])
    try {
      // Pestaña de agente: sin terminal, que captura Tab por diseño (va al intérprete de órdenes). Se elige con
      // su atajo Alt+N y no con un clic: el clic movería el punto de partida de Tab a esa pestaña.
      const titles = await app
        .getByRole('tab')
        .evaluateAll((els) => els.map((e) => e.getAttribute('title')))
      const index = titles.indexOf('conversacion')
      expect(index).toBeGreaterThanOrEqual(0)
      await app.keyboard.press(`Alt+${index + 1}`)
      await expect(app.locator('.tab-panel:visible .blk-text').first()).toBeVisible()
      // El atajo deja el foco en el panel: se vuelve al principio del documento para empezar desde la barra lateral.
      await app.evaluate(() => {
        const start = document.createElement('span')
        start.tabIndex = -1
        document.body.prepend(start)
        start.focus()
      })
      const stops: Array<Stop & { ring: string | null }> = []
      let closed = false
      for (let i = 0; i < 160; i++) {
        await app.keyboard.press('Tab')
        const s = await focused(app)
        // Al salir del documento el foco pasa al navegador y vuelve al principio: el ciclo se cerró.
        if (s.id === 'body' && stops.length > 0) {
          closed = true
          break
        }
        stops.push(s)
      }
      expect(closed, 'el ciclo de Tab debe cerrarse sin quedarse atrapado').toBe(true)
      const bad = stops.filter((s) => s.visible !== null).map((s) => `${s.id}: ${s.visible}`)
      expect(bad, 'foco siempre visible').toEqual([])
      const weak = stops
        .map((s) => ({ id: s.id, c: ringContrast(s.ring) }))
        .filter((s) => s.c !== null && s.c < 3)
        .map((s) => `${s.id} ${s.c?.toFixed(2)}`)
      expect(weak, 'contraste del anillo de foco (mínimo 3:1)').toEqual([])
      // Orden lógico: barra lateral, pestañas, panel y barra de estado (cada área aparece en un solo tramo).
      const order = stops.map((s) => s.area).filter((a, i, arr) => a !== arr[i - 1])
      const rank = ['barra', 'pestañas', 'panel', 'estado']
      const ranks = order.map((a) => rank.indexOf(a))
      expect(
        ranks.every((r) => r >= 0),
        `áreas desconocidas: ${order.join(' > ')}`,
      ).toBe(true)
      expect(ranks, `orden de áreas: ${order.join(' > ')}`).toEqual(
        [...ranks].sort((a, b) => a - b),
      )
      expect(new Set(ranks).size, `todas las áreas son alcanzables: ${order.join(' > ')}`).toBe(4)

      // Hacia atrás: el mismo recorrido a la inversa.
      const back: string[] = []
      for (let i = 0; i < stops.length; i++) {
        await app.keyboard.press('Shift+Tab')
        back.push((await focused(app)).id)
      }
      expect(back).toEqual(stops.map((s) => s.id).reverse())
    } finally {
      await context.close()
    }
  })

  const DIALOGS: {
    name: string
    open: (app: Page) => Promise<void>
    trigger: (app: Page) => ReturnType<Page['locator']> | ReturnType<Page['getByRole']>
  }[] = [
    {
      name: 'Historial',
      open: async (app) => {
        await app.getByRole('button', { name: 'Historial' }).click()
      },
      trigger: (app) => app.getByRole('button', { name: 'Historial' }),
    },
    {
      name: 'Memoria',
      open: async (app) => {
        await app.getByRole('button', { name: /^Memoria/ }).click()
      },
      trigger: (app) => app.getByRole('button', { name: /^Memoria/ }),
    },
    {
      name: 'Mascota',
      open: async (app) => {
        await app.getByRole('button', { name: 'Mascota', exact: true }).click()
      },
      trigger: (app) => app.getByRole('button', { name: 'Mascota', exact: true }),
    },
  ]

  for (const size of SIZES) {
    for (const d of DIALOGS) {
      test(`diálogo ${d.name}: atrapa el foco, Esc cierra y el foco vuelve al disparador (${size.name})`, async ({
        browser,
      }) => {
        const { app, context } = await open(browser, size)
        try {
          await d.trigger(app).focus()
          await d.open(app)
          const box = dialog(app, d.name)
          await expect(box).toBeVisible()
          const inside = () =>
            app.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null)
          expect(await inside(), 'el foco entra al diálogo').toBe(true)
          for (const key of ['Tab', 'Shift+Tab']) {
            for (let i = 0; i < 40; i++) {
              await app.keyboard.press(key)
              expect(await inside(), `${key} #${i} se salió del diálogo`).toBe(true)
            }
          }
          await app.keyboard.press('Escape')
          await expect(box).toHaveCount(0)
          await expect(d.trigger(app)).toBeFocused()
        } finally {
          await context.close()
        }
      })
    }
  }

  test('ayuda: Ctrl+Shift+P y ? la abren, Esc la cierra y el foco vuelve adonde estaba', async ({
    browser,
  }) => {
    const { app, context } = await open(browser, SIZES[0])
    try {
      for (const key of ['Control+Shift+P', '?']) {
        await tab(app, 'conversacion').focus()
        await app.keyboard.press(key)
        await expect(dialog(app, 'Atajos de teclado')).toBeVisible()
        await app.keyboard.press('Escape')
        await expect(dialog(app, 'Atajos de teclado')).toHaveCount(0)
        await expect(tab(app, 'conversacion')).toBeFocused()
      }
    } finally {
      await context.close()
    }
  })

  test('el cajón de espacios atrapa el foco, Esc lo cierra y el foco vuelve al botón', async ({
    browser,
  }) => {
    const { app, context } = await open(browser, SIZES[1])
    try {
      const toggle = app.getByRole('button', { name: 'Mostrar espacios' })
      await toggle.focus()
      await app.keyboard.press('Enter')
      const drawer = app.getByRole('dialog', { name: 'Menú de espacios' })
      await expect(drawer).toBeVisible()
      for (const key of ['Tab', 'Shift+Tab']) {
        for (let i = 0; i < 40; i++) {
          await app.keyboard.press(key)
          expect(
            await app.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null),
            `${key} #${i} se salió del cajón`,
          ).toBe(true)
        }
      }
      await app.keyboard.press('Escape')
      await expect(drawer).toHaveCount(0)
      await expect(toggle).toBeFocused()
    } finally {
      await context.close()
    }
  })

  test('los atajos documentados en la ayuda funcionan', async ({ browser }) => {
    const { app, context } = await open(browser, SIZES[0])
    try {
      await tab(app, 'conversacion').click()
      const tabs = app.getByRole('tab')
      const selected = async () =>
        app.locator('button[role="tab"][aria-selected="true"]').getAttribute('title')

      // Cada combinación que muestra la ayuda sale de DEFAULT_KEYMAP, rotulada como un teclado español.
      await app.keyboard.press('Control+Shift+P')
      const help = dialog(app, 'Atajos de teclado')
      await expect(help).toBeVisible()
      for (const keys of ['Alt+Mayús+T', 'Alt+Mayús+A', 'Ctrl+Mayús+F', 'Alt+1…9', 'F2', 'Supr'])
        await expect(help).toContainText(keys)
      await app.keyboard.press('Escape')

      await app.keyboard.press('Alt+1')
      const first = await selected()
      await app.keyboard.press('Alt+2')
      const second = await selected()
      expect(second).not.toBe(first)
      await app.keyboard.press('Alt+1')
      expect(await selected()).toBe(first)
      await app.keyboard.press('Control+PageDown')
      expect(await selected()).toBe(second)
      await app.keyboard.press('Control+PageUp')
      expect(await selected()).toBe(first)

      const before = await tabs.count()
      await app.keyboard.press('Alt+Shift+A')
      await expect(app.getByLabel('Proveedor')).toBeVisible()
      await expect(tabs).toHaveCount(before + 1)
      // Supr sobre la pestaña enfocada la cierra (la «×» está fuera del orden de Tab) y el foco sigue en la lista.
      const current = app.locator('button[role="tab"][aria-selected="true"]')
      const opened = await current.getAttribute('id')
      await current.focus()
      await app.keyboard.press('Delete')
      await expect(tabs).toHaveCount(before)
      await expect(app.locator(`[id="${opened}"]`)).toHaveCount(0)
      await expect(current).toBeFocused()

      // Con un agente esperando respuesta, Supr pregunta antes; Esc no cierra y el foco vuelve a la pestaña.
      await tab(app, 'permiso').focus()
      await app.keyboard.press('Delete')
      const confirm = dialog(app, 'Hay agentes en marcha')
      await expect(confirm).toBeVisible()
      await expect(confirm.getByRole('button', { name: 'Cancelar' })).toBeFocused()
      await app.keyboard.press('Escape')
      await expect(confirm).toHaveCount(0)
      await expect(tabs).toHaveCount(before)
      await expect(tab(app, 'permiso')).toBeFocused()

      await tab(app, 'base').click()
      const panes = app.locator('.tab-panel:visible .pane')
      await expect(panes).toHaveCount(3)
      await panes.first().click()
      await app.keyboard.press('Alt+Shift+D')
      await expect(panes).toHaveCount(4)
      await app.keyboard.press('Alt+Shift+W')
      await expect(panes).toHaveCount(3)
      await app.keyboard.press('Control+Shift+F')
      await expect(app.locator('.searchbar')).toBeVisible()
      await app.keyboard.press('Escape')
      await expect(app.locator('.searchbar')).toHaveCount(0)
    } finally {
      await context.close()
    }
  })

  // --- Movimiento reducido -----------------------------------------------------------------------------------

  /** Elementos (y pseudoelementos) con animaciones o transiciones de más de 10 ms, y animaciones en curso. */
  const motion = (app: Page): Promise<string[]> =>
    app.evaluate(() => {
      const out: string[] = []
      const secs = (v: string): number =>
        Math.max(
          0,
          ...v.split(',').map((x) => Number.parseFloat(x) * (x.includes('ms') ? 1 : 1000)),
        )
      const name = (el: Element) =>
        `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/)[0]}` : ''}`
      for (const el of document.querySelectorAll('*')) {
        for (const pseudo of [null, '::before', '::after']) {
          const s = getComputedStyle(el, pseudo)
          const anim = s.animationName !== 'none' ? secs(s.animationDuration) : 0
          const trans = secs(s.transitionDuration)
          if (anim > 10) out.push(`${name(el)}${pseudo ?? ''} animación ${anim.toFixed(0)} ms`)
          if (trans > 10) out.push(`${name(el)}${pseudo ?? ''} transición ${trans.toFixed(0)} ms`)
          if (s.scrollBehavior === 'smooth') out.push(`${name(el)} desplazamiento suave`)
        }
      }
      for (const a of document.getAnimations()) {
        const t = a.effect?.getComputedTiming()
        if (
          t !== undefined &&
          (t.iterations === Number.POSITIVE_INFINITY || Number(t.duration) > 10)
        )
          out.push(
            `animación en curso ${a.id || (a as CSSAnimation).animationName || 'sin nombre'}`,
          )
      }
      return [...new Set(out)]
    })

  test('prefers-reduced-motion: sin animaciones ni transiciones en ninguna vista', async ({
    browser,
  }) => {
    const { app, context } = await open(browser, SIZES[0], true)
    const problems: string[] = []
    try {
      expect(await app.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(
        true,
      )
      for (const view of VIEWS) {
        if (view.only === 'narrow' && !narrow(app)) continue
        await view.enter(app)
        await app.waitForTimeout(250)
        for (const p of await motion(app)) problems.push(`${view.name}: ${p}`)
        await view.leave?.(app)
      }
    } finally {
      await context.close()
    }
    expect(problems).toEqual([])
  })

  test('sin preferencia de movimiento reducido, la interfaz sí anima (la comprobación no es vacía)', async ({
    browser,
  }) => {
    const { app, context } = await open(browser, SIZES[0], false)
    try {
      await tab(app, 'permiso').click()
      await app.waitForTimeout(100)
      expect((await motion(app)).length).toBeGreaterThan(0)
    } finally {
      await context.close()
    }
  })
})
