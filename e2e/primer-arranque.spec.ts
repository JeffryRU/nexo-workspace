import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import AxeBuilder from '@axe-core/playwright'
import type { Browser, Page } from '@playwright/test'
import { formatFinding, splitFindings, toFindings, WCAG_TAGS } from './accesibilidad.ts'
import { auditAlignment } from './alineacion.ts'
import { audit } from './equipos.ts'
import { FAKE_ACP, FAKE_AGY, FAKE_CODEX } from './providers.ts'
import { robiPackage } from './robi.ts'
import { expect, Stack, test, WEB_ORIGIN } from './stack.ts'

/**
 * Primer arranque y estados vacíos (issue #99). Cada estado se monta con un daemon real sin escena (o con la mínima
 * que pide el estado) y se comprueba a 1280×720 y 480×360 con las mismas reglas que el resto de la interfaz: axe
 * (WCAG 2.1 A y AA, solo las violaciones `serious` y `critical`), `audit` de `equipos.ts` y la alineación de
 * `alineacion.ts`. `NEXO_EQUIPOS_CAPTURAS=<carpeta>` guarda una captura por estado y tamaño.
 */

const SIZES = [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '480x360', width: 480, height: 360 },
] as const
const CAPTURAS = process.env.NEXO_EQUIPOS_CAPTURAS
const NO = '/no/existe/ejecutable'
const SLEEP = ['--', process.execPath, '-e', 'setInterval(()=>{},1000)']

async function open(browser: Browser, stack: Stack, size: { width: number; height: number }) {
  const context = await browser.newContext({ viewport: size })
  const app = await context.newPage()
  await app.addInitScript(() => {
    globalThis.__NEXO_E2E__ = true
  })
  await app.goto(stack.url())
  return { app, context }
}

/** Comprobaciones comunes de un estado: axe, desbordes y objetivos de clic, y centrado de iconos y filas. */
async function checks(app: Page, state: string, size: string): Promise<void> {
  await app.waitForTimeout(300)
  if (CAPTURAS !== undefined) {
    mkdirSync(resolve(CAPTURAS), { recursive: true })
    await app.screenshot({ path: join(resolve(CAPTURAS), `${size}__${state}.png`) })
  }
  const problems: string[] = []
  const axe = await new AxeBuilder({ page: app }).withTags([...WCAG_TAGS]).analyze()
  for (const f of splitFindings(toFindings(state, axe.violations)).blocking)
    problems.push(formatFinding(f))
  for (const p of await audit(app)) problems.push(`${state}: ${p}`)
  for (const p of (await auditAlignment(app)).problems) problems.push(`${state}: ${p}`)
  expect(problems, `${state} a ${size}`).toEqual([])
}

const acp = (command: string) =>
  JSON.stringify([{ id: 'gemini', name: 'Gemini', command, args: ['--acp'] }])

/** Cada proveedor sin instalar o sin sesión: lo que debe decir el aviso (qué falta y cómo resolverlo). */
const PROVIDER_STATES: {
  name: string
  env: Record<string, string>
  says: RegExp[]
}[] = [
  {
    name: 'claude-sin-instalar',
    env: { NEXO_AGENT_PROVIDERS: 'fake,claude', NEXO_CLAUDE_EXECUTABLE: NO },
    says: [/Instálalo/, /ejecuta «claude»/, /Nexo no inicia sesión/],
  },
  {
    name: 'codex-sin-instalar',
    env: { NEXO_AGENT_PROVIDERS: 'fake,codex', NEXO_CODEX_EXECUTABLE: NO },
    says: [/No se encontró Codex/, /npm i -g @openai\/codex/],
  },
  {
    name: 'codex-sin-sesion',
    env: {
      NEXO_AGENT_PROVIDERS: 'fake,codex',
      NEXO_CODEX_EXECUTABLE: FAKE_CODEX,
      FAKE_CODEX_LOGGED_OUT: '1',
    },
    says: [/codex login/, /Nexo no inicia sesión/],
  },
  {
    name: 'gemini-sin-instalar',
    env: { NEXO_AGENT_PROVIDERS: 'fake,gemini', NEXO_ACP_AGENTS: acp(NO) },
    says: [/No se encontró Gemini/, /@google\/gemini-cli/],
  },
  {
    name: 'gemini-sin-sesion',
    env: {
      NEXO_AGENT_PROVIDERS: 'fake,gemini',
      NEXO_ACP_AGENTS: acp(FAKE_ACP),
      FAKE_ACP_AUTH: '1',
    },
    says: [/pide autenticación/, /inicia sesión con su CLI/, /Nexo no inicia sesión/],
  },
  {
    name: 'antigravity-sin-instalar',
    env: { NEXO_AGENT_PROVIDERS: 'fake,antigravity', NEXO_AGY_EXECUTABLE: NO },
    says: [/No se encontró Antigravity/, /Instala la CLI de Antigravity/],
  },
  {
    name: 'antigravity-sin-sesion',
    env: {
      NEXO_AGENT_PROVIDERS: 'fake,antigravity',
      NEXO_AGY_EXECUTABLE: FAKE_AGY,
      FAKE_AGY_LOGGED_OUT: '1',
    },
    says: [/Antigravity no tiene la sesión iniciada/, /Nexo no inicia sesión/],
  },
  {
    name: 'ollama-sin-servicio',
    env: { NEXO_AGENT_PROVIDERS: 'fake,ollama', NEXO_OLLAMA_URL: 'http://127.0.0.1:1' },
    says: [/Ollama no responde/, /ollama\.com/, /ollama serve/],
  },
]

test.describe('primer arranque y estados vacíos (#99)', () => {
  for (const size of SIZES) {
    test.describe(size.name, () => {
      test('estado inicial: sin espacios ni pestañas se ve la bienvenida y la acción siguiente', async ({
        browser,
        stack,
      }) => {
        const { app, context } = await open(browser, stack, size)
        try {
          const welcome = app.locator('main .welcome')
          await expect(welcome).toBeVisible()
          await expect(welcome.getByText('Bienvenido a Nexo Workspace')).toBeVisible()
          const create = welcome.getByRole('button', { name: 'Crear un espacio' })
          const agent = welcome.getByRole('button', { name: 'Abrir un agente' })
          await expect(create).toBeVisible()
          await expect(agent).toBeVisible()
          // Centrada en el área de trabajo (tolerancia de 2 px) y dentro de ella.
          const box = await welcome.locator('.empty-state').boundingBox()
          const main = await app.locator('main.stage').boundingBox()
          if (box === null || main === null) throw new Error('sin caja')
          expect(Math.abs(box.x + box.width / 2 - (main.x + main.width / 2))).toBeLessThan(2)
          expect(box.y).toBeGreaterThanOrEqual(main.y)
          expect(box.y + box.height).toBeLessThanOrEqual(main.y + main.height + 1)
          // La ayuda se encuentra: botón en la barra de estado.
          await expect(app.getByRole('button', { name: 'Ayuda' })).toBeVisible()
          await checks(app, 'inicial', size.name)
        } finally {
          await context.close()
        }
      })

      test('«Crear un espacio» abre una terminal y «Abrir un agente» un agente listo para escribir', async ({
        browser,
        stack,
      }) => {
        const { app, context } = await open(browser, stack, size)
        try {
          await app.getByRole('button', { name: 'Abrir un agente' }).click()
          await expect(app.locator('.tab-panel:visible .agent-panel')).toBeVisible()
          await expect(app.locator('.tab-panel:visible .pane')).toHaveCount(1)
          await expect(app.locator('main .welcome')).toHaveCount(0)
          await checks(app, 'agente-tras-bienvenida', size.name)
        } finally {
          await context.close()
        }
        const other = await Stack.start()
        const second = await open(browser, other, size)
        try {
          await second.app.getByRole('button', { name: 'Crear un espacio' }).click()
          await expect(second.app.locator('.tab-panel:visible .pane')).toHaveCount(1)
          await expect(second.app.locator('main .welcome')).toHaveCount(0)
        } finally {
          await second.context.close()
          await other.dispose()
        }
      })

      test('espacio sin pestañas: mensaje con icono y dos acciones', async ({ browser, stack }) => {
        await stack.nexo(['new', '--workspace', 'e2e', '--name', 'una', ...SLEEP])
        const { app, context } = await open(browser, stack, size)
        try {
          await expect(app.getByRole('tab', { name: 'una' })).toBeVisible()
          await stack.nexo(['close', 'una'])
          const empty = app.locator('main .stage-empty')
          await expect(empty.getByText('Este espacio no tiene pestañas.')).toBeVisible()
          await expect(empty.locator('.empty-icon svg')).toBeVisible()
          await checks(app, 'espacio-sin-pestanas', size.name)
          await empty.getByRole('button', { name: 'Nueva terminal' }).click()
          await expect(app.locator('.tab-panel:visible .pane')).toHaveCount(1)
        } finally {
          await context.close()
        }
      })

      test('listas vacías: historial, memoria, mascotas y límites explican qué pasa', async ({
        browser,
        stack,
      }) => {
        const { app, context } = await open(browser, stack, size)
        try {
          await app.getByRole('button', { name: 'Historial' }).click()
          const history = app.getByRole('dialog', { name: 'Historial' })
          await expect(history.locator('.history-empty .empty-icon svg')).toBeVisible()
          await expect(history.getByText('No hay sesiones anteriores.')).toBeVisible()
          await checks(app, 'historial-vacio', size.name)
          await app.keyboard.press('Escape')

          await app.getByRole('button', { name: /^Memoria/ }).click()
          const memory = app.getByRole('dialog', { name: 'Memoria' })
          await expect(memory.locator('.memory-empty .empty-icon svg')).toBeVisible()
          await expect(memory.getByText('Sin carpeta que mostrar')).toBeVisible()
          await checks(app, 'memoria-sin-carpeta', size.name)
          await app.keyboard.press('Escape')

          await app.getByRole('button', { name: 'Mascota', exact: true }).click()
          const companions = app.getByRole('dialog', { name: 'Mascota' })
          await expect(companions.locator('.companion-empty .empty-icon svg')).toBeVisible()
          await expect(companions.getByText('Aún no hay mascotas')).toBeVisible()
          // La ruta real donde copiar un paquete, con su botón (no «docs/mascotas.md» ni un «directorio de datos»).
          await expect(companions.locator('.companion-folder-path')).toHaveText(
            join(stack.dir, 'companions'),
          )
          await expect(companions.getByRole('button', { name: 'Copiar la ruta' })).toBeVisible()
          await expect(companions).not.toContainText('docs/mascotas.md')
          await checks(app, 'mascotas-vacias', size.name)
          await app.keyboard.press('Escape')

          await app.locator('.limits-empty .limits-toggle').click()
          const limits = app.locator('.limits-detail')
          await expect(limits.getByText('Aún no hay datos de límites')).toBeVisible()
          await expect(limits.locator('.empty-icon svg')).toBeVisible()
          await checks(app, 'limites-vacios', size.name)
          await app.keyboard.press('Escape')
          await expect(app.locator('.limits-detail')).toHaveCount(0)
        } finally {
          await context.close()
        }
      })

      test('la ayuda se descubre desde la barra de estado y desde la bienvenida', async ({
        browser,
        stack,
      }) => {
        const { app, context } = await open(browser, stack, size)
        try {
          await app.getByRole('button', { name: 'Ayuda' }).click()
          await expect(app.getByRole('dialog', { name: 'Atajos de teclado' })).toBeVisible()
          await checks(app, 'ayuda', size.name)
          await app.keyboard.press('Escape')
          await expect(app.getByRole('dialog', { name: 'Atajos de teclado' })).toHaveCount(0)
          // Con altura suficiente la bienvenida enseña los atajos y un enlace a todos; si no cabe, queda la barra.
          if (size.height >= 720) {
            await app.getByRole('button', { name: 'Ver todos los atajos' }).click()
            await expect(app.getByRole('dialog', { name: 'Atajos de teclado' })).toBeVisible()
          }
        } finally {
          await context.close()
        }
      })

      for (const state of PROVIDER_STATES) {
        test(`proveedor ${state.name}: el aviso dice qué falta y cómo resolverlo`, async ({
          browser,
        }) => {
          const stack = await Stack.start(state.env)
          const { app, context } = await open(browser, stack, size)
          try {
            await app.getByRole('button', { name: 'Crear un espacio' }).click()
            await expect(app.getByRole('tab')).toHaveCount(1)
            await app.getByRole('button', { name: 'Nueva pestaña de agente' }).click()
            const panel = app.locator('.tab-panel:visible .agent-panel')
            await expect(panel.getByLabel('Proveedor').locator('option[disabled]')).toHaveCount(1)
            // El motivo completo, en la lista del panel o, en ventanas bajas, en el título del aviso.
            const reason = await panel
              .getByLabel('Proveedor')
              .locator('option[disabled]')
              .getAttribute('title')
            for (const pattern of state.says) expect(reason ?? '').toMatch(pattern)
            if (size.height >= 720) {
              const list = panel.locator('.agent-empty [role="note"]')
              await expect(list).toHaveCount(1)
              for (const pattern of state.says) await expect(list).toHaveText(pattern)
            }
            // Nunca se pide una credencial a Nexo.
            await expect(app.locator('input[type="password"]')).toHaveCount(0)
            await checks(app, `proveedor-${state.name}`, size.name)
          } finally {
            await context.close()
            await stack.dispose()
          }
        })
      }

      test('todos los proveedores no disponibles a la vez: lista completa y volver a comprobar', async ({
        browser,
      }) => {
        const stack = await Stack.start({
          NEXO_AGENT_PROVIDERS: 'claude,codex,gemini,antigravity,ollama',
          NEXO_CLAUDE_EXECUTABLE: NO,
          NEXO_CODEX_EXECUTABLE: NO,
          NEXO_ACP_AGENTS: acp(NO),
          NEXO_AGY_EXECUTABLE: NO,
          NEXO_OLLAMA_URL: 'http://127.0.0.1:1',
        })
        const { app, context } = await open(browser, stack, size)
        try {
          await app.getByRole('button', { name: 'Crear un espacio' }).click()
          await expect(app.getByRole('tab')).toHaveCount(1)
          await app.getByRole('button', { name: 'Nueva pestaña de agente' }).click()
          const empty = app.locator('.tab-panel:visible .agent-empty')
          await expect(empty.getByText('Aún no puedes abrir un agente')).toBeVisible()
          await expect(empty.getByRole('note')).toHaveCount(5)
          await expect(empty.getByRole('button', { name: 'Volver a comprobar' })).toBeVisible()
          // Sin proveedor no hay redactor: no se puede escribir nada que no vaya a ir a ningún sitio.
          await expect(app.locator('.tab-panel:visible .composer')).toHaveCount(0)
          // «Volver a comprobar» se ve sin desplazar a 1280×720 (a 480×360 queda arriba de la lista).
          const recheck = await empty
            .getByRole('button', { name: 'Volver a comprobar' })
            .boundingBox()
          const panelBox = await app.locator('.tab-panel:visible .agent-panel').boundingBox()
          if (recheck === null || panelBox === null) throw new Error('sin caja')
          expect(recheck.y + recheck.height).toBeLessThanOrEqual(panelBox.y + panelBox.height)
          await checks(app, 'proveedores-todos-no-disponibles', size.name)
        } finally {
          await context.close()
          await stack.dispose()
        }
      })
    })
  }

  test('daemon que tarda en arrancar: se espera con aviso, se reintenta solo y entra sin recargar', async ({
    browser,
    stack,
  }) => {
    // Simula el shell de Tauri: `daemon_info` entrega el puerto del daemon (con un token que aún no vale) mientras no
    // está en marcha, y el real cuando arranca.
    const context = await browser.newContext({ viewport: { width: 480, height: 360 } })
    const app = await context.newPage()
    try {
      await app.exposeFunction('__nexoDaemonInfo', () => ({
        port: stack.port,
        token: stack.running ? stack.token : 'x'.repeat(32),
      }))
      await app.addInitScript(() => {
        const w = globalThis as unknown as { __TAURI__: unknown; __nexoDaemonInfo: () => unknown }
        w.__TAURI__ = { core: { invoke: () => w.__nexoDaemonInfo() } }
        globalThis.__NEXO_E2E__ = true
      })
      await stack.killDaemon()
      await app.goto(WEB_ORIGIN)
      const screen = app.locator('main.status-screen')
      await expect(screen.getByText('Conectando con el daemon…')).toBeVisible()
      await expect(screen.getByText('El daemon tarda en responder')).toBeVisible({
        timeout: 20_000,
      })
      await expect(screen.locator('.empty-icon svg')).toBeVisible()
      await checks(app, 'daemon-tarda-en-arrancar', '480x360')
      await stack.startDaemon()
      await expect(app.locator('main .welcome')).toBeVisible({ timeout: 45_000 })
    } finally {
      await context.close()
    }
  })

  test('daemon caído para siempre: tras reintentar ofrece «Reintentar» y explica qué hacer', async ({
    browser,
    stack,
  }) => {
    test.setTimeout(120_000)
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
    const app = await context.newPage()
    try {
      await app.exposeFunction('__nexoDaemonInfo', () => ({
        port: stack.port,
        token: stack.running ? stack.token : 'x'.repeat(32),
      }))
      await app.addInitScript(() => {
        const w = globalThis as unknown as { __TAURI__: unknown; __nexoDaemonInfo: () => unknown }
        w.__TAURI__ = { core: { invoke: () => w.__nexoDaemonInfo() } }
        globalThis.__NEXO_E2E__ = true
      })
      await stack.killDaemon()
      await app.goto(WEB_ORIGIN)
      const screen = app.locator('main.status-screen')
      await expect(screen.getByText('Sin conexión con el daemon')).toBeVisible({ timeout: 60_000 })
      await expect(screen.getByText(/arranca «pnpm dev:web»/)).toBeVisible()
      await checks(app, 'daemon-caido', '1280x720')
      await stack.startDaemon()
      await sleep(200)
      await screen.getByRole('button', { name: 'Reintentar' }).click()
      await expect(app.locator('main .welcome')).toBeVisible({ timeout: 45_000 })
    } finally {
      await context.close()
    }
  })

  test('daemon que se cae con la interfaz abierta: franja con icono y reconexión', async ({
    browser,
    stack,
  }) => {
    const { app, context } = await open(browser, stack, { width: 480, height: 360 })
    try {
      await expect(app.locator('main .welcome')).toBeVisible()
      await stack.killDaemon()
      const banner = app.locator('.banner')
      await expect(banner).toBeVisible()
      await expect(banner.locator('svg.icon')).toBeVisible()
      await checks(app, 'daemon-se-cae', '480x360')
    } finally {
      await context.close()
      await stack.startDaemon()
    }
  })
})

type Rect = { x: number; y: number; width: number; height: number }
const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width - 0.01 &&
  b.x < a.x + a.width - 0.01 &&
  a.y < b.y + b.height - 0.01 &&
  b.y < a.y + a.height - 0.01

/** Amplía ×3 (sin suavizar) un recorte PNG: se abre en una página aparte y se fotografía. */
async function zoom3(browser: Browser, png: Buffer, out: string): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } })
  const page = await context.newPage()
  try {
    await page.setContent(
      `<body style="margin:0;background:#000"><img id="i" style="image-rendering:pixelated" src="data:image/png;base64,${png.toString('base64')}"></body>`,
    )
    const img = page.locator('#i')
    const size = await img.evaluate((el) => {
      const i = el as HTMLImageElement
      return { w: i.naturalWidth, h: i.naturalHeight }
    })
    await img.evaluate((el, s) => {
      const i = el as HTMLImageElement
      i.style.width = `${s.w * 3}px`
      i.style.height = `${s.h * 3}px`
    }, size)
    await img.screenshot({ path: out })
  } finally {
    await context.close()
  }
}

/** Instala Robi (el paquete de `examples/companions/robi`) en el daemon y lo elige. */
async function selectRobi(stack: Stack): Promise<void> {
  for (const [rel, data] of Object.entries(robiPackage())) {
    const file = join(stack.dir, 'companions', 'robi', ...rel.split('/'))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, data)
  }
  await stack.nexo(['companion', 'select', 'robi'])
  await stack.nexo(['new', '--workspace', 'e2e', '--name', 'base', ...SLEEP])
}

test.describe('mascota Robi a nivel de píxel (#99)', () => {
  for (const dsf of [1, 1.25, 1.5]) {
    test(`escala ${dsf}: centrada y sin tapar nada ni el botón de cerrar`, async ({
      browser,
      stack,
    }) => {
      await selectRobi(stack)
      const context = await browser.newContext({
        viewport: { width: 1280, height: 720 },
        deviceScaleFactor: dsf,
      })
      const app = await context.newPage()
      const problems: string[] = []
      try {
        await app.addInitScript(() => {
          globalThis.__NEXO_E2E__ = true
        })
        await app.goto(stack.url())
        const dock = app.locator('.companion-dock')
        await expect(dock).toBeVisible()
        await expect(dock.locator('img')).toHaveAttribute('alt', /^Robi: /)
        await app.waitForTimeout(400)
        const m = await app.evaluate(() => {
          const r = (sel: string) => {
            const b = document.querySelector(sel)?.getBoundingClientRect()
            return b === undefined
              ? undefined
              : { x: b.x, y: b.y, width: b.width, height: b.height }
          }
          const img = document.querySelector<HTMLImageElement>('.companion-dock img')
          return {
            dock: r('.companion-dock'),
            art: r('.companion-art'),
            img: r('.companion-dock img'),
            hide: r('.companion-hide'),
            main: r('.main'),
            list: r('.ws-list'),
            statusbar: r('.statusbar'),
            decoded: img?.complete === true && (img?.naturalWidth ?? 0) > 0,
          }
        })
        if (!(m.dock && m.art && m.img && m.hide && m.main && m.statusbar))
          throw new Error('sin cajas')
        expect(m.decoded, 'imagen decodificada').toBe(true)
        // Centrado: el dibujo en su recuadro y el recuadro en la columna.
        const cx = (b: Rect) => b.x + b.width / 2
        const cy = (b: Rect) => b.y + b.height / 2
        if (Math.abs(cx(m.img) - cx(m.art)) > 0.5) problems.push('dibujo descentrado (x)')
        if (Math.abs(cy(m.img) - cy(m.art)) > 0.5) problems.push('dibujo descentrado (y)')
        if (Math.abs(cx(m.art) - cx(m.dock)) > 0.5) problems.push('recuadro descentrado')
        // El dibujo es un SVG de 96 unidades a 96 px CSS: una unidad por píxel CSS.
        if (m.img.width !== 96 || m.img.height !== 96)
          problems.push(`tamaño ${m.img.width}×${m.img.height}`)
        // El botón de cerrar queda dentro de la columna y no pisa el dibujo.
        if (overlaps(m.hide, m.art)) problems.push('el botón de cerrar pisa el dibujo')
        if (m.hide.x + m.hide.width > m.dock.x + m.dock.width + 0.01)
          problems.push('el botón de cerrar se sale')
        // No tapa nada: ni la lista de espacios, ni la zona principal, ni la barra de estado.
        for (const [name, b] of Object.entries({
          principal: m.main,
          lista: m.list,
          estado: m.statusbar,
        })) {
          if (b !== undefined && overlaps(m.dock, b)) problems.push(`se solapa con ${name}`)
        }
        if (m.dock.y + m.dock.height > 720 + 0.01) problems.push('se sale por abajo')
        if (CAPTURAS !== undefined) {
          const out = resolve(CAPTURAS)
          mkdirSync(out, { recursive: true })
          for (const [name, loc] of [
            ['mascota', dock.locator('.companion-art')],
            ['contenedor', dock],
          ] as const) {
            const png = await loc.screenshot()
            writeFileSync(join(out, `dsf${dsf}__${name}.png`), png)
            await zoom3(browser, png, join(out, `dsf${dsf}__${name}-x3.png`))
          }
        }
        expect(problems, `escala ${dsf}`).toEqual([])
      } finally {
        await context.close()
      }
    })
  }

  test('en ventanas bajas (< 520 px) la mascota se oculta sin dejar huecos', async ({
    browser,
    stack,
  }) => {
    await selectRobi(stack)
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
    const app = await context.newPage()
    try {
      await app.addInitScript(() => {
        globalThis.__NEXO_E2E__ = true
      })
      await app.goto(stack.url())
      await expect(app.locator('.companion-dock')).toBeVisible()
      await app.setViewportSize({ width: 1280, height: 500 })
      await expect(app.locator('.companion-dock')).toBeHidden()
      // La barra de espacios ocupa toda la columna: la mascota oculta no deja un hueco.
      const side = await app.locator('.side-column').boundingBox()
      const sidebar = await app.locator('.sidebar').boundingBox()
      expect(side?.height).toBeCloseTo(sidebar?.height ?? -1, 0)
      // Con la barra colapsada solo queda el carril de la mascota: sin mascota visible no debe ocupar una columna.
      await app.getByRole('button', { name: 'Ocultar espacios' }).click()
      await app.waitForTimeout(300)
      const main = await app.locator('.main').boundingBox()
      expect(main?.x ?? 999).toBeLessThanOrEqual(1)
      await app.setViewportSize({ width: 1280, height: 720 })
      await expect(app.locator('.companion-dock')).toBeVisible()
    } finally {
      await context.close()
    }
  })
})
