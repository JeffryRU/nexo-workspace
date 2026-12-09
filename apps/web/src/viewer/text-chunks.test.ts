import { describe, expect, it } from 'vitest'
import { chunkLines, LINES_PER_CHUNK } from './text-chunks.ts'

describe('tramos de líneas del visor', () => {
  it('un texto corto es un solo tramo', () => {
    expect(chunkLines('a\nb\nc')).toEqual([{ text: 'a\nb\nc', lines: 3 }])
  })

  it('corta cada N líneas conservando los saltos', () => {
    expect(chunkLines('1\n2\n3\n4\n5\n', 2)).toEqual([
      { text: '1\n2\n', lines: 2 },
      { text: '3\n4\n', lines: 2 },
      { text: '5\n', lines: 1 },
    ])
  })

  it('un archivo de 1 MB en líneas queda en unos pocos cientos de tramos', () => {
    const text = 'línea de un registro bastante normal\n'.repeat(27_000)
    const chunks = chunkLines(text)
    expect(chunks.length).toBe(Math.ceil(27_000 / LINES_PER_CHUNK))
    expect(chunks.map((c) => c.text).join('')).toBe(text)
  })

  it('el texto vacío es un tramo vacío', () => {
    expect(chunkLines('')).toEqual([{ text: '', lines: 1 }])
  })
})
