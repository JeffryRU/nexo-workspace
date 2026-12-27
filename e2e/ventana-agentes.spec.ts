import { mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import type { Browser, BrowserContextOptions, Page } from '@playwright/test'
import { formatFinding, splitFindings, toFindings, WCAG_TAGS } from './accesibilidad.ts'
import { audit } from './equipos.ts'
import { buildScene, type Scene } from './escena.ts'
import { bufferText, expect, prepare, test } from './stack.ts'

/**
 * Ventana de agentes (fase 1 del rediseño) sobre la escena común: recorre sus pantallas en varios tamaños con la
 * auditoría de `equipos.ts` y con axe, también con contraste alto, y comprueba el uso de punta a punta con el daemon real.
 * `NEXO_VENTANA_CAPTURAS=<carpeta>` guarda una captura por pantalla.
 */

const CAPTURAS = process.env.NEXO_VENTANA_CAPTURAS

let scene: Scene | undefined

async function open(browser: Browser, options: BrowserContextOptions) {
  if (scene === undefined) throw new Error('sin escena')
  const context = await browser.newContext(options)
  const app = await context.newPage()
  await prepare(app, 'agents')
  await app.goto(scene.stack.url())
  await expect(row(app, 'permiso')).toBeVisible()
  return { app, context }
}

const row = (app: Page, title: string) =>
  app.locator('.agent-row, .agent-card').filter({ hasText: title }).first()
const isNarrow = (app: Page) => (app.viewportSize()?.width ?? 0) < 760

async function toList(app: Page): Promise<void> {
  if (isNarrow(app) && !(await app.locator('.agent-sidebar').isVisible()))
    await app.getByRole('button', { name: 'Mostrar la lista de agentes' }).click()
}
async function openAgent(app: Page, title: string): Promise<void> {
  await toList(app)
  await app.locator('.agent-row, .agent-card-title button').filter({ hasText: title }).click()
  await expect(app.locator('.stage .tab-panel:visible .agent-panel')).toBeVisible()
}

type Screen = {
  name: string
  enter: (app: Page) => Promise<void>
  leave?: (app: Page) => Promise<void>
}

const SCREENS: Screen[] = [
  { name: 'lista', enter: toList },
  { name: 'agente', enter: (app) => openAgent(app, 'conversacion') },
  {
    name: 'permiso',
    enter: async (app) => {
      await openAgent(app, 'permiso')
      await expect(app.locator('.stage .perm.pending:visible')).toBeVisible()
    },
  },
  {
    name: 'tablero',
    enter: async (app) => {
      await toList(app)
      await app.getByRole('button', { name: 'Tablero', exact: true }).click()
      await expect(app.locator('.board .perm.pending')).toBeVisible()
    },
    leave: async (app) => {
      await toList(app)
      await app.getByRole('button', { name: 'Agentes', exact: true }).click()
    },
  },
  {
    name: 'terminal',
    enter: async (app) => {
      await openAgent(app, 'permiso')
      await app.keyboard.press('Control+`')
      await expect(app.locator('.terminal-drawer .xterm:visible').first()).toBeVisible()
    },
    leave: (app) => app.getByRole('button', { name: 'Ocultar la terminal' }).click(),
  },
  {
    name: 'ir-a',
    enter: async (app) => {
      await app.keyboard.press('Alt+Shift+KeyK')
      await app.getByRole('combobox', { name: /Busca un agente/ }).fill('pe')
      await expect(app.getByRole('option').first()).toBeVisible()
    },
    leave: (app) => app.keyboard.press('Escape'),
  },
  {
    name: 'ajustes',
    enter: async (app) => {
      await toList(app)
      await app.getByRole('button', { name: 'Ajustes' }).click()
      await expect(app.getByRole('radio', { name: 'Agentes' })).toBeChecked()
    },
    leave: (app) => app.keyboard.press('Escape'),
  },
]

const RUNS: { name: string; options: BrowserContextOptions; axe: boolean }[] = [
  { name: '1440x900', options: { viewport: { width: 1440, height: 900 } }, axe: true },
  { name: '960x600', options: { viewport: { width: 960, height: 600 } }, axe: false },
  { name: '480x900', options: { viewport: { width: 480, height: 900 } }, axe: true },
  { name: '480x360', options: { viewport: { width: 480, height: 360 } }, axe: false },
  {
    name: 'contraste-1280x720',
    options: {
      viewport: { width: 1280, height: 720 },
      forcedColors: 'active',
      colorScheme: 'dark',
    },
    axe: true,
  },
]

test.describe('ventana de agentes', () => {
  test.beforeAll(async () => {
    scene = await buildScene()
  })
  test.afterAll(async () => {
    if (scene === undefined) return
    await scene.stack.dispose()
    rmSync(scene.tmp, { recursive: true, force: true })
  })

  for (const run of RUNS) {
    test(`pantallas sin problemas a ${run.name}`, async ({ browser }) => {
      const { app, context } = await open(browser, {
        deviceScaleFactor: CAPTURAS === undefined ? 1 : 2,
        ...run.options,
      })
      const problems: string[] = []
      try {
        for (const screen of SCREENS) {
          await screen.enter(app)
          await app.waitForTimeout(300)
          if (CAPTURAS !== undefined) {
            mkdirSync(resolve(CAPTURAS), { recursive: true })
            await app.screenshot({
              path: join(resolve(CAPTURAS), `${run.name}__${screen.name}.png`),
            })
          }
          for (const p of await audit(app)) problems.push(`${screen.name}: ${p}`)
          if (run.axe) {
            const builder = new AxeBuilder({ page: app }).withTags([...WCAG_TAGS])
            // Con colores forzados axe lee los del autor, no los que pinta el sistema (ver contraste.spec.ts).
            if (run.options.forcedColors === 'active') builder.disableRules(['color-contrast'])
            const found = toFindings(screen.name, (await builder.analyze()).violations)
            for (const f of splitFindings(found).blocking) problems.push(formatFinding(f))
          }
          await screen.leave?.(app)
        }
      } finally {
        await context.close()
      }
      expect([...new Set(problems)]).toEqual([])
    })
  }

  test('una jornada: terminal, buscador, y permiso resuelto desde el tablero', async ({
    browser,
  }) => {
    const { app, context } = await open(browser, { viewport: { width: 1280, height: 800 } })
    try {
      // La lista pone primero lo que espera respuesta.
      const states = await app
        .locator('.agent-row')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-attention')))
      expect(states.slice(0, 2)).toEqual(['needs-input', 'needs-input'])

      // Una terminal nueva en el cajón: se escribe en ella, se oculta y sigue ahí al volver.
      await openAgent(app, 'conversacion')
      await app.keyboard.press('Control+`')
      await app.getByRole('button', { name: 'Otra terminal' }).click()
      const pane = app.locator('.terminal-drawer .tab-panel:visible .pane')
      // Las que había tienen varios paneles; la nueva, uno.
      await expect(pane).toHaveCount(1)
      await expect(pane.locator('.xterm')).toBeVisible()
      const paneId = (await pane.getAttribute('data-pane-id')) ?? ''
      await pane.click()
      await app.keyboard.type('echo nexo-$((40+2))')
      await app.keyboard.press('Enter')
      await expect.poll(() => bufferText(app, paneId)).toContain('nexo-42')
      await app.keyboard.press('Control+`')
      await expect(app.locator('.terminal-drawer')).toHaveCount(0)
      await expect(app.locator('.stage .agent-panel:visible')).toBeVisible()
      await app.keyboard.press('Control+`')
      await expect(app.locator(`.terminal-drawer [data-pane-id="${paneId}"]`)).toBeVisible()
      await expect.poll(() => bufferText(app, paneId)).toContain('nexo-42')
      await app.getByRole('button', { name: 'Ocultar la terminal' }).click()

      // «Ir a» lleva a un agente sin soltar el teclado, y Ctrl+K vale fuera de una terminal.
      await app.keyboard.press('Control+KeyK')
      await app.keyboard.type('memoria')
      await app.keyboard.press('Enter')
      await expect(app.getByRole('dialog')).toHaveCount(0)
      await expect(app.locator('.stage .tab-panel:visible .pane-title')).toContainText('memoria')

      // El permiso se responde desde el tablero y la tarjeta deja «Te necesita».
      await app.keyboard.press('Alt+Shift+KeyB')
      const needs = app.locator('.board-column[data-column="needs"]')
      const card = needs.locator('.agent-card').filter({ hasText: 'permiso' })
      await card.locator('.perm-option.allow').first().click()
      await expect(card).toHaveCount(0)

      // La ventana anterior sigue a un clic, y se conserva al recargar.
      await app.getByRole('button', { name: 'Ajustes' }).click()
      await app.getByRole('radio', { name: /Anterior/ }).check()
      await app.keyboard.press('Escape')
      await expect(app.locator('.statusbar')).toBeVisible()
      await app.reload()
      await expect(app.locator('.sidebar .ws-name').first()).toBeVisible()
      await expect(app.locator('.agent-sidebar')).toHaveCount(0)
    } finally {
      await context.close()
    }
  })
})
