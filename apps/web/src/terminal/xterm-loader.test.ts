import { describe, expect, it, vi } from 'vitest'
import type { XtermFactory } from './xterm-adapter.ts'
import { createXtermLoader, readyXtermLoader } from './xterm-loader.ts'

const fakeHandle = {} as ReturnType<XtermFactory>

describe('createXtermLoader', () => {
  it('no importa nada hasta `load` y después crea terminales', async () => {
    const importer = vi.fn(async () => ({ createXtermHandle: () => fakeHandle }))
    const loader = createXtermLoader(importer)
    expect(loader.ready()).toBe(false)
    expect(importer).not.toHaveBeenCalled()
    await loader.load()
    expect(loader.ready()).toBe(true)
    expect(loader.factory()).toBe(fakeHandle)
  })

  it('pedir la fábrica antes de cargar es un error claro', () => {
    const loader = createXtermLoader(async () => ({ createXtermHandle: () => fakeHandle }))
    expect(() => loader.factory()).toThrow(/aún no está cargado/)
  })

  it('cargas simultáneas o repetidas importan una sola vez', async () => {
    const importer = vi.fn(async () => ({ createXtermHandle: () => fakeHandle }))
    const loader = createXtermLoader(importer)
    await Promise.all(Array.from({ length: 50 }, () => loader.load()))
    await loader.load()
    expect(importer).toHaveBeenCalledTimes(1)
  })

  it('un fallo de red rechaza, no deja el cargador atascado y la siguiente llamada reintenta', async () => {
    const importer = vi
      .fn<() => Promise<{ createXtermHandle: XtermFactory }>>()
      .mockRejectedValueOnce(new Error('chunk perdido'))
      .mockResolvedValue({ createXtermHandle: () => fakeHandle })
    const loader = createXtermLoader(importer)
    const [a, b] = await Promise.allSettled([loader.load(), loader.load()])
    expect(a.status).toBe('rejected')
    expect(b.status).toBe('rejected')
    expect(loader.ready()).toBe(false)
    await loader.load()
    expect(loader.ready()).toBe(true)
    expect(importer).toHaveBeenCalledTimes(2)
  })

  it('un módulo sin createXtermHandle no se da por cargado como válido', async () => {
    const loader = createXtermLoader(async () => ({}) as never)
    await loader.load()
    expect(() => loader.factory()).toThrow()
  })
})

describe('readyXtermLoader', () => {
  it('está listo desde el principio', async () => {
    const loader = readyXtermLoader(() => fakeHandle)
    expect(loader.ready()).toBe(true)
    await expect(loader.load()).resolves.toBeUndefined()
    expect(loader.factory()).toBe(fakeHandle)
  })
})
