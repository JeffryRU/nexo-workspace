import { existsSync, readFileSync } from 'node:fs'
import { render } from '@solidjs/testing-library'
import type { JSX } from 'solid-js'
import { describe, expect, it } from 'vitest'
import { App } from '../App.tsx'
import { ModelProvider } from '../app/model.tsx'
import { HistoryToggle as OriginalHistoryToggle } from '../history/HistoryDialog.tsx'
import { mountApp } from '../test-app.tsx'
import { mkTab, mkWorkspace, snapshotOf } from '../test-helpers.ts'
import { Skeleton } from './Skeleton.tsx'
import { HistoryToggle } from './StatusToggles.tsx'

// El proyecto de pruebas se ejecuta desde la raíz del repositorio o desde apps/web.
const indexPath = existsSync('apps/web/index.html') ? 'apps/web/index.html' : 'index.html'
const indexHtml = readFileSync(indexPath, 'utf8')

describe('esqueleto', () => {
  it('index.html lleva el mismo esqueleto que el componente (sin él, el primer pintado cambiaría de forma)', () => {
    const match = /<div id="root">(.*)<\/div>\s*<script/s.exec(indexHtml)
    expect(match).not.toBeNull()
    const { container } = render(() => <Skeleton />)
    const normalize = (html: string) => html.replace(/\s+/g, ' ').replace(/> </g, '><').trim()
    expect(normalize(match?.[1] ?? '')).toBe(normalize(container.innerHTML))
  })

  it('sin estado del daemon se pinta el esqueleto, oculto a los lectores y sin controles', () => {
    const { container } = render(() => <App state={undefined} />)
    const skeleton = container.querySelector('.workbench.skeleton')
    expect(skeleton).not.toBeNull()
    expect(skeleton?.getAttribute('aria-busy')).toBe('true')
    expect(container.querySelectorAll('button, a, input')).toHaveLength(0)
    for (const part of ['.side-column', '.tabbar', '.stage', '.statusbar']) {
      expect(container.querySelector(part)).not.toBeNull()
    }
  })

  it('con estado, la interfaz real conserva las mismas regiones que el esqueleto', async () => {
    const { container } = await mountApp(snapshotOf([mkWorkspace('w1', [mkTab('t1', ['p1'])])]))
    expect(container.querySelector('.workbench.skeleton')).toBeNull()
    for (const part of [
      '.workbench > .side-column',
      '.main > .tabbar',
      '.main > .stage',
      '.main > .statusbar',
    ]) {
      expect(container.querySelector(part)).not.toBeNull()
    }
  })

  it('el botón de historial de la barra de estado es idéntico al del diálogo', async () => {
    const app = await mountApp(snapshotOf([]))
    const html = (Toggle: () => JSX.Element) => {
      const view = render(() => <ModelProvider value={app.model}>{Toggle()}</ModelProvider>)
      return view.container.innerHTML
    }
    const mine = html(() => <HistoryToggle />)
    expect(mine).toContain('history-toggle')
    expect(mine).toBe(html(() => <OriginalHistoryToggle />))
  })
})
