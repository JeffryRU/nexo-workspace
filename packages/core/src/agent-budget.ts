import { type Block, truncateUtf8, utf8ByteLength } from '@nexo/contracts'
import type { Entry } from './agent-entry.ts'
import { blocksContextTokens } from './memory-select.ts'

const optional = (value: string | undefined): number =>
  value === undefined ? 0 : utf8ByteLength(value)

/**
 * Bytes de contenido de un bloque: lo que puede crecer hasta los topes de `LIMITS` (texto, salida, entrada, diff,
 * detalle de un permiso y Markdown de un plan). Es lo que cuenta para el presupuesto de la sesión; el resto de
 * campos son cortos y ya están acotados uno a uno.
 */
export function contentBytes(block: Block): number {
  switch (block.type) {
    case 'user':
    case 'text':
    case 'reasoning':
      return utf8ByteLength(block.text)
    case 'action':
      return (
        optional(block.input) +
        optional(block.output) +
        (block.diff === undefined ? 0 : utf8ByteLength(block.diff.patch))
      )
    case 'permission':
      return optional(block.detail)
    case 'plan':
      return optional(block.markdown)
    default:
      return 0
  }
}

/** Un bloque que aún puede cambiar: texto sin completar, acción en curso, permiso o pregunta pendiente. */
export function isOpenBlock(block: Block): boolean {
  switch (block.type) {
    case 'text':
    case 'reasoning':
      return !block.complete
    case 'action':
      return block.status === 'pending' || block.status === 'running'
    case 'permission':
    case 'question':
      return block.state === 'pending'
    default:
      return false
  }
}

/**
 * Reparte `keep` bytes entre campos de `sizes` bytes: cada uno recibe lo mismo, y lo que un campo pequeño no usa
 * pasa a los demás. La suma nunca pasa de `keep`.
 */
function shares(sizes: readonly number[], keep: number): number[] {
  const order = sizes.map((_, i) => i).sort((a, b) => (sizes[a] ?? 0) - (sizes[b] ?? 0))
  const out = sizes.map(() => 0)
  let left = keep
  let fields = sizes.length
  for (const i of order) {
    const take = Math.min(sizes[i] ?? 0, Math.floor(left / fields))
    out[i] = take
    left -= take
    fields--
  }
  return out
}

/**
 * Compacta un bloque cerrado de texto, razonamiento o acción: recorta por el final (sin partir caracteres) su texto,
 * o la entrada, la salida y el diff de la acción, para que entre todos ocupen como mucho `keep` bytes, y lo marca
 * `truncated`. Devuelve el mismo objeto si el bloque no se compacta (abierto, de otro tipo o ya pequeño). La
 * identidad (`id`, `index`, `turn`, `seq`, `createdAt`) y el resto de campos no cambian.
 */
export function compactBlock(block: Block, keep: number): Block {
  if (isOpenBlock(block)) return block
  if (block.type === 'text' || block.type === 'reasoning') {
    if (utf8ByteLength(block.text) <= keep) return block
    return { ...block, text: truncateUtf8(block.text, keep), truncated: true }
  }
  if (block.type !== 'action') return block
  const { input, output, diff } = block
  const sizes = [
    optional(input),
    optional(output),
    diff === undefined ? 0 : utf8ByteLength(diff.patch),
  ]
  if (sizes.reduce((a, b) => a + b, 0) <= keep) return block
  const [keepInput = 0, keepOutput = 0, keepPatch = 0] = shares(sizes, keep)
  return {
    ...block,
    ...(input === undefined ? {} : { input: truncateUtf8(input, keepInput) }),
    ...(output === undefined ? {} : { output: truncateUtf8(output, keepOutput) }),
    ...(diff === undefined
      ? {}
      : { diff: { ...diff, patch: truncateUtf8(diff.patch, keepPatch) } }),
    truncated: true,
  }
}

export type BudgetConfig = {
  /** Bytes de contenido a partir de los que se compacta. */
  maxBytes: number
  /** Bytes que conserva un bloque compactado (entre todos sus campos). */
  keepBytes: number
  /** Últimos bloques que nunca se compactan. */
  keepRecent: number
}

export type BudgetOps = {
  /** Emite el bloque ya compactado (`agent.block`). */
  publishBlock(e: Entry, block: Block): void
  /** Emite la sesión (`agent.session`, con el `compactedBelow` nuevo). */
  publishSession(e: Entry): void
}

/**
 * Presupuesto de contenido de cada sesión de `AgentService` (`LIMITS.maxSessionContentBytes`). Lleva la cuenta de
 * los bytes de contenido bloque a bloque, sin recorrer el documento: cada alta o reemplazo resta el tamaño
 * anterior del bloque y suma el nuevo, y cada delta suma lo que creció su campo (los bytes que devuelve
 * `applyBlockDelta`).
 *
 * Al pasar del presupuesto compacta, del más viejo al más nuevo, los bloques ya cerrados hasta bajar a tres
 * cuartos de él (para no compactar en cada delta). Nunca toca los `keepRecent` últimos bloques ni los abiertos.
 * Avanza un cursor (`compactedBelow`) que solo crece: cada bloque se examina una vez, y uno que seguía abierto al
 * pasar el cursor se compacta cuando se cierra. Así, todo bloque cerrado por debajo del cursor está compactado, y
 * un cliente que perdió eventos solo tiene que releer desde el cursor que conocía.
 */
export class AgentBudget {
  readonly #max: number
  readonly #low: number
  readonly #keep: number
  readonly #keepRecent: number
  readonly #ops: BudgetOps

  constructor(config: BudgetConfig, ops: BudgetOps) {
    this.#max = Math.max(0, config.maxBytes)
    this.#low = Math.floor((this.#max * 3) / 4)
    this.#keep = Math.max(0, config.keepBytes)
    this.#keepRecent = Math.max(0, config.keepRecent)
    this.#ops = ops
  }

  /** Guarda `block` en su posición (alta al final o reemplazo) y ajusta la cuenta. */
  put(e: Entry, block: Block): void {
    const size = contentBytes(block)
    e.contentBytes += size - (e.sizes[block.index] ?? 0)
    e.sizes[block.index] = size
    e.blocks[block.index] = block
  }

  /** Guarda `block` tras un delta que hizo crecer su campo `grown` bytes (sin recontar el texto). */
  grow(e: Entry, block: Block, grown: number): void {
    e.sizes[block.index] = (e.sizes[block.index] ?? 0) + grown
    e.contentBytes += grown
    e.blocks[block.index] = block
  }

  /** Lo que se guarda al reemplazar `block`: por debajo del cursor, un bloque que se cierra sale ya compactado. */
  settle(e: Entry, block: Block): Block {
    return block.index < e.compactedBelow ? this.#compact(e, block) : block
  }

  /**
   * Compacta si la sesión pasó del presupuesto y anuncia la sesión si se compactó algo (aquí o en `settle`). Se
   * llama tras publicar cada alta, reemplazo o delta, así el `agent.session` sale después de los bloques.
   */
  check(e: Entry): void {
    if (!e.compacting && e.contentBytes > this.#max) this.#pass(e)
    if (e.announce && !e.compacting) {
      e.announce = false
      this.#ops.publishSession(e)
    }
  }

  /** Compacta del cursor en adelante, sin llegar a los recientes, hasta bajar de tres cuartos del presupuesto. */
  #pass(e: Entry): void {
    e.compacting = true
    try {
      const limit = e.blocks.length - this.#keepRecent
      let cursor = e.compactedBelow
      for (; cursor < limit && e.contentBytes > this.#low; cursor++) {
        const block = e.blocks[cursor]
        if (block === undefined || (e.sizes[cursor] ?? 0) <= this.#keep) continue
        const next = this.#compact(e, block)
        if (next === block) continue
        if (e.deltaSizes?.blockId === block.id) e.deltaSizes = undefined
        this.put(e, next)
        this.#ops.publishBlock(e, next)
      }
      e.compactedBelow = cursor
    } finally {
      e.compacting = false
    }
  }

  /** Compacta un bloque y lleva la cuenta de lo que deja de verse del contexto del proveedor. */
  #compact(e: Entry, block: Block): Block {
    const next = compactBlock(block, this.#keep)
    if (next === block) return block
    e.stats.compactedBlocks++
    e.announce = true
    // El proveedor sigue teniendo el texto entero en su contexto: la estimación de la renovación no debe bajar.
    if (block.index > e.renewBase) {
      e.compactedTokens += blocksContextTokens([block], -1) - blocksContextTokens([next], -1)
    }
    return next
  }
}
