import { type Block, truncateUtf8, utf8ByteLength } from '@nexo/contracts'

export const jsonBytes = (value: unknown): number => utf8ByteLength(JSON.stringify(value))

/**
 * Lo que un delta puede añadir al bloque serializado además de su texto: un dígito más en `seq`,
 * `,"truncated":true` y `,"output":""` si la acción aún no tenía salida. Cada unidad UTF-16 del texto ocupa como
 * mucho 6 bytes en JSON (`\uXXXX`).
 */
export const DELTA_JSON_SLACK = 64
export const JSON_BYTES_PER_UNIT = 6

type Cut = { size: number; apply: (bytes: number) => Block }

/** Campos de texto recortables de un bloque, con lo que hace falta para recortarlos. */
function cuts(block: Block): Cut[] {
  const out: Cut[] = []
  const flag = block.type === 'text' || block.type === 'reasoning' || block.type === 'action'
  const record = block as Record<string, unknown>
  for (const key of ['text', 'output', 'input', 'detail', 'markdown']) {
    const value = record[key]
    if (typeof value !== 'string' || value.length === 0) continue
    out.push({
      size: utf8ByteLength(value),
      apply: (bytes) =>
        ({
          ...block,
          [key]: truncateUtf8(value, bytes),
          ...(flag ? { truncated: true } : {}),
        }) as Block,
    })
  }
  if (block.type === 'action' && block.diff !== undefined) {
    const { diff } = block
    out.push({
      size: utf8ByteLength(diff.patch),
      apply: (bytes) =>
        ({
          ...block,
          diff: { ...diff, patch: truncateUtf8(diff.patch, bytes) },
          truncated: true,
        }) as Block,
    })
  }
  return out
}

/**
 * Recorta los campos de texto más grandes (sin partir caracteres) hasta que el bloque serializado cabe en
 * `limit`. Cada byte UTF-8 ocupa al menos un byte en JSON, así que quitar `exceso` bytes de texto basta.
 */
export function fitBlock(block: Block, limit: number): Block {
  let current = block
  for (let i = 0; i < 8; i++) {
    const size = jsonBytes(current)
    if (size <= limit) return current
    const excess = size - limit
    const biggest = cuts(current).sort((a, b) => b.size - a.size)[0]
    if (biggest === undefined || biggest.size === 0) return current
    current = biggest.apply(Math.max(0, biggest.size - excess))
  }
  return current
}
