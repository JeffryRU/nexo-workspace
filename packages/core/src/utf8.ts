import { utf8ByteLength } from '@nexo/contracts'

/**
 * Utilidades de bytes UTF-8 sobre cadenas UTF-16. Un par sustituto cuenta 4 bytes y un sustituto
 * suelto 3 (igual que `utf8ByteLength` de contracts). Nunca se corta dentro de un carácter.
 * Los bucles no reservan objetos: se usan con ráfagas de decenas de MB. Los tramos ASCII (1 byte por unidad, casi
 * toda la salida de una terminal) los salta el motor de expresiones regulares y solo el resto va carácter a carácter.
 */

const NON_ASCII = /[\u0080-\uffff]/g

/** Índice de la primera unidad no ASCII desde `from`, o `text.length` si no hay ninguna. */
function nextNonAscii(text: string, from: number): number {
  NON_ASCII.lastIndex = from
  const match = NON_ASCII.exec(text)
  return match === null ? text.length : match.index
}

/** Lo mínimo de `TextEncoder` (está en Node y en los navegadores; core no carga sus tipos). */
type Utf8Encoder = {
  encodeInto(source: string, into: Uint8Array): { read: number; written: number }
}
const NativeEncoder = (globalThis as { TextEncoder?: new () => Utf8Encoder }).TextEncoder
const encoder = typeof NativeEncoder === 'function' ? new NativeEncoder() : undefined
/** Hasta aquí se usa `encodeInto` (necesita un búfer de `maxBytes`); por encima, el bucle. */
const MAX_ENCODE_BYTES = 1024 * 1024
let scratch: Uint8Array | undefined

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff

/**
 * Prefijo de `text` desde `from` que cabe en `maxBytes`, con `encodeInto`: codifica caracteres completos mientras
 * quepan, así que nunca parte uno. Un sustituto suelto ocupa 3 bytes (U+FFFD), como en el resto de este módulo.
 */
function encodedPrefix(
  coder: Utf8Encoder,
  text: string,
  from: number,
  maxBytes: number,
): [index: number, bytes: number] {
  // `maxBytes` unidades siempre ocupan al menos `maxBytes` bytes; si el corte cae dentro de un par, se incluye entero
  // para que la mitad alta no se codifique como un sustituto suelto.
  let end = Math.min(text.length, from + maxBytes)
  if (end < text.length && isHigh(text.charCodeAt(end - 1)) && isLow(text.charCodeAt(end))) end++
  if (scratch === undefined || scratch.length < maxBytes) {
    scratch = new Uint8Array(Math.max(maxBytes, 64 * 1024))
  }
  const { read, written } = coder.encodeInto(text.slice(from, end), scratch.subarray(0, maxBytes))
  return [from + read, written]
}

/** Índice (en unidades UTF-16) tras consumir como máximo `maxBytes` desde `from`, sin partir un carácter. */
export function indexAfterBytes(text: string, from: number, maxBytes: number): number {
  return indexAfterBytesCounted(text, from, maxBytes)[0]
}

/** Como `indexAfterBytes`, y además los bytes consumidos hasta ese índice. */
export function indexAfterBytesCounted(
  text: string,
  from: number,
  maxBytes: number,
): [index: number, bytes: number] {
  if (from >= text.length) return [from, 0]
  const ascii = nextNonAscii(text, from) - from
  if (ascii >= maxBytes) return [from + maxBytes, maxBytes]
  if (encoder !== undefined && maxBytes <= MAX_ENCODE_BYTES) {
    const [index, bytes] = encodedPrefix(encoder, text, from + ascii, maxBytes - ascii)
    return [index, ascii + bytes]
  }
  return countedPrefix(text, from + ascii, ascii, maxBytes)
}

/**
 * El bucle de `indexAfterBytesCounted` (sin `TextEncoder` o con topes enormes): desde `start`, con `consumed` bytes
 * ya contados. Exportada solo para las pruebas.
 */
export function countedPrefix(
  text: string,
  start: number,
  consumed: number,
  maxBytes: number,
): [index: number, bytes: number] {
  let i = start
  let used = consumed
  while (i < text.length) {
    const c = text.charCodeAt(i)
    let bytes = 3
    let units = 1
    if (c < 0x80) bytes = 1
    else if (c < 0x800) bytes = 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes = 4
        units = 2
      }
    }
    if (used + bytes > maxBytes) break
    used += bytes
    i += units
  }
  return [i, used]
}

/** Índice desde el que el sufijo de `text` cabe en `maxBytes` bytes, sin partir un carácter. */
export function indexOfSuffixWithin(text: string, maxBytes: number): number {
  if (text.length <= maxBytes && text.length * 3 <= maxBytes) return 0
  // Sufijo de `maxBytes` unidades todo ASCII: son exactamente `maxBytes` bytes.
  if (text.length >= maxBytes && nextNonAscii(text, text.length - maxBytes) === text.length) {
    return text.length - maxBytes
  }
  let i = text.length
  let used = 0
  while (i > 0) {
    const c = text.charCodeAt(i - 1)
    let bytes = 3
    let units = 1
    if (c < 0x80) bytes = 1
    else if (c < 0x800) bytes = 2
    else if (c >= 0xdc00 && c <= 0xdfff && i >= 2) {
      const prev = text.charCodeAt(i - 2)
      if (prev >= 0xd800 && prev <= 0xdbff) {
        bytes = 4
        units = 2
      }
    }
    if (used + bytes > maxBytes) break
    used += bytes
    i -= units
  }
  return i
}

/**
 * Índice tras saltar al menos `skip` bytes (se redondea hacia arriba al límite de carácter) y los
 * bytes realmente saltados.
 */
export function skipBytes(text: string, skip: number): { index: number; skipped: number } {
  const ascii = nextNonAscii(text, 0)
  if (ascii >= skip) return { index: skip, skipped: skip }
  let i = ascii
  let skipped = ascii
  if (encoder !== undefined && skip - ascii <= MAX_ENCODE_BYTES) {
    // Lo que cabe en `skip` y, si falta, el carácter siguiente entero (el bucle de abajo da como mucho una vuelta).
    ;[i, skipped] = indexAfterBytesCounted(text, ascii, skip - ascii)
    skipped += ascii
  }
  while (i < text.length && skipped < skip) {
    const c = text.charCodeAt(i)
    if (c < 0x80) skipped += 1
    else if (c < 0x800) skipped += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        skipped += 4
        i++
      } else skipped += 3
    } else skipped += 3
    i++
  }
  return { index: i, skipped }
}

/** Trozo de texto con su tamaño en bytes UTF-8. */
export type SizedPiece = { text: string; bytes: number }

/**
 * Parte `text` en trozos de como máximo `maxBytes` bytes, sin partir caracteres, con el tamaño de cada uno. `maxBytes`
 * >= 4. `bytes` es el tamaño de `text` si quien llama ya lo conoce (así no se vuelve a contar).
 */
export function splitSized(
  text: string,
  maxBytes: number,
  bytes: number = utf8ByteLength(text),
): SizedPiece[] {
  if (text.length === 0) return []
  if (bytes <= maxBytes) return [{ text, bytes }]
  const out: SizedPiece[] = []
  // Solo ASCII: un byte por unidad, se corta por longitud sin recorrer.
  if (bytes === text.length) {
    for (let from = 0; from < text.length; from += maxBytes) {
      const piece = text.slice(from, from + maxBytes)
      out.push({ text: piece, bytes: piece.length })
    }
    return out
  }
  let from = 0
  while (from < text.length) {
    const [end, used] = indexAfterBytesCounted(text, from, maxBytes)
    out.push({ text: text.slice(from, end), bytes: used })
    from = end
  }
  return out
}

/** Parte `text` en trozos de como máximo `maxBytes` bytes, sin partir caracteres. `maxBytes` >= 4. */
export function splitByBytes(text: string, maxBytes: number): string[] {
  return splitSized(text, maxBytes).map((piece) => piece.text)
}
