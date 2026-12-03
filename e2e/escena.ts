import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { FAKE_CODEX } from './providers.ts'
import { robiPackage } from './robi.ts'
import { ECHO_SCRIPT, expect, Stack } from './stack.ts'

/**
 * Escena y vistas compartidas por las especificaciones que recorren toda la interfaz (equipos #85, accesibilidad #94). Es la
 * escena que construía `equipos.spec.ts`: terminales divididas, agentes con permiso y pregunta, visor,
 * historial, memoria, mascota y límites. Vive aparte para no importar una especificación desde otra.
 */

const MEMORY_FILLER = 'Usamos pnpm y Biome en este proyecto. '.repeat(120)
const LONG = 'a'.repeat(260)
const CODE_MESSAGE = [
  'Revisa esto:',
  '',
  '```ts',
  `const resumen = calcularResumenDelCarrito(lineas, { moneda: 'PEN', descuento: 0.15, redondeo: '${LONG}' })`,
  'export function total(items: Item[]): number {',
  '  return items.reduce((acc, item) => acc + item.precio * item.cantidad, 0)',
  '}',
  '```',
  '',
  '| Módulo | Pruebas | Cobertura | Observaciones |',
  '|---|---:|---:|---|',
  '| carrito | 42 | 96 % | Falta cubrir el redondeo de descuentos acumulados en pedidos grandes |',
  '',
  `Y una ruta enorme: https://ejemplo.test/${LONG}/fin`,
].join('\n')

export type Scene = { stack: Stack; dir: string; tmp: string }

async function sendRetrying(stack: Stack, sessionId: string, text: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
    const r = await stack.nexo(['agent', 'send', sessionId, '--stdin'], { input: text })
    if (r.code === 0) return
    if (!/BUSY|turno en curso/i.test(r.stderr)) throw new Error(`agent send: ${r.stderr}`)
    await new Promise((ok) => setTimeout(ok, 250))
  }
  throw new Error('agent send: el agente sigue ocupado')
}

export async function buildScene(): Promise<Scene> {
  const tmp = mkdtempSync(join(tmpdir(), 'nexo-e2e-equipos-'))
  const dir = join(tmp, 'tienda-web')
  mkdirSync(dir)
  writeFileSync(
    join(dir, 'LEEME.md'),
    `# Tienda web\n\nCatálogo y carrito.\n\n- \`src/carrito.ts\`\n- \`src/pagos.ts\`\n\n\`\`\`ts\nconst x = '${LONG}'\n\`\`\`\n\n| Módulo | Pruebas | Cobertura |\n|---|---:|---:|\n| carrito | 42 | 96 % |\n| pagos | 18 | 91 % |\n\n${'Texto de relleno para el visor. '.repeat(60)}\n`,
  )
  writeFileSync(
    join(dir, 'larga.ts'),
    `${Array.from({ length: 80 }, (_, i) => `export const linea${i} = '${'x'.repeat(i % 7 === 0 ? 220 : 30)}'`).join('\n')}\n`,
  )
  const now = Math.floor(Date.now() / 1000)
  const thread = (title: string, minutesAgo: number, user: string, agent: string) => {
    const updated = now - minutesAgo * 60
    const id = `00000000-0000-4000-8000-${String(minutesAgo).padStart(12, '0')}`
    return {
      id,
      name: title,
      preview: user,
      cwd: dir,
      createdAt: updated - 600,
      updatedAt: updated,
      modelProvider: 'openai',
      source: 'cli',
      status: { type: 'notLoaded' },
      turns: [
        {
          id: `${id}-t`,
          status: 'completed',
          items: [
            {
              type: 'userMessage',
              id: `${id}-u`,
              content: [{ type: 'text', text: user, text_elements: [] }],
            },
            { type: 'agentMessage', id: `${id}-a`, text: agent },
          ],
        },
      ],
    }
  }
  const threadsFile = join(tmp, 'threads.json')
  writeFileSync(
    threadsFile,
    JSON.stringify([
      thread(
        'Corregir las pruebas del carrito',
        12,
        'Las pruebas fallan en CI.',
        'Era un redondeo.',
      ),
      thread(
        'Documentar la API de pagos con un título bastante largo para comprobar el recorte en todas partes',
        60 * 26,
        'Escribe la guía de la API.',
        `Guía escrita. ${LONG}`,
      ),
    ]),
  )
  const limitsFile = join(tmp, 'limits.json')
  writeFileSync(
    limitsFile,
    JSON.stringify({
      rateLimits: {
        limitId: 'codex',
        primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: now + 7200 },
        secondary: { usedPercent: 7, windowDurationMins: 10080, resetsAt: now + 72 * 3600 },
      },
    }),
  )
  const stack = await Stack.start({
    NEXO_AGENT_PROVIDERS: 'fake,codex',
    NEXO_CODEX_EXECUTABLE: FAKE_CODEX,
    FAKE_CODEX_THREADS_FILE: threadsFile,
    FAKE_CODEX_LIMITS_FILE: limitsFile,
    NEXO_MEMORY: 'on',
    NEXO_MEMORY_SUMMARIZER: 'fake',
    NEXO_MEMORY_OBSERVER_TOKENS: '500',
    NEXO_MEMORY_REFLECTOR_TOKENS: '100000',
  })
  for (const [rel, data] of Object.entries(robiPackage())) {
    const file = join(stack.dir, 'companions', 'robi', ...rel.split('/'))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, data)
  }
  const sh = ['--', process.execPath, '-e']
  const make = (name: string, workspace = 'tienda-web') =>
    stack.json<{ paneId: string; tabId: string }>([
      'new',
      '--cwd',
      dir,
      '--workspace',
      workspace,
      '--name',
      name,
      ...sh,
      ECHO_SCRIPT,
    ])
  const split = (from: string, side: '--right' | '--down') =>
    stack.json<{ paneId: string }>(['split', from, side, ...sh, ECHO_SCRIPT])

  // Tres paneles (derecha y abajo).
  const base = await make('base')
  const right = await split(base.paneId, '--right')
  await split(right.paneId, '--down')
  // Anidado: fila de [columna de dos, columna de [panel, fila de dos]].
  const nested = await make('anidado')
  const n2 = await split(nested.paneId, '--down')
  const n3 = await split(nested.paneId, '--right')
  const n4 = await split(n3.paneId, '--down')
  await split(n4.paneId, '--right')
  await split(n2.paneId, '--right')
  const viewer = await make('visor')
  const code = await make('visor con un título muy largo para el código')
  const opened = await stack.nexo(['open', join(dir, 'LEEME.md'), '--pane', viewer.paneId])
  if (opened.code !== 0) throw new Error(`nexo open: ${opened.stderr}`)
  const opened2 = await stack.nexo(['open', join(dir, 'larga.ts'), '--pane', code.paneId])
  if (opened2.code !== 0) throw new Error(`nexo open: ${opened2.stderr}`)

  const agent = async (name: string) =>
    (
      await stack.json<{ sessionId: string }>([
        'agent',
        'new',
        '--provider',
        'fake',
        '--cwd',
        dir,
        '--name',
        name,
      ])
    ).sessionId
  const chat = await agent('conversacion')
  for (const text of ['charla 25', CODE_MESSAGE, 'editar', 'ansi', 'charla 6'])
    await sendRetrying(stack, chat, text)
  const perm = await agent('permiso')
  await sendRetrying(stack, perm, 'permiso')
  const ask = await agent('pregunta')
  await sendRetrying(stack, ask, 'pregunta')
  const mem = await agent('memoria')
  for (const text of [`Elegimos pnpm. ${MEMORY_FILLER}`, `Biome formatea todo. ${MEMORY_FILLER}`])
    await sendRetrying(stack, mem, text)
  await expect
    .poll(
      async () =>
        (await stack.json<{ observations: unknown[] }>(['memory', 'ls', '--cwd', dir])).observations
          .length,
      { timeout: 60_000 },
    )
    .toBeGreaterThan(0)

  // Un segundo espacio con muchas pestañas de título largo.
  for (let i = 1; i <= 14; i++) {
    await make(
      i % 3 === 0 ? `Pestaña número ${i} con un título bastante largo` : `pestaña ${i}`,
      'muchas',
    )
  }
  const selected = await stack.nexo(['companion', 'select', 'robi'])
  if (selected.code !== 0) throw new Error(`companion select: ${selected.stderr}`)
  return { stack, dir, tmp }
}

export const tab = (app: Page, name: string) => app.locator(`button[role="tab"][title="${name}"]`)
export const dialog = (app: Page, name: string) => app.getByRole('dialog', { name })
export const narrow = (app: Page) => (app.viewportSize()?.width ?? 1280) < 760

async function closeDialog(app: Page, name: string): Promise<void> {
  await dialog(app, name).getByRole('button', { name: 'Cerrar' }).click()
  await expect(dialog(app, name)).toHaveCount(0)
}

/** Abre una pestaña del espacio actual y espera a que su panel esté a la vista. */
export async function openTab(app: Page, name: string): Promise<void> {
  await tab(app, name).click()
  await expect(app.locator('.tab-panel:visible')).toHaveCount(1)
}

/** En estrecho la lista de espacios está en el cajón: se abre si no lo está. */
export async function openDrawer(app: Page): Promise<void> {
  if (!narrow(app)) return
  const drawer = app.getByRole('dialog', { name: 'Menú de espacios' })
  if (!(await drawer.isVisible()))
    await app.getByRole('button', { name: 'Mostrar espacios' }).click()
  await expect(drawer).toBeVisible()
}

export async function closeDrawer(app: Page): Promise<void> {
  const drawer = app.getByRole('dialog', { name: 'Menú de espacios' })
  // El Escape solo llega si el foco está dentro del cajón: el botón de cerrar sirve siempre.
  if (await drawer.isVisible())
    await drawer.getByRole('button', { name: 'Cerrar el menú de espacios' }).click()
  await expect(drawer).toHaveCount(0)
}

export type View = {
  name: string
  only?: 'narrow' | 'wide'
  enter: (app: Page) => Promise<void>
  leave?: (app: Page) => Promise<void>
}

const press = async (app: Page, key: string) => {
  await app.keyboard.press(key)
}

export const VIEWS: View[] = [
  {
    name: 'terminal-3-paneles',
    enter: async (app) => {
      await openTab(app, 'base')
      await expect(app.locator('.tab-panel:visible .pane')).toHaveCount(3)
    },
  },
  {
    name: 'terminal-anidado',
    enter: async (app) => {
      await openTab(app, 'anidado')
      await expect(app.locator('.tab-panel:visible .pane')).toHaveCount(6)
    },
  },
  {
    name: 'agente-conversacion',
    enter: async (app) => {
      await openTab(app, 'conversacion')
      await expect(app.locator('.tab-panel:visible .blk-text').first()).toBeVisible()
    },
  },
  {
    name: 'agente-compositor-largo',
    enter: async (app) => {
      await openTab(app, 'conversacion')
      await app
        .locator('.tab-panel:visible')
        .getByLabel('Mensaje para el agente')
        .fill(
          Array.from({ length: 14 }, (_, i) => `línea ${i} ${'palabra '.repeat(30)}`).join('\n'),
        )
    },
    leave: async (app) => {
      await app.locator('.tab-panel:visible').getByLabel('Mensaje para el agente').fill('')
    },
  },
  {
    name: 'agente-permiso',
    enter: async (app) => {
      await openTab(app, 'permiso')
      await expect(app.locator('.tab-panel:visible .perm.pending')).toBeVisible()
    },
  },
  {
    // El aviso de error (Toast) solo sale cuando una acción falla. Se pinta su marcado (el de Overlays.tsx, en el
    // mismo contenedor) sobre un agente para comprobar que no tapa el compositor; desaparece al salir.
    name: 'aviso-error',
    enter: async (app) => {
      await openTab(app, 'permiso')
      await app.evaluate(
        (message) => {
          const toast = document.createElement('div')
          toast.className = 'toast'
          toast.setAttribute('role', 'alert')
          const text = document.createElement('span')
          text.textContent = message
          const dismiss = document.createElement('button')
          dismiss.type = 'button'
          dismiss.className = 'text-button'
          dismiss.textContent = 'Descartar'
          toast.append(text, dismiss)
          document.querySelector('.workbench')?.append(toast)
        },
        `No se pudo dividir el panel: la terminal todavía está arrancando en /home/alguien/proyectos/${'carpeta-'.repeat(6)}fin`,
      )
      await expect(app.locator('.toast')).toBeVisible()
    },
    leave: async (app) => {
      await app.evaluate(() => document.querySelector('.toast')?.remove())
    },
  },
  {
    name: 'agente-pregunta',
    enter: async (app) => {
      await openTab(app, 'pregunta')
      await expect(app.locator('.tab-panel:visible form.ask.pending')).toBeVisible()
    },
  },
  {
    name: 'agente-nuevo',
    enter: async (app) => {
      await app.getByRole('button', { name: 'Nueva pestaña de agente' }).click()
      await expect(app.getByLabel('Proveedor')).toBeVisible()
    },
    leave: async (app) => {
      await app.locator('.tab-wrap.selected .tab-close').click()
    },
  },
  {
    name: 'visor-markdown',
    enter: async (app) => {
      await openTab(app, 'visor')
      await expect(app.locator('[data-testid="viewer"]:visible')).toContainText('Tienda web')
    },
  },
  {
    name: 'visor-codigo',
    enter: async (app) => {
      await openTab(app, 'visor con un título muy largo para el código')
      await expect(app.locator('[data-testid="viewer"]:visible')).toContainText('linea1')
    },
  },
  {
    name: 'historial',
    enter: async (app) => {
      await app.getByRole('button', { name: 'Historial' }).click()
      await expect(dialog(app, 'Historial').locator('.history-session').first()).toBeVisible()
    },
    leave: (app) => closeDialog(app, 'Historial'),
  },
  {
    name: 'historial-sesion',
    enter: async (app) => {
      await app.getByRole('button', { name: 'Historial' }).click()
      await dialog(app, 'Historial')
        .getByRole('button', { name: 'Ver', exact: true })
        .first()
        .click()
      await expect(dialog(app, 'Historial').locator('.history-session-head')).toBeVisible()
    },
    leave: (app) => closeDialog(app, 'Historial'),
  },
  {
    name: 'historial-busqueda-vacia',
    enter: async (app) => {
      await app.getByRole('button', { name: 'Historial' }).click()
      await dialog(app, 'Historial')
        .getByRole('searchbox', { name: 'Buscar' })
        .fill('zzzz sin resultados')
      await expect(dialog(app, 'Historial').getByText('Ninguna sesión coincide')).toBeVisible()
    },
    leave: (app) => closeDialog(app, 'Historial'),
  },
  {
    name: 'memoria',
    enter: async (app) => {
      await app.getByRole('button', { name: /^Memoria/ }).click()
      await expect(dialog(app, 'Memoria').locator('.memory-cost')).toContainText('Observador')
    },
    leave: (app) => closeDialog(app, 'Memoria'),
  },
  {
    name: 'mascota-dialogo',
    enter: async (app) => {
      await app.getByRole('button', { name: 'Mascota', exact: true }).click()
      await expect(dialog(app, 'Mascota').locator('.companion-choice').nth(1)).toBeVisible()
    },
    leave: (app) => closeDialog(app, 'Mascota'),
  },
  {
    name: 'limites',
    enter: async (app) => {
      await app.locator('.limits-toggle').click()
      await expect(app.locator('.limits-detail')).toBeVisible()
    },
    leave: async (app) => {
      await press(app, 'Escape')
      await expect(app.locator('.limits-detail')).toHaveCount(0)
    },
  },
  {
    name: 'ayuda',
    enter: async (app) => {
      await press(app, 'Control+Shift+P')
      await expect(dialog(app, 'Atajos de teclado')).toBeVisible()
    },
    leave: async (app) => {
      await press(app, 'Escape')
      await expect(dialog(app, 'Atajos de teclado')).toHaveCount(0)
    },
  },
  {
    name: 'busqueda-terminal',
    enter: async (app) => {
      await openTab(app, 'base')
      await app.locator('.tab-panel:visible .pane').first().click()
      await press(app, 'Control+Shift+F')
      await expect(app.locator('.searchbar')).toBeVisible()
    },
    leave: async (app) => {
      await press(app, 'Escape')
    },
  },
  {
    name: 'cajon',
    only: 'narrow',
    enter: async (app) => {
      await app.getByRole('button', { name: 'Mostrar espacios' }).click()
      await expect(app.getByRole('dialog', { name: 'Menú de espacios' })).toBeVisible()
    },
    leave: async (app) => {
      await press(app, 'Escape')
      await expect(app.getByRole('dialog', { name: 'Menú de espacios' })).toHaveCount(0)
    },
  },
  {
    name: 'muchas-pestanas',
    enter: async (app) => {
      await openDrawer(app)
      await app.locator('.tab-row', { hasText: /^pestaña 1$/ }).click()
      await closeDrawer(app)
      await expect(tab(app, 'pestaña 1')).toBeAttached()
    },
    leave: async (app) => {
      await openDrawer(app)
      await app.locator('.tab-row', { hasText: /^base$/ }).click()
      await closeDrawer(app)
      await expect(tab(app, 'base')).toBeAttached()
    },
  },
  {
    name: 'barra-colapsada',
    only: 'wide',
    enter: async (app) => {
      await app.getByRole('button', { name: 'Ocultar espacios' }).click()
      // Con menos de 520 px de alto la mascota se esconde sola (companion.css) y el carril desaparece con ella.
      if ((app.viewportSize()?.height ?? 0) < 520) return
      await expect(app.locator('.side-column.rail .companion-dock')).toBeVisible()
    },
    leave: async (app) => {
      await app.getByRole('button', { name: 'Mostrar espacios' }).click()
      await expect(app.getByRole('navigation', { name: 'Espacios de trabajo' })).toBeVisible()
    },
  },
  {
    name: 'mascota-oculta',
    enter: async (app) => {
      // En ventanas bajas (< 520 px) la mascota se esconde sola (companion.css).
      if ((app.viewportSize()?.height ?? 0) < 520) return
      // En estrecho la mascota vive en el cajón.
      await openDrawer(app)
      await app.getByRole('button', { name: 'Ocultar la mascota' }).first().click()
      await expect(app.locator('.companion-dock')).toHaveCount(0)
      await closeDrawer(app)
    },
    leave: async (app) => {
      await app.reload()
      await expect(tab(app, 'base')).toBeAttached()
    },
  },
]
