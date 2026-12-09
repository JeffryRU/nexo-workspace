/**
 * Un texto grande del visor se pinta en tramos de líneas con `content-visibility: auto`: el navegador no maqueta ni
 * pinta los tramos fuera de la vista, así que abrir un archivo de 1 MB no bloquea el panel. El texto sigue siendo uno
 * solo (se puede seleccionar, copiar y buscar con el navegador) porque los tramos, unidos, son exactamente el original.
 */

export const LINES_PER_CHUNK = 400

export type TextChunk = { text: string; lines: number }

/** Parte `text` en tramos de hasta `perChunk` líneas; cada tramo salvo el último termina en su salto de línea. */
export function chunkLines(text: string, perChunk = LINES_PER_CHUNK): TextChunk[] {
  const size = Number.isFinite(perChunk) ? Math.max(1, Math.floor(perChunk)) : 1
  const chunks: TextChunk[] = []
  let start = 0
  while (start < text.length) {
    let end = start
    let lines = 0
    while (lines < size && end < text.length) {
      const nl = text.indexOf('\n', end)
      lines++
      if (nl === -1) {
        end = text.length
        break
      }
      end = nl + 1
    }
    chunks.push({ text: text.slice(start, end), lines })
    start = end
  }
  return chunks.length === 0 ? [{ text: '', lines: 1 }] : chunks
}
