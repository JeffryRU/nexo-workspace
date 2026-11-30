/**
 * Auditoría de accesibilidad (issue #94): lógica pura que `accesibilidad.spec.ts` aplica a lo que devuelve axe y a
 * los colores de los tokens. Sin dependencias de Playwright ni de axe para poder probarla con Vitest.
 */

/** Etiquetas WCAG 2.1 A y AA: lo que se exige (no se activan las reglas «best-practice» ni las de AAA). */
export const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const

export type Impact = 'minor' | 'moderate' | 'serious' | 'critical'

/** Forma mínima de una violación de axe (`Result` de axe-core): solo lo que se lee. */
export type AxeViolation = {
  id: string
  impact?: string | null | undefined
  help: string
  nodes: { target: unknown[]; failureSummary?: string }[]
}

export type Finding = {
  view: string
  rule: string
  impact: Impact
  help: string
  /** Selectores CSS de los nodos afectados (los de iframes y sombras se aplanan con « >> »). */
  targets: string[]
}

const IMPACTS: readonly Impact[] = ['minor', 'moderate', 'serious', 'critical']

/** Un impacto desconocido o ausente se trata como `serious`: nunca se esconde una violación por no entenderla. */
export function impactOf(value: string | null | undefined): Impact {
  return IMPACTS.find((i) => i === value) ?? 'serious'
}

const flat = (target: unknown): string =>
  Array.isArray(target) ? target.map(flat).join(' >> ') : String(target)

export function toFindings(view: string, violations: readonly AxeViolation[]): Finding[] {
  return violations.map((v) => ({
    view,
    rule: v.id,
    impact: impactOf(v.impact),
    help: v.help,
    targets: v.nodes.map((n) => flat(n.target)),
  }))
}

/** `serious` y `critical` hacen fallar la prueba; `moderate` y `minor` solo van al informe. */
export function isBlocking(f: Finding): boolean {
  return f.impact === 'serious' || f.impact === 'critical'
}

export function splitFindings(findings: readonly Finding[]): {
  blocking: Finding[]
  report: Finding[]
} {
  return {
    blocking: findings.filter(isBlocking),
    report: findings.filter((f) => !isBlocking(f)),
  }
}

/** Una línea legible por hallazgo, con un máximo de nodos para que el mensaje no crezca sin límite. */
export function formatFinding(f: Finding, maxTargets = 4): string {
  const shown = f.targets.slice(0, maxTargets).join(' | ')
  const more = f.targets.length > maxTargets ? ` (+${f.targets.length - maxTargets})` : ''
  return `${f.view}: [${f.impact}] ${f.rule}: ${f.help} → ${shown}${more}`
}

/** Informe de lo no bloqueante: regla y vista con el número de nodos, ordenado y sin repetir. */
export function formatReport(findings: readonly Finding[]): string {
  const lines = findings.map(
    (f) => `${f.impact}\t${f.rule}\t${f.view}\t${f.targets.length} nodo(s)\t${f.help}`,
  )
  return [...new Set(lines)].sort().join('\n')
}

// ---------------------------------------------------------------------------------------------------------------
// Contraste (WCAG 1.4.3 y 1.4.11)

export type Rgb = { r: number; g: number; b: number; a: number }

/** `#rgb`, `#rrggbb`, `rgb(r g b)`, `rgb(r, g, b)` y `rgb(r g b / a)` (alfa en 0..1 o en %). Otra cosa → `null`. */
export function parseColor(input: string): Rgb | null {
  const s = input.trim().toLowerCase()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s)
  if (hex?.[1] !== undefined) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1]
    return {
      r: Number.parseInt(h.slice(0, 2), 16),
      g: Number.parseInt(h.slice(2, 4), 16),
      b: Number.parseInt(h.slice(4, 6), 16),
      a: 1,
    }
  }
  const fn =
    /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[/,]\s*([\d.]+)(%?))?\s*\)$/.exec(s)
  if (fn === null) return null
  const [r, g, b] = [fn[1], fn[2], fn[3]].map(Number)
  const alpha = fn[4] === undefined ? 1 : Number(fn[4]) / (fn[5] === '%' ? 100 : 1)
  if (![r, g, b, alpha].every((n) => n !== undefined && Number.isFinite(n))) return null
  if ([r, g, b].some((n) => (n as number) < 0 || (n as number) > 255)) return null
  if ((alpha as number) < 0 || (alpha as number) > 1) return null
  return { r: r as number, g: g as number, b: b as number, a: alpha as number }
}

/** Compone `fg` (con su alfa) sobre un fondo opaco. */
export function over(fg: Rgb, bg: Rgb): Rgb {
  const mix = (f: number, b: number) => f * fg.a + b * (1 - fg.a)
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b), a: 1 }
}

function luminance(c: Rgb): number {
  const lin = (v: number) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
}

/** Relación de contraste WCAG entre dos colores opacos (1..21). */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** Variables `--nombre: valor;` de un bloque `:root` de CSS (las que no son colores se devuelven tal cual). */
export function rootTokens(css: string): Map<string, string> {
  const block = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
  const tokens = new Map<string, string>()
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    if (m[1] !== undefined && m[2] !== undefined) tokens.set(m[1], m[2].trim())
  }
  return tokens
}

/** Resuelve `var(--x)` de forma recursiva (con tope para no girar en ciclos) y analiza el color resultante. */
export function tokenColor(
  tokens: ReadonlyMap<string, string>,
  name: string,
  depth = 8,
): Rgb | null {
  const raw = tokens.get(name)
  if (raw === undefined || depth <= 0) return null
  const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(raw)
  return ref?.[1] !== undefined ? tokenColor(tokens, ref[1], depth - 1) : parseColor(raw)
}
