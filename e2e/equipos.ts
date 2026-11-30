import type { Page } from '@playwright/test'

/**
 * Auditoría responsive en equipos reales (issue #85): matriz de tamaños y comprobaciones automáticas que
 * `equipos.spec.ts` aplica a cada vista. Sin dependencias de Playwright más allá del tipo `Page`, para que la
 * lógica de la matriz se pueda probar con Vitest (`equipos.test.ts` en `apps/web`).
 */

export type Combo = {
  /** Ancho y alto CSS de la ventana (lo que ve la interfaz). */
  width: number
  height: number
  /** Escalado del sistema (`deviceScaleFactor`): 1, 1.25, 1.5, 1.75 o 2. */
  dsf: number
  /** Zoom del navegador (Ctrl +/−): 1 por omisión. Ya está aplicado a `width`, `height` y `dsf`. */
  zoom: number
  /** Nombre para el informe y las capturas. */
  name: string
}

/** Un monitor físico y el escalado de Windows con el que suele usarse. */
type Monitor = { width: number; height: number; scales: readonly number[] }

/** Resoluciones físicas habituales de portátiles y de escritorio con los escalados de sistema que suelen usar. */
const MONITORS: readonly Monitor[] = [
  { width: 1280, height: 720, scales: [1] },
  { width: 1366, height: 768, scales: [1, 1.25] },
  { width: 1440, height: 900, scales: [1, 1.25, 1.5] },
  { width: 1600, height: 900, scales: [1, 1.25, 1.75] },
  { width: 1920, height: 1080, scales: [1, 1.25, 1.5, 1.75] },
  { width: 2560, height: 1440, scales: [1, 1.5, 2] },
  { width: 3440, height: 1440, scales: [1, 1.25] },
  { width: 3840, height: 2160, scales: [1.5, 2] },
]

/** Ventanas a media pantalla y el mínimo de Tauri (`WINDOW_MIN_SIZE`). */
const WINDOWS: readonly Combo[] = [
  { width: 960, height: 1040, dsf: 1, zoom: 1, name: 'media-960x1040' },
  { width: 683, height: 728, dsf: 1.25, zoom: 1, name: 'media-683x728@1.25' },
  { width: 480, height: 360, dsf: 1, zoom: 1, name: 'minimo-480x360' },
  { width: 480, height: 360, dsf: 1.5, zoom: 1, name: 'minimo-480x360@1.5' },
]

const round = (n: number): number => Math.round(n * 100) / 100

/**
 * Tamaño CSS y escala de un monitor físico con un escalado de sistema y un zoom del navegador: 1920×1080 al 125 %
 * da 1536×864 con DSF 1,25, y con zoom 150 % da 1024×576 con DSF 1,875.
 */
export function comboFor(monitor: Monitor, scale: number, zoom = 1): Combo {
  const width = Math.floor(monitor.width / scale / zoom)
  const height = Math.floor(monitor.height / scale / zoom)
  const dsf = round(scale * zoom)
  const suffix = `${scale === 1 ? '' : `@${scale}`}${zoom === 1 ? '' : `-zoom${Math.round(zoom * 100)}`}`
  return { width, height, dsf, zoom, name: `${monitor.width}x${monitor.height}${suffix}` }
}

/** Matriz completa (`NEXO_EQUIPOS=completo`): cada monitor con cada escalado, más zoom 125 y 150 % y las ventanas. */
export function fullMatrix(): Combo[] {
  const list: Combo[] = []
  for (const m of MONITORS) for (const s of m.scales) list.push(comboFor(m, s))
  // El zoom del navegador se suma al escalado: se prueba sobre los equipos más habituales.
  for (const m of [MONITORS[1], MONITORS[4], MONITORS[5]]) {
    if (m === undefined) continue
    for (const z of [1.25, 1.5]) list.push(comboFor(m, 1, z))
  }
  return [...list, ...WINDOWS]
}

/** Subconjunto para el CI: un caso por familia de problemas (DPI fraccionario, ultrapanorámica, zoom, mínimo…). */
export function ciMatrix(): Combo[] {
  const at = (w: number, h: number, s: number, z = 1) =>
    comboFor({ width: w, height: h, scales: [s] }, s, z)
  return [
    at(1280, 720, 1),
    at(1920, 1080, 1.25),
    at(1920, 1080, 1.5),
    at(2560, 1440, 1),
    at(3440, 1440, 1),
    at(1920, 1080, 1, 1.5),
    ...WINDOWS.filter((w) => w.name !== 'minimo-480x360@1.5'),
  ]
}

export function matrix(mode: string | undefined): Combo[] {
  return mode === 'completo' ? fullMatrix() : ciMatrix()
}

export type AuditOptions = {
  /** Ancho máximo de lectura (px CSS) de los bloques del agente. */
  readingMax: number
  /** Tamaño mínimo (px CSS) de un objetivo de clic. */
  minTarget: number
}

export const AUDIT_DEFAULTS: AuditOptions = { readingMax: 900, minTarget: 24 }

/**
 * Comprobaciones automáticas sobre lo que hay en pantalla. Devuelve una lista de problemas legibles (vacía si
 * todo está bien). Se evalúa dentro de la página: no puede usar nada de fuera.
 */
export async function audit(page: Page, options: AuditOptions = AUDIT_DEFAULTS): Promise<string[]> {
  return page.evaluate((opts) => {
    const out: string[] = []
    const vw = window.innerWidth
    const vh = window.innerHeight
    const doc = document.documentElement
    const tag = (el: Element): string => {
      const cls =
        typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 2) : []
      return `${el.tagName.toLowerCase()}${cls.length > 0 ? `.${cls.join('.')}` : ''}`
    }
    const label = (el: Element): string => {
      const text = el.getAttribute('aria-label') ?? el.textContent ?? ''
      return `${tag(el)}«${text.trim().replace(/\s+/g, ' ').slice(0, 28)}»`
    }
    const shown = (el: Element): boolean => {
      const s = getComputedStyle(el)
      if (s.display === 'none' || s.visibility === 'hidden') return false
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0
    }
    const hiddenForUsers = (el: Element): boolean =>
      el.closest('.sr-only, .status-label, [aria-hidden="true"], .xterm') !== null

    // 1. El documento no desborda.
    if (doc.scrollWidth > doc.clientWidth + 1)
      out.push(`documento desborda ${doc.scrollWidth}>${doc.clientWidth}`)
    if (doc.scrollHeight > doc.clientHeight + 1)
      out.push(`documento desborda en vertical ${doc.scrollHeight}>${doc.clientHeight}`)
    if (document.body.scrollWidth > document.body.clientWidth + 1) out.push('body desborda')

    // 2. Contenedores clave: nada cortado ni desplazable en horizontal sin querer.
    const KEY =
      '.workbench, .main, .stage, .tabbar, .statusbar, .sidebar, .side-column, .composer, .agent-panel, .agent-doc, .vlist, .pane, .pane-header, .modal, .dialog-header, .dialog-body, .history-toolbar, .viewer, .limits-detail, .companion-dock, .banner, .toast, .searchbar'
    for (const el of document.querySelectorAll<HTMLElement>(KEY)) {
      if (!shown(el)) continue
      const s = getComputedStyle(el)
      const scrolls = s.overflowX === 'auto' || s.overflowX === 'scroll'
      if (el.scrollWidth > el.clientWidth + 1 && !scrolls)
        out.push(`${tag(el)} corta contenido ${el.scrollWidth}>${el.clientWidth}`)
      const r = el.getBoundingClientRect()
      // Los paneles de una división que no caben (mínimo de 120 px cada uno) se desplazan dentro de su contenedor.
      let inScroller = false
      for (let p = el.parentElement; p !== null; p = p.parentElement) {
        const ps = getComputedStyle(p)
        if (
          (ps.overflowX === 'auto' || ps.overflowX === 'scroll') &&
          p.scrollWidth > p.clientWidth + 1
        ) {
          inScroller = true
          break
        }
      }
      if (!inScroller && (r.left < -1 || r.right > vw + 1))
        out.push(`${tag(el)} fuera de la ventana en horizontal`)
      if (
        el.matches('.modal, .banner, .toast, .searchbar, .companion-dock') &&
        (r.top < -1 || r.bottom > vh + 1)
      )
        out.push(
          `${tag(el)} fuera de la ventana en vertical ${r.top.toFixed(0)}..${r.bottom.toFixed(0)}/${vh}`,
        )
    }

    // 3. Texto cortado: con elipsis debe llevar `title`; sin elipsis no debe cortarse.
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (hiddenForUsers(el) || el.closest('.tablist-frame, canvas, svg') !== null) continue
      if (el.scrollWidth <= el.clientWidth + 1 || el.clientWidth === 0) continue
      const s = getComputedStyle(el)
      if (s.display === 'inline' || !shown(el)) continue
      const hasText = [...el.childNodes].some(
        (n) => n.nodeType === 3 && (n.textContent ?? '').trim() !== '',
      )
      if (!hasText) continue
      if (s.textOverflow === 'ellipsis') {
        const titled = el.closest('[title], [aria-label]') !== null
        if (!titled) out.push(`texto con elipsis sin title: ${label(el)}`)
      } else if (s.overflowX === 'hidden' || s.overflowX === 'clip') {
        out.push(`texto cortado sin elipsis: ${label(el)} ${el.scrollWidth}>${el.clientWidth}`)
      }
    }

    // 4. Interactivos: dentro de la ventana, no tapados y con tamaño de clic suficiente.
    const scope =
      [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].filter(shown).pop() ??
      document.body
    const INTERACTIVE =
      'button, a[href], input:not([type="hidden"]), select, textarea, [role="tab"], [role="radio"], summary'
    const TARGET =
      'button, [role="tab"], select, input:not([type="radio"]):not([type="checkbox"]), .tab-row'
    for (const el of scope.querySelectorAll<HTMLElement>(INTERACTIVE)) {
      if (!shown(el) || hiddenForUsers(el)) continue
      const r = el.getBoundingClientRect()
      let l = 0
      let t = 0
      let rr = vw
      let b = vh
      let scrolled = false
      for (let p = el.parentElement; p !== null && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p)
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue
        const pr = p.getBoundingClientRect()
        l = Math.max(l, pr.left)
        t = Math.max(t, pr.top)
        rr = Math.min(rr, pr.right)
        b = Math.min(b, pr.bottom)
        if (p.scrollWidth > p.clientWidth + 1 || p.scrollHeight > p.clientHeight + 1)
          scrolled = true
      }
      const cx = r.left + r.width / 2
      const cy = r.top + r.height / 2
      const insideWindow = cx >= 0 && cx <= vw && cy >= 0 && cy <= vh
      const insideClip = cx >= l && cx <= rr && cy >= t && cy <= b
      if (!scrolled && !insideWindow) {
        out.push(`interactivo fuera de la ventana: ${label(el)}`)
        continue
      }
      if (!scrolled && !insideClip) {
        out.push(`interactivo recortado: ${label(el)}`)
        continue
      }
      if (insideWindow && insideClip) {
        const top = document.elementFromPoint(cx, cy)
        if (
          top !== null &&
          !el.contains(top) &&
          !top.contains(el) &&
          top.closest('label') !== el.closest('label')
        )
          out.push(`interactivo tapado por ${tag(top)}: ${label(el)}`)
      }
      if (el.matches(TARGET) && Math.min(r.width, r.height) < opts.minTarget - 0.5)
        out.push(`objetivo pequeño ${r.width.toFixed(0)}x${r.height.toFixed(0)}: ${label(el)}`)
    }

    // 5. Diálogos: caben en la ventana, con la cabecera y el botón de cerrar alcanzables.
    for (const modal of document.querySelectorAll<HTMLElement>('.modal')) {
      if (!shown(modal)) continue
      const body = modal.querySelector<HTMLElement>('.dialog-body')
      const head = modal.querySelector<HTMLElement>('.dialog-header')
      if (body !== null) {
        const s = getComputedStyle(body)
        if (
          s.overflowY !== 'auto' &&
          s.overflowY !== 'scroll' &&
          body.scrollHeight > body.clientHeight + 1
        )
          out.push('el cuerpo del diálogo no se desplaza')
      }
      if (head !== null) {
        const hr = head.getBoundingClientRect()
        if (hr.top < -1 || hr.bottom > vh + 1) out.push('cabecera del diálogo fuera de la ventana')
      }
    }

    // 6. Terminales: ajustadas al panel, sin barra horizontal y con la última fila entera.
    for (const term of globalThis.__NEXO_E2E_TERMS__ ?? []) {
      const host = term.element
      if (!host.isConnected || !shown(host)) continue
      const hr = host.getBoundingClientRect()
      const screen = host.querySelector<HTMLElement>('.xterm-screen')
      const viewport = host.querySelector<HTMLElement>('.xterm-viewport')
      if (screen === null) continue
      if (viewport !== null && viewport.scrollWidth > viewport.clientWidth + 1)
        out.push(`terminal con barra horizontal ${viewport.scrollWidth}>${viewport.clientWidth}`)
      const sr = screen.getBoundingClientRect()
      if (term.cols < 1 || term.rows < 1) out.push(`terminal sin tamaño ${term.cols}x${term.rows}`)
      const cellW = sr.width / term.cols
      const cellH = sr.height / term.rows
      if (sr.bottom > hr.bottom + 1)
        out.push(
          `terminal con la última fila cortada ${sr.bottom.toFixed(0)}>${hr.bottom.toFixed(0)}`,
        )
      if (sr.right > hr.right + 1) out.push('terminal más ancha que su panel')
      // Ajustada (#93): no sobra una fila entera ni más de una celda de ancho más el relleno que el ajuste de xterm
      // descuenta a propósito: 14 px de barra de desplazamiento (los reserva `FitAddon`) y el padding de `.xterm`.
      const xs = getComputedStyle(host.querySelector('.xterm') ?? host)
      const padX =
        (Number.parseFloat(xs.paddingLeft) || 0) + (Number.parseFloat(xs.paddingRight) || 0)
      if (hr.height - sr.height >= cellH + 1 || hr.width - sr.width > cellW + 14 + padX + 1)
        out.push(
          `terminal mal ajustada: ${term.cols}x${term.rows} en ${hr.width.toFixed(0)}x${hr.height.toFixed(0)} (celda ${cellW.toFixed(1)}x${cellH.toFixed(1)})`,
        )
    }

    // 7. Ancho de lectura del agente: el texto no se estira a miles de píxeles.
    for (const el of document.querySelectorAll<HTMLElement>('.vitem > .blk')) {
      if (!shown(el)) continue
      if (el.getBoundingClientRect().width > opts.readingMax)
        out.push(
          `ancho de lectura ${el.getBoundingClientRect().width.toFixed(0)} px > ${opts.readingMax}`,
        )
    }
    return [...new Set(out)]
  }, options)
}
