import { FakeFileSystem } from '@nexo/testkit'
import { describe, expect, it } from 'vitest'
import { DomainError } from './errors.ts'
import { FileService, requestedPath } from './file-service.ts'
import { FileSystemError, type FileSystemPort } from './ports/file-system.ts'

async function failure(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof DomainError) return error
    throw error
  }
  throw new Error('se esperaba un error')
}

describe('FileService: mensajes de error', () => {
  const fake = new FakeFileSystem(['/work'])
  fake.setFile('/work/a.md', '# hola')
  const files = new FileService(fake)

  it('un archivo que no existe cita la ruta pedida, en stat y en read', async () => {
    const stat = await failure(files.handlers['fs.stat']({ path: '/work/falta.md' }))
    expect(stat.code).toBe('NOT_FOUND')
    expect(stat.message).toBe('no existe: /work/falta.md')
    const read = await failure(files.handlers['fs.read']({ path: '/work/otra/falta.txt' }))
    expect(read.message).toBe('no existe: /work/otra/falta.txt')
  })

  it('cita la ruta que pidió el cliente, nunca la que resolvió el puerto', async () => {
    const port: FileSystemPort = {
      stat: async () => {
        throw new FileSystemError('NOT_FOUND', 'no existe: /real/del/sandbox/falta.md')
      },
      read: async () => {
        throw new FileSystemError('NOT_FOUND', '/real/del/sandbox')
      },
    }
    const service = new FileService(port)
    const stat = await failure(service.handlers['fs.stat']({ path: '/home/ana/enlace/falta.md' }))
    expect(stat.message).toBe('no existe: /home/ana/enlace/falta.md')
    expect(stat.message).not.toContain('sandbox')
    const read = await failure(service.handlers['fs.read']({ path: 'C:\\Users\\Ana\\x.md' }))
    expect(read.message).toBe('no existe: C:\\Users\\Ana\\x.md')
  })

  it('los demás errores siguen sin citar rutas', async () => {
    const forbidden = await failure(files.handlers['fs.read']({ path: '/etc/passwd' }))
    expect(forbidden.code).toBe('FORBIDDEN')
    expect(forbidden.message).not.toContain('/etc/passwd')
  })

  it('requestedPath deja una ruta normal tal cual', () => {
    expect(requestedPath('/home/ana/proyecto/LEEME.md')).toBe('/home/ana/proyecto/LEEME.md')
    expect(requestedPath('C:\\Users\\Ana\\ñandú.md')).toBe('C:\\Users\\Ana\\ñandú.md')
  })
})
