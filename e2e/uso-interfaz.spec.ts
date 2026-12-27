import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { ECHO_SCRIPT, expect, type Stack, test } from './stack.ts'

/**
 * Uso diario de la interfaz contra un daemon real: carpeta de los espacios, carpeta rechazada en el redactor, avisos del
 * agente dentro del panel, confirmación al cerrar con un agente trabajando y «Atrás» en el visor.
 */

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'nexo-e2e-uso-')))
  mkdirSync(join(dir, 'otra'))
  writeFileSync(join(dir, 'LEEME.md'), '# Primero\n\nVer la [guía](guia.md).')
  writeFileSync(join(dir, 'guia.md'), '# Guía\n\nSegundo documento.')
})
test.afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

async function openAgentTab(stack: Stack, app: Page): Promise<void> {
  await stack.newTab('base', ECHO_SCRIPT)
  await app.goto(stack.url())
  await expect(app.getByRole('tab', { name: 'base' })).toBeVisible()
  await app.getByRole('button', { name: 'Nueva pestaña de agente' }).click()
  await expect(app.locator('.agent-panel')).toBeVisible()
  await expect(app.getByLabel('Proveedor')).toBeVisible()
}

test.describe('uso de la interfaz', () => {
  test('un espacio se crea con carpeta, el daemon rechaza una mala junto al campo y se cambia o se quita', async ({
    stack,
    app,
  }) => {
    await app.goto(stack.url())
    await app.getByRole('button', { name: 'Nuevo espacio' }).click()
    const field = app.getByRole('textbox', { name: 'Carpeta del espacio nuevo (opcional)' })
    await expect(field).toBeFocused()
    await field.fill('relativa')
    await field.press('Enter')
    await expect(app.locator('.ws-create [role="alert"]')).toHaveText('la ruta debe ser absoluta')
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await field.fill(dir)
    await field.press('Enter')
    await expect(app.locator('.ws-create')).toHaveCount(0)
    const folder = app.locator('.ws-folder')
    await expect(folder).toContainText(dir)

    await folder.click()
    const change = app.getByRole('textbox', { name: /Cambiar la carpeta del espacio/ })
    await change.fill(join(dir, 'no-existe'))
    await change.press('Enter')
    await expect(app.locator('.sidebar .folder-field [role="alert"]')).toHaveText(
      'la carpeta no existe o no es un directorio',
    )
    await change.fill(join(dir, 'otra'))
    await change.press('Enter')
    await expect(folder).toContainText(join(dir, 'otra'))
    await expect
      .poll(
        async () =>
          (await stack.json<{ workspaces: { cwd?: string }[] }>(['ls'])).workspaces[0]?.cwd,
      )
      .toBe(join(dir, 'otra'))

    await folder.click()
    await app.getByRole('button', { name: 'Quitar carpeta' }).click()
    await expect(folder).toContainText('Carpeta predeterminada')
  })

  test('una carpeta inexistente en el redactor se explica junto al campo y no crea la sesión', async ({
    stack,
    app,
  }) => {
    await openAgentTab(stack, app)
    await app.getByLabel('Carpeta', { exact: true }).fill(join(dir, 'borrada'))
    const message = app.getByLabel('Mensaje para el agente')
    await message.fill('hola')
    await message.press('Enter')
    const error = app.locator('.chip-cwd-error[role="alert"]')
    await expect(error).toHaveText('la carpeta no existe o no es un directorio')
    await expect(app.getByLabel('Carpeta', { exact: true })).toHaveAttribute('aria-invalid', 'true')
    await expect(message).toHaveValue('hola')
    await app.getByLabel('Carpeta', { exact: true }).fill(dir)
    await expect(error).toHaveCount(0)
    await message.press('Enter')
    await expect(app.locator('.blk-text').last()).toContainText('Eco: hola')
  })

  test('cerrar el panel de un agente trabajando pide confirmación', async ({ stack, app }) => {
    await openAgentTab(stack, app)
    const message = app.getByLabel('Mensaje para el agente')
    await message.fill('largo')
    await message.press('Enter')
    await expect(app.getByRole('button', { name: 'Interrumpir' })).toBeVisible()
    const panel = app.locator('section.pane:has(.agent-panel)')
    await panel.getByTitle('Cerrar panel').click()
    const dialog = app.getByRole('dialog', { name: 'Hay agentes en marcha' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused()
    await app.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(app.locator('.agent-panel')).toBeVisible()

    await panel.getByTitle('Cerrar panel').click()
    await dialog.getByRole('button', { name: 'Cerrar de todos modos' }).click()
    await expect(app.locator('.agent-panel')).toHaveCount(0)
  })

  test('tras un clic, Supr pregunta antes de cerrar una pestaña o un espacio con terminales', async ({
    stack,
    app,
  }) => {
    for (const name of ['uno', 'dos', 'tres']) await stack.newTab(name, ECHO_SCRIPT)
    await app.goto(stack.url())
    const tabs = app.getByRole('tab')
    await expect(tabs).toHaveCount(3)
    // El clic deja el foco en la pestaña o en el nombre del espacio: una pulsación suelta no se lleva las terminales.
    const cases = [
      [app.getByRole('tab', { name: 'dos' }), 'Cerrar la pestaña'],
      [app.locator('.ws-name').first(), 'Cerrar el espacio'],
    ] as const
    for (const [target, title] of cases) {
      await target.click()
      await app.keyboard.press('Delete')
      const question = app.getByRole('dialog', { name: title })
      await expect(question.getByRole('button', { name: 'Cancelar' })).toBeFocused()
      await app.keyboard.press('Escape')
      await expect(question).toHaveCount(0)
      await expect(target).toBeFocused()
      await expect(tabs).toHaveCount(3)
    }

    // Al aceptar se cierra y el foco sigue en la lista, aunque el panel que queda a la vista lo tome solo.
    await app.getByRole('tab', { name: 'dos' }).click()
    await app.keyboard.press('Delete')
    await app.getByRole('button', { name: 'Cerrar de todos modos' }).click()
    await expect(tabs).toHaveCount(2)
    await expect(app.locator('button[role="tab"][aria-selected="true"]')).toBeFocused()
    await app.locator('.ws-name').first().click()
    await app.keyboard.press('Delete')
    await app.getByRole('button', { name: 'Cerrar de todos modos' }).click()
    await expect(app.locator('.ws-name')).toHaveCount(0)
    await expect(app.getByRole('button', { name: 'Nuevo espacio' })).toBeFocused()
  })

  test('«Atrás» del visor vuelve al archivo anterior con el botón y con Alt+←', async ({
    stack,
    app,
  }) => {
    await stack.json([
      'new',
      '--cwd',
      dir,
      '--name',
      'visor',
      '--',
      process.execPath,
      '-e',
      'setInterval(()=>{},1000)',
    ])
    const opened = await stack.nexo(['open', join(dir, 'LEEME.md')])
    expect(opened.code).toBe(0)
    await app.goto(stack.url())
    await app.getByRole('tab', { name: 'visor' }).click()
    const viewer = app.locator('[data-testid="viewer"]:visible')
    await expect(viewer.locator('.viewer-markdown h3')).toHaveText('Primero')
    const back = viewer.getByRole('button', { name: 'Atrás' })
    await expect(back).toBeDisabled()

    await viewer.getByRole('button', { name: 'guía' }).click()
    await expect(viewer.locator('.viewer-markdown h3')).toHaveText('Guía')
    await back.click()
    await expect(viewer.locator('.viewer-markdown h3')).toHaveText('Primero')
    await expect(back).toBeDisabled()

    await viewer.getByRole('button', { name: 'guía' }).click()
    await expect(viewer.locator('.viewer-markdown h3')).toHaveText('Guía')
    await viewer.locator('.viewer-body').focus()
    await app.keyboard.press('Alt+ArrowLeft')
    await expect(viewer.locator('.viewer-markdown h3')).toHaveText('Primero')
  })
})
