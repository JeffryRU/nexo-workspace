import { mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { auditAlignment, comparePadding, type PaddingMetrics } from './alineacion.ts'
import { AUDIT_DEFAULTS, audit, type Combo, matrix } from './equipos.ts'
import { buildScene, narrow, openTab, type Scene, tab, VIEWS } from './escena.ts'
import { expect, test } from './stack.ts'

/**
 * Auditoría responsive en equipos reales (issue #85). Recorre las vistas y los estados importantes en una matriz
 * de tamaños de ventana, escalados del sistema (`deviceScaleFactor`) y zoom, y en cada uno comprueba: sin
 * desbordes, interactivos dentro de la ventana y sin tapar, diálogos que caben, terminales ajustadas, objetivos
 * de clic de al menos 24 px, texto cortado con elipsis y `title`, y ancho de lectura del agente.
 *
 * - `NEXO_EQUIPOS=completo`: la matriz completa (decenas de combinaciones). Por omisión, un subconjunto para el CI.
 * - `NEXO_EQUIPOS_CAPTURAS=<carpeta>`: guarda una captura PNG por vista y combinación.
 * El zoom del navegador equivale a una ventana más pequeña con más escala: la matriz ya lo trae resuelto.
 */

const NOMBRE = process.env.NEXO_EQUIPOS_NOMBRE
const COMBOS = matrix(process.env.NEXO_EQUIPOS).filter(
  (c) => NOMBRE === undefined || new RegExp(NOMBRE).test(c.name),
)
const CAPTURAS = process.env.NEXO_EQUIPOS_CAPTURAS
const ONLY = process.env.NEXO_EQUIPOS_SOLO
const AUDIT = AUDIT_DEFAULTS

let scene: Scene | undefined

test.describe('equipos reales: matriz de tamaños, escalado y zoom (#85)', () => {
  test.beforeAll(async () => {
    scene = await buildScene()
  })
  test.afterAll(async () => {
    if (scene === undefined) return
    await scene.stack.dispose()
    rmSync(scene.tmp, { recursive: true, force: true })
  })

  const run = async (browser: import('@playwright/test').Browser, combo: Combo) => {
    if (scene === undefined) throw new Error('sin escena')
    const context = await browser.newContext({
      viewport: { width: combo.width, height: combo.height },
      deviceScaleFactor: combo.dsf,
    })
    const app = await context.newPage()
    await app.addInitScript(() => {
      globalThis.__NEXO_E2E__ = true
    })
    const problems: string[] = []
    const padding: Record<string, PaddingMetrics> = {}
    try {
      await app.goto(scene.stack.url())
      await expect(tab(app, 'base')).toBeAttached()
      if (!narrow(app)) await expect(app.locator('.companion-dock').first()).toBeAttached()
      for (const view of VIEWS) {
        if (ONLY !== undefined && !view.name.includes(ONLY)) continue
        if (view.only === 'narrow' && !narrow(app)) continue
        if (view.only === 'wide' && narrow(app)) continue
        await view.enter(app)
        await app.waitForTimeout(300)
        for (const p of await audit(app, AUDIT)) problems.push(`${view.name}: ${p}`)
        const aligned = await auditAlignment(app)
        for (const p of aligned.problems) problems.push(`${view.name}: ${p}`)
        padding[view.name] = aligned.padding
        if (CAPTURAS !== undefined) {
          const out = resolve(CAPTURAS)
          mkdirSync(out, { recursive: true })
          await app.screenshot({ path: join(out, `${combo.name}__${view.name}.png`) })
        }
        await view.leave?.(app)
      }
    } finally {
      await context.close()
    }
    problems.push(...comparePadding(padding).map((p) => `rellenos: ${p}`))
    expect(problems, `${combo.name} (${combo.width}x${combo.height} @${combo.dsf})`).toEqual([])
  }

  for (const combo of COMBOS) {
    test(`${combo.name}: ${combo.width}x${combo.height} CSS, escala ${combo.dsf}`, async ({
      browser,
    }) => {
      await run(browser, combo)
    })
  }

  // Issue #87: líneas de conversación que quedan a la vista en el agente. Mide la altura de `.vlist` entre la altura
  // de línea del texto. Los mínimos de 683×728 y 1280×720 son los valores de antes del modo compacto (sin regresión);
  // los de 480×360 y del panel dividido suben con la cabecera de panel compacta de #99 (de 10,1 a 10,4 y de 11,6 a 11,9).
  const LINES: {
    name: string
    width: number
    height: number
    dsf: number
    split: boolean
    pending: number
    quiet: number
  }[] = [
    {
      name: 'minimo-480x360',
      width: 480,
      height: 360,
      dsf: 1,
      split: false,
      pending: 10.3,
      quiet: 10.3,
    },
    {
      name: 'media-683x728',
      width: 683,
      height: 728,
      dsf: 1.25,
      split: false,
      pending: 23.2,
      quiet: 25.5,
    },
    {
      name: '1280x720',
      width: 1280,
      height: 720,
      dsf: 1,
      split: false,
      pending: 22.8,
      quiet: 25.1,
    },
    // Un panel dividido hacia abajo en una pantalla grande también es bajo: mismos objetivos que el mínimo.
    {
      name: '1280x720-dividido',
      width: 1280,
      height: 720,
      dsf: 1,
      split: true,
      pending: 11.8,
      quiet: 11.8,
    },
  ]
  const visibleLines = (app: Page): Promise<number> =>
    app
      .locator('.tab-panel:visible .agent-panel .vlist')
      .first()
      .evaluate((el) => {
        const blk = el.querySelector('.blk') ?? el
        const lh = Number.parseFloat(getComputedStyle(blk).lineHeight) || 19.5
        return Math.round((el.clientHeight / lh) * 10) / 10
      })

  for (const size of LINES) {
    test(`agente: líneas de conversación visibles, ${size.name} (#87)`, async ({ browser }) => {
      if (scene === undefined) throw new Error('sin escena')
      const context = await browser.newContext({
        viewport: { width: size.width, height: size.height },
        deviceScaleFactor: size.dsf,
      })
      const app = await context.newPage()
      await app.addInitScript(() => {
        globalThis.__NEXO_E2E__ = true
      })
      const measured: Record<string, number> = {}
      try {
        await app.goto(scene.stack.url())
        await expect(tab(app, 'base')).toBeAttached()
        for (const [key, name, waitFor] of [
          ['pending', 'permiso', '.perm.pending'],
          ['quiet', 'conversacion', '.blk-text'],
        ] as const) {
          await openTab(app, name)
          await expect(app.locator(`.tab-panel:visible ${waitFor}`).first()).toBeVisible()
          if (size.split) {
            await app
              .locator('.tab-panel:visible .pane-header')
              .getByTitle('Dividir hacia abajo')
              .click()
            await expect(app.locator('.tab-panel:visible .pane')).toHaveCount(2)
          }
          // La lista se reajusta al cambiar el espacio; se deja asentar antes de medir.
          await app.waitForTimeout(500)
          measured[key] = await visibleLines(app)
          if (CAPTURAS !== undefined) {
            mkdirSync(resolve(CAPTURAS), { recursive: true })
            await app.screenshot({
              path: join(resolve(CAPTURAS), `${size.name}__lineas-${key}.png`),
            })
          }
          if (size.split) {
            await app
              .locator('.tab-panel:visible .pane:not(:has(.agent-panel))')
              .getByTitle('Cerrar panel')
              .click()
            await expect(app.locator('.tab-panel:visible .pane')).toHaveCount(1)
          }
        }
      } finally {
        await context.close()
      }
      test.info().annotations.push({ type: 'lineas', description: JSON.stringify(measured) })
      console.log(`LINEAS ${size.name} ${JSON.stringify(measured)}`)
      expect(measured.pending, `${size.name}: con un permiso pendiente`).toBeGreaterThanOrEqual(
        size.pending,
      )
      expect(measured.quiet, `${size.name}: sin nada pendiente`).toBeGreaterThanOrEqual(size.quiet)
    })
  }

  test('sin conexión: el aviso y el error caben y se pueden usar a los tamaños extremos', async ({
    browser,
  }) => {
    if (scene === undefined) throw new Error('sin escena')
    // Una sola página y un solo corte del daemon: se cambia el tamaño de la ventana con la conexión ya perdida.
    const sizes = [
      { width: 480, height: 360, name: 'minimo' },
      { width: 683, height: 728, name: 'media' },
      { width: 3440, height: 1440, name: 'ultrapanoramica' },
    ]
    const context = await browser.newContext({
      viewport: { width: 480, height: 360 },
      deviceScaleFactor: 1.25,
    })
    const app = await context.newPage()
    await app.addInitScript(() => {
      globalThis.__NEXO_E2E__ = true
    })
    const problems: string[] = []
    try {
      await app.goto(scene.stack.url())
      await expect(app.getByRole('tab').first()).toBeAttached()
      await scene.stack.killDaemon()
      await expect(app.locator('.banner')).toBeVisible()
      for (const size of sizes) {
        await app.setViewportSize({ width: size.width, height: size.height })
        await app.waitForTimeout(300)
        for (const p of await audit(app)) problems.push(`${size.name}: ${p}`)
        if (CAPTURAS !== undefined) {
          mkdirSync(resolve(CAPTURAS), { recursive: true })
          await app.screenshot({ path: join(resolve(CAPTURAS), `${size.name}__sin-conexion.png`) })
        }
      }
    } finally {
      await context.close()
      await scene.stack.startDaemon()
    }
    expect(problems).toEqual([])
  })
})
