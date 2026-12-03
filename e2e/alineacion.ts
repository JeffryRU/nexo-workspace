import type { Page } from '@playwright/test'

/**
 * Centrado y distribución de cajas (issue #90). Mide por clases y roles, nunca por posiciones absolutas, y
 * complementa a `audit` de `equipos.ts`:
 * 1. el centro de la caja de cada `<svg class="icon">` coincide con el de su botón (o contenedor de icono) cuando
 *    el icono es lo único visible;
 * 2. los hijos directos de las filas de `ROW_SELECTORS` comparten el centro vertical;
 * 3. se devuelven los rellenos de diálogos y tarjetas para compararlos entre vistas (`comparePadding`).
 */

/** Filas cuyos hijos directos deben compartir el centro vertical (cabeceras, barras, fichas, tarjetas…). */
export const ROW_SELECTORS = [
  '.pane-header',
  '.pane-actions',
  '.tabbar',
  '.tabbar-actions',
  '.tab',
  '.statusbar',
  '.statusbar-start',
  '.statusbar-end',
  '.dialog-header',
  '.sidebar-header',
  '.tab-row',
  '.chips',
  '.perm > header',
  '.perm-options',
  '.ask-header',
  '.fold-head',
  '.pending-nav',
  '.history-toolbar',
  '.searchbar',
] as const

export type AlignmentOptions = {
  /** Tolerancia (px CSS) del centrado de un icono en su botón. */
  iconTolerance: number
  /** Tolerancia (px CSS) del centro vertical común de los hermanos de una fila. */
  rowTolerance: number
  /** Contenedores cuyos iconos comparten tamaño (se rellena solo; ver `ICON_ROLES`). */
  roles: readonly string[]
}

/** Roles de icono: dentro de cada uno, todos los iconos miden lo mismo. */
export const ICON_ROLES = [
  '.pane-actions',
  '.tabbar-actions',
  '.tab',
  '.statusbar-start',
  '.statusbar-end',
  '.dialog-header',
  '.sidebar-header',
  '.ws-row',
] as const

export const ALIGNMENT_DEFAULTS: AlignmentOptions = {
  iconTolerance: 0.5,
  rowTolerance: 1,
  roles: ICON_ROLES,
}

/** Selector → relleno calculado (arriba derecha abajo izquierda) del primer elemento visible. */
export type PaddingMetrics = Record<string, string>

export type AlignmentReport = { problems: string[]; padding: PaddingMetrics }

export async function auditAlignment(
  page: Page,
  options: AlignmentOptions = ALIGNMENT_DEFAULTS,
): Promise<AlignmentReport> {
  return page.evaluate(
    ({ opts, rows }) => {
      const problems: string[] = []
      const tag = (el: Element): string => {
        const cls =
          typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 2) : []
        return `${el.tagName.toLowerCase()}${cls.length > 0 ? `.${cls.join('.')}` : ''}`
      }
      const label = (el: Element): string => {
        const text = el.getAttribute('aria-label') ?? el.textContent ?? ''
        return `${tag(el)}«${text.trim().replace(/\s+/g, ' ').slice(0, 24)}»`
      }
      const shown = (el: Element): boolean => {
        const s = getComputedStyle(el)
        if (s.display === 'none' || s.visibility === 'hidden') return false
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.height > 0
      }

      // 1. Iconos centrados en su caja.
      for (const svg of document.querySelectorAll<SVGElement>('svg.icon')) {
        if (!shown(svg) || svg.closest('.xterm') !== null) continue
        const host = svg.closest<HTMLElement>('button, [role="tab"], .status-icon, .chip-icon')
        if (host === null || !shown(host)) continue
        // Solo cuando el icono es el único contenido visible (los botones con texto alinean por la izquierda).
        const lonely = [...host.childNodes].every((n) => {
          if (n === svg) return true
          if (n.nodeType === 3) return (n.textContent ?? '').trim() === ''
          if (!(n instanceof HTMLElement)) return true
          return n.matches('.sr-only') || n.contains(svg) || !shown(n)
        })
        if (!lonely) continue
        const a = svg.getBoundingClientRect()
        const b = host.getBoundingClientRect()
        const dx = Math.abs(a.left + a.width / 2 - (b.left + b.width / 2))
        const dy = Math.abs(a.top + a.height / 2 - (b.top + b.height / 2))
        if (dx > opts.iconTolerance || dy > opts.iconTolerance)
          problems.push(
            `icono descentrado (${dx.toFixed(2)}, ${dy.toFixed(2)}) px en ${label(host)}`,
          )
      }

      // 1b. Tamaños de icono: solo los tokens --icon-sm|md|lg (14, 16, 20 px, cuadrados) y el mismo tamaño para el
      // mismo rol (todos los iconos de una misma cabecera, barra o diálogo, salvo los de los estados vacíos).
      const rootStyle = getComputedStyle(document.documentElement)
      const allowed = ['--icon-sm', '--icon-md', '--icon-lg'].map((v) =>
        Number.parseFloat(rootStyle.getPropertyValue(v)),
      )
      const bySize = new Map<string, Set<number>>()
      for (const svg of document.querySelectorAll<SVGElement>('svg.icon')) {
        if (!shown(svg) || svg.closest('.xterm') !== null) continue
        // Tamaño de layout (computado): el cuadro de un icono que gira (spinner) crece al rotar.
        const cs = getComputedStyle(svg)
        const w = Number.parseFloat(cs.width)
        const h = Number.parseFloat(cs.height)
        const name = svg.getAttribute('data-icon') ?? '?'
        if (Math.abs(w - h) > 0.1 || !allowed.some((a) => Math.abs(a - w) < 0.1))
          problems.push(
            `icono «${name}» de ${w.toFixed(1)}×${h.toFixed(1)} px: no es un tamaño --icon-*`,
          )
        const role = svg.closest(opts.roles.join(','))
        if (role === null || svg.closest('.spin, .status-running, .empty-state') !== null) continue
        const key = tag(role)
        bySize.set(key, (bySize.get(key) ?? new Set()).add(Math.round(w)))
      }
      // El icono grande de un estado vacío es siempre --icon-lg (los de sus botones son md).
      for (const svg of document.querySelectorAll<SVGElement>('.empty-icon svg.icon')) {
        if (!shown(svg)) continue
        const w = Number.parseFloat(getComputedStyle(svg).width)
        const lg = Number.parseFloat(rootStyle.getPropertyValue('--icon-lg'))
        if (Math.abs(w - lg) > 0.1)
          problems.push(`el icono de un estado vacío mide ${w.toFixed(1)} px y no --icon-lg`)
      }
      for (const [key, sizes] of bySize)
        if (sizes.size > 1)
          problems.push(`iconos de tamaños distintos (${[...sizes].join(', ')} px) en ${key}`)

      // 1c. Botones de solo icono: nombre accesible y caja cuadrada.
      for (const btn of document.querySelectorAll<HTMLElement>('button.icon-button')) {
        if (!shown(btn)) continue
        const named =
          (btn.getAttribute('aria-label') ?? '').trim() !== '' ||
          btn.querySelector('.sr-only') !== null
        if (!named) problems.push(`botón de solo icono sin aria-label: ${label(btn)}`)
        const r = btn.getBoundingClientRect()
        if (Math.abs(r.width - r.height) > 0.5)
          problems.push(
            `botón de icono no cuadrado (${r.width.toFixed(1)}×${r.height.toFixed(1)}): ${label(btn)}`,
          )
      }

      // 1d. Los botones de la barra de estado con texto visible no pegan el texto al borde: relleno lateral de al
      // menos 8 px (en estrecho los de solo icono lo pierden a propósito, pero el de límites lleva texto).
      for (const btn of document.querySelectorAll<HTMLElement>('.statusbar .status-toggle')) {
        if (!shown(btn)) continue
        const visibleText = [...btn.children].some(
          (c) => c.matches('.limits-chip') && shown(c) && (c.textContent ?? '').trim() !== '',
        )
        if (!visibleText) continue
        const st = getComputedStyle(btn)
        if (Number.parseFloat(st.paddingLeft) < 8 || Number.parseFloat(st.paddingRight) < 8)
          problems.push(
            `barra de estado: el texto de ${label(btn)} queda pegado al borde de su botón`,
          )
      }

      // 2. Hermanos de una fila con el mismo centro vertical.
      for (const row of document.querySelectorAll<HTMLElement>(rows.join(','))) {
        if (!shown(row) || row.closest('.xterm') !== null) continue
        const s = getComputedStyle(row)
        if (s.display !== 'flex' && s.display !== 'inline-flex' && s.display !== 'grid') continue
        if (s.flexWrap === 'wrap' || s.flexDirection === 'column') continue
        const kids = [...row.children].filter((c) => {
          if (!shown(c) || c.matches('.sr-only')) return false
          const p = getComputedStyle(c).position
          return p !== 'absolute' && p !== 'fixed'
        })
        if (kids.length < 2) continue
        const centers = kids.map((c) => {
          const r = c.getBoundingClientRect()
          return r.top + r.height / 2
        })
        const sorted = [...centers].sort((x, y) => x - y)
        const median = sorted[Math.floor(sorted.length / 2)] ?? 0
        kids.forEach((c, i) => {
          const d = Math.abs((centers[i] ?? 0) - median)
          if (d > opts.rowTolerance)
            problems.push(`${label(c)} a ${d.toFixed(2)} px del centro de la fila ${tag(row)}`)
        })
      }

      // 4. Límites: el porcentaje va en la fila del nombre de su ventana, no en otra más abajo.
      for (const li of document.querySelectorAll<HTMLElement>('.limits-window')) {
        const name = li.querySelector('.limits-window-name')
        const pct = li.querySelector('.limits-window-pct')
        if (name === null || pct === null || !shown(name) || !shown(pct)) continue
        const a = name.getBoundingClientRect()
        const b = pct.getBoundingClientRect()
        const d = Math.abs(a.top + a.height / 2 - (b.top + b.height / 2))
        if (d > opts.rowTolerance)
          problems.push(`límites: el porcentaje está a ${d.toFixed(2)} px de la fila de su nombre`)
      }

      // 4b. Límites: el detalle cabe entero (sin desplazarse) en la altura libre sobre la barra de estado.
      for (const detail of document.querySelectorAll<HTMLElement>('.limits-detail')) {
        if (!shown(detail)) continue
        const hidden = detail.scrollHeight - detail.clientHeight
        if (hidden > 1)
          problems.push(`límites: al detalle le faltan ${hidden} px de alto y obliga a desplazarse`)
      }

      // 4c. Visor de Markdown: la prosa no pasa de --reading-width y queda centrada en su cuerpo.
      const reading = Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--reading-width'),
      )
      for (const md of document.querySelectorAll<HTMLElement>('.viewer-markdown')) {
        const body = md.closest('.viewer-body')
        if (!shown(md) || body === null || !Number.isFinite(reading)) continue
        const r = md.getBoundingClientRect()
        if (r.width > reading + 1)
          problems.push(`visor: la prosa mide ${r.width.toFixed(0)} px (máximo ${reading})`)
        // Sin contar la barra de desplazamiento del cuerpo (clientWidth la excluye).
        const start = body.getBoundingClientRect().left + body.clientLeft
        const skew = Math.abs(r.left - start - (start + body.clientWidth - r.right))
        if (skew > 1) problems.push(`visor: la prosa está ${skew.toFixed(1)} px descentrada`)
      }

      // 4d. El buscador de la terminal no tapa el título de ningún panel.
      for (const bar of document.querySelectorAll<HTMLElement>('.searchbar')) {
        if (!shown(bar)) continue
        const s = bar.getBoundingClientRect()
        for (const title of document.querySelectorAll<HTMLElement>('.pane-title')) {
          if (!shown(title)) continue
          const t = title.getBoundingClientRect()
          if (s.left < t.right && t.left < s.right && s.top < t.bottom && t.top < s.bottom)
            problems.push(`buscador: tapa el título del panel «${title.textContent?.trim() ?? ''}»`)
        }
      }

      // 4f. El aviso de error no tapa el compositor del agente (su botón de enviar) ni el buscador de la terminal.
      for (const toast of document.querySelectorAll<HTMLElement>('.toast')) {
        if (!shown(toast)) continue
        const a = toast.getBoundingClientRect()
        for (const other of document.querySelectorAll<HTMLElement>('.composer, .searchbar')) {
          if (!shown(other)) continue
          const b = other.getBoundingClientRect()
          if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
            problems.push(
              `aviso de error: tapa ${other.classList.contains('composer') ? 'el compositor' : 'el buscador'}`,
            )
        }
      }

      // 4e. Un texto `.ellipsis` recortado muestra «…»: en un contenedor flex o grid el texto anónimo no recibe
      // `text-overflow` y se corta en seco.
      for (const el of document.querySelectorAll<HTMLElement>('.ellipsis')) {
        if (!shown(el) || el.scrollWidth <= el.clientWidth + 1) continue
        const d = getComputedStyle(el).display
        if (/flex|grid/.test(d))
          problems.push(`${label(el)}: texto recortado sin «…» (display: ${d})`)
      }

      // 5. Historial: el separador « · » entre la fecha y la ruta de una sesión abierta no se pierde.
      for (const meta of document.querySelectorAll<HTMLElement>('.history-session-info-meta')) {
        const fixed = meta.querySelector('.history-meta-fixed')
        const cwd = meta.querySelector('.history-meta-cwd')
        if (fixed === null || cwd === null || !shown(fixed) || !shown(cwd)) continue
        // La ruta empieza por « · »: el primer carácter (el espacio) debe ocupar ancho; en un elemento flex con
        // `white-space` normal se colapsa y la fecha queda pegada al punto.
        const node = cwd.firstChild
        if (node === null || node.nodeType !== 3) continue
        const r = document.createRange()
        r.setStart(node, 0)
        r.setEnd(node, 1)
        if (r.getBoundingClientRect().width < 1)
          problems.push('historial: el espacio antes del « · » de la ruta se pierde')
      }

      // 3. Rellenos comparables entre vistas.
      const padding: Record<string, string> = {}
      for (const sel of ['.dialog-header', '.dialog-body', '.perm', '.ask']) {
        const el = document.querySelector<HTMLElement>(sel)
        if (el === null || !shown(el)) continue
        const s = getComputedStyle(el)
        padding[sel] = `${s.paddingTop} ${s.paddingRight} ${s.paddingBottom} ${s.paddingLeft}`
      }
      return { problems: [...new Set(problems)], padding }
    },
    { opts: options, rows: [...ROW_SELECTORS] },
  )
}

type Groups = Map<string, string[]>

function group(
  byView: Record<string, PaddingMetrics>,
  sel: string,
  keep: (view: string) => boolean,
): Groups {
  const groups: Groups = new Map()
  for (const [view, m] of Object.entries(byView)) {
    const value = m[sel]
    if (value === undefined || !keep(view)) continue
    groups.set(value, [...(groups.get(value) ?? []), view])
  }
  return groups
}

const summarize = (g: Groups): string =>
  [...g].map(([value, views]) => `${value} (${views.join(', ')})`).join(' | ')

/**
 * Coherencia de rellenos entre vistas: todos los diálogos comparten el de su cabecera y su cuerpo, y las tarjetas
 * de permiso y de pregunta comparten el suyo. Devuelve los problemas (vacío si todo coincide).
 */
export function comparePadding(byView: Record<string, PaddingMetrics>): string[] {
  const problems: string[] = []
  const notAgent = (view: string): boolean => !view.startsWith('agente-')
  for (const sel of ['.dialog-header', '.dialog-body']) {
    const g = group(byView, sel, notAgent)
    if (g.size > 1) problems.push(`relleno de ${sel} distinto entre diálogos: ${summarize(g)}`)
  }
  const cards: Groups = new Map()
  for (const sel of ['.perm', '.ask'])
    for (const [value, views] of group(byView, sel, () => true))
      cards.set(value, [...(cards.get(value) ?? []), ...views.map((v) => `${sel} en ${v}`)])
  if (cards.size > 1) problems.push(`relleno de las tarjetas distinto: ${summarize(cards)}`)
  return problems
}
