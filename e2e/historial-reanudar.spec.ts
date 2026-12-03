import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import type { Locator, Page } from '@playwright/test'
import { WCAG_TAGS } from './accesibilidad.ts'
import { auditAlignment } from './alineacion.ts'
import { type Seeded, startWithThreads, syntheticThread } from './hilos.ts'
import { expect, test } from './stack.ts'

/**
 * Historial (#102): reanudar pinta la conversación previa, la lista no tiene tope de 500 y se carga al desplazarse
 * (sin «Cargar más»), y la sesión de solo lectura carga por páginas. Daemon real y Codex falso con hilos sintéticos.
 */

const SHOTS = process.env.NEXO_HIST_SHOTS

const dialog = (app: Page) => app.getByRole('dialog', { name: 'Historial' })

/** Desplaza `scroller` hasta que `target` sea visible (cada llegada al borde dispara la carga de la página siguiente). */
async function scrollUntil(scroller: Locator, target: Locator, edge: 'top' | 'bottom') {
  await expect(async () => {
    if (await target.first().isVisible()) return
    await scroller.evaluate((el, to) => {
      // Como el usuario: la rueda marca la intención de subir (si no, la lista sigue pegada al final).
      if (to === 'top') el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }))
      el.scrollTop = to === 'top' ? 0 : el.scrollHeight
    }, edge)
    await expect(target.first()).toBeVisible({ timeout: 800 })
  }).toPass({ timeout: 60_000, intervals: [100, 200, 400] })
}

async function noProblems(app: Page, label: string) {
  const report = await auditAlignment(app)
  expect(report.problems, `alineación (${label})`).toEqual([])
  const axe = await new AxeBuilder({ page: app }).withTags([...WCAG_TAGS]).analyze()
  expect(
    axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
    `axe (${label})`,
  ).toEqual([])
}

test.describe('historial: reanudar, sin tope y por páginas', () => {
  let s: Seeded | undefined
  test.afterEach(async () => {
    await s?.stack.dispose()
    if (s !== undefined) rmSync(s.tmp, { recursive: true, force: true })
    s = undefined
  })

  test('historial → reanudar → ver la conversación previa → escribir', async ({ app }) => {
    s = await startWithThreads((dir) => [
      syntheticThread({ cwd: dir, title: 'Conversación larga', minutesAgo: 3, turns: 90 }),
      syntheticThread({ cwd: dir, title: 'Otra', minutesAgo: 50, turns: 2 }),
    ])
    await app.setViewportSize({ width: 1280, height: 720 })
    await app.goto(s.stack.url())
    await expect(app.getByRole('tab', { name: 'base' })).toBeVisible()
    await app.getByRole('button', { name: 'Historial' }).click()
    await dialog(app)
      .locator('.history-session', { hasText: 'Conversación larga' })
      .getByRole('button', { name: 'Reanudar en una pestaña' })
      .click()
    await expect(dialog(app)).toHaveCount(0)

    // Lo último de la conversación sale primero, sin esperar al primer mensaje.
    const panel = app.locator('.agent-panel:visible')
    await expect(panel.getByText('respuesta 90', { exact: true })).toBeVisible()
    await expect(panel.getByText('pregunta 90', { exact: true })).toBeVisible()
    // Está virtualizada: no se pintan los 180 bloques.
    expect(await panel.locator('.blk').count()).toBeLessThan(100)
    if (SHOTS !== undefined) {
      mkdirSync(SHOTS, { recursive: true })
      await app.screenshot({ path: join(SHOTS, 'reanudar-1280x720.png') })
    }
    await noProblems(app, 'reanudada 1280x720')

    // Hacia arriba se cargan las páginas anteriores hasta el principio.
    await scrollUntil(
      panel.locator('.vlist'),
      panel.getByText('pregunta 1', { exact: true }),
      'top',
    )

    // Escribir funciona: la respuesta nueva llega al final y lo previo sigue ahí.
    const composer = panel.getByLabel('Mensaje para el agente')
    await composer.fill('mensaje nuevo')
    await composer.press('Enter')
    await expect(panel.locator('.bubble', { hasText: 'mensaje nuevo' })).toBeVisible()
    await expect(panel.getByText('Hola mundo')).toBeVisible()
    await scrollUntil(
      panel.locator('.vlist'),
      panel.getByText('pregunta 1', { exact: true }),
      'top',
    )

    await app.setViewportSize({ width: 480, height: 360 })
    await scrollUntil(panel.locator('.vlist'), panel.getByText('Hola mundo'), 'bottom')
    if (SHOTS !== undefined) await app.screenshot({ path: join(SHOTS, 'reanudar-480x360.png') })
    await noProblems(app, 'reanudada 480x360')
  })

  test('reanudar en una ventana alta (2560×1440) deja la conversación al final, sin «Ir al final»', async ({
    app,
  }) => {
    s = await startWithThreads((dir) => [
      syntheticThread({ cwd: dir, title: 'Conversación larga', minutesAgo: 3, turns: 90 }),
    ])
    await app.setViewportSize({ width: 2560, height: 1440 })
    await app.goto(s.stack.url())
    await app.getByRole('button', { name: 'Historial' }).click()
    await dialog(app).getByRole('button', { name: 'Reanudar en una pestaña' }).click()
    const panel = app.locator('.agent-panel:visible')
    // Con una ventana alta se montan muchos bloques de golpe: el final tiene que seguir siendo lo que se ve.
    await expect(panel.getByText('respuesta 90', { exact: true })).toBeVisible()
    await app.waitForTimeout(500)
    await expect(panel.getByText('respuesta 90', { exact: true })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Ir al final' })).toHaveCount(0)
    if (SHOTS !== undefined) await app.screenshot({ path: join(SHOTS, 'reanudar-2560x1440.png') })
  })

  test('más de 500 sesiones: se cargan al desplazar, sin «Cargar más», y la búsqueda las recorre todas', async ({
    app,
  }) => {
    s = await startWithThreads((dir) =>
      Array.from({ length: 650 }, (_, i) =>
        syntheticThread({ cwd: dir, title: `Sesión ${i + 1}`, minutesAgo: i + 1, turns: 1 }),
      ),
    )
    await app.setViewportSize({ width: 1280, height: 720 })
    await app.goto(s.stack.url())
    await app.getByRole('button', { name: 'Historial' }).click()
    const d = dialog(app)
    await expect(d.locator('.history-session').first()).toBeVisible()
    await expect(d.getByRole('button', { name: /Cargar más/ })).toHaveCount(0)
    expect(await d.locator('.history-session').count()).toBeLessThan(60)
    if (SHOTS !== undefined) await app.screenshot({ path: join(SHOTS, 'historial-1280x720.png') })

    // La última (la más antigua, la 650) está más allá del antiguo tope de 500.
    await scrollUntil(d.locator('.vlist'), d.getByText('Sesión 650', { exact: true }), 'bottom')
    expect(await d.locator('.history-session').count()).toBeLessThan(80)

    // La búsqueda cubre todas, también las que no se habían cargado.
    await d.getByRole('searchbox', { name: 'Buscar' }).fill('sesion 600')
    await expect(d.locator('.history-session-title')).toHaveText('Sesión 600')
    await noProblems(app, 'historial 1280x720')
    await app.setViewportSize({ width: 480, height: 360 })
    await d.getByRole('searchbox', { name: 'Buscar' }).fill('')
    await expect(d.locator('.history-session').first()).toBeVisible()
    if (SHOTS !== undefined) await app.screenshot({ path: join(SHOTS, 'historial-480x360.png') })
    await noProblems(app, 'historial 480x360')
  })

  test('una sesión de 500 mensajes se lee por páginas al desplazarse, virtualizada', async ({
    app,
  }) => {
    s = await startWithThreads((dir) => [
      syntheticThread({ cwd: dir, title: 'Maratón', minutesAgo: 1, turns: 250 }),
    ])
    await app.setViewportSize({ width: 1280, height: 720 })
    await app.goto(s.stack.url())
    await app.getByRole('button', { name: 'Historial' }).click()
    const d = dialog(app)
    await d.getByRole('button', { name: 'Ver' }).click()
    await expect(d.getByText('pregunta 1', { exact: true })).toBeVisible()
    await expect(d.getByRole('button', { name: /Cargar más/ })).toHaveCount(0)
    expect(await d.locator('.blk').count()).toBeLessThan(100)
    await scrollUntil(d.locator('.vlist'), d.getByText('respuesta 250', { exact: true }), 'bottom')
    expect(await d.locator('.blk').count()).toBeLessThan(100)
    if (SHOTS !== undefined)
      await app.screenshot({ path: join(SHOTS, 'solo-lectura-1280x720.png') })
    await app.setViewportSize({ width: 480, height: 360 })
    if (SHOTS !== undefined) await app.screenshot({ path: join(SHOTS, 'solo-lectura-480x360.png') })
    await noProblems(app, 'solo lectura 480x360')
  })
})
