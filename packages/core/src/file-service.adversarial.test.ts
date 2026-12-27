import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { DomainError } from './errors.ts'
import { FileService, requestedPath } from './file-service.ts'
import { FileSystemError, type FileSystemPort } from './ports/file-system.ts'

const missing: FileSystemPort = {
  stat: async () => {
    throw new FileSystemError('NOT_FOUND', '/interna')
  },
  read: async () => {
    throw new FileSystemError('NOT_FOUND', '/interna')
  },
}

const isUnsafe = (c: number) =>
  c < 0x20 ||
  (c >= 0x7f && c <= 0x9f) ||
  c === 0x2028 ||
  c === 0x2029 ||
  c === 0x061c ||
  c === 0x200e ||
  c === 0x200f ||
  (c >= 0x202a && c <= 0x202e) ||
  (c >= 0x2066 && c <= 0x2069)

describe('FileService: la ruta citada en NOT_FOUND (adversarial)', () => {
  it('secuencias de escape, saltos de línea y marcas de dirección no llegan al mensaje', async () => {
    const service = new FileService(missing)
    const hostile = '/home/ana/\u001b]0;pwned\u0007/‮am.exe\ninyectado x'
    let message = ''
    try {
      await service.handlers['fs.stat']({ path: hostile })
    } catch (error) {
      message = (error as DomainError).message
    }
    expect(message.startsWith('no existe: /home/ana/')).toBe(true)
    expect([...message].some((ch) => isUnsafe(ch.codePointAt(0) ?? 0))).toBe(false)
    expect(message).not.toContain('interna')
  })

  it('una ruta enorme se recorta: el aviso no crece sin límite', async () => {
    const service = new FileService(missing)
    const path = `/${'carpeta/'.repeat(600)}falta.md`
    let message = ''
    try {
      await service.handlers['fs.read']({ path })
    } catch (error) {
      message = (error as DomainError).message
    }
    expect(message.length).toBeLessThan(600)
    expect(message.endsWith('…')).toBe(true)
  })

  it('propiedad: con cualquier texto, sin controles ni marcas de dirección, acotado y es prefijo limpio', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 2000 }), (path) => {
        const out = requestedPath(path)
        expect([...out].some((ch) => isUnsafe(ch.codePointAt(0) ?? 0))).toBe(false)
        expect(out.length).toBeLessThanOrEqual(515)
        const safe = [...path].every((ch) => !isUnsafe(ch.codePointAt(0) ?? 0))
        if (safe && path.length <= 512) expect(out).toBe(path)
      }),
    )
  })
})
