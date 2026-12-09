import { describe, expect, it, vi } from 'vitest'

const { getDocument, GlobalWorkerOptions, taskDestroy } = vi.hoisted(() => {
  const taskDestroy = vi.fn(async () => {})
  return {
    taskDestroy,
    // Como pdf.js 6: el documento no tiene `destroy()`; lo tiene la tarea de carga.
    getDocument: vi.fn((_options: Record<string, unknown>) => ({
      promise: Promise.resolve({ numPages: 1, getPage: async () => ({}) }),
      destroy: taskDestroy,
    })),
    GlobalWorkerOptions: {} as { workerSrc?: string },
  }
})

vi.mock('pdfjs-dist', () => ({ getDocument, GlobalWorkerOptions }))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: '/assets/pdf.worker.min-abc.mjs',
}))

describe('loadPdfDocument', () => {
  it('usa el worker empaquetado (mismo origen) y opciones cerradas', async () => {
    const { loadPdfDocument, PDF_MAX_IMAGE_PIXELS } = await import('./pdf.ts')
    const bytes = Uint8Array.from([1, 2, 3])
    await loadPdfDocument(bytes)
    expect(GlobalWorkerOptions.workerSrc).toBe('/assets/pdf.worker.min-abc.mjs')
    expect(GlobalWorkerOptions.workerSrc).not.toMatch(/^https?:/)
    const options = getDocument.mock.calls[0]?.[0] as Record<string, unknown>
    expect(options).toMatchObject({
      useWasm: false,
      enableXfa: false,
      disableFontFace: true,
      maxImageSize: PDF_MAX_IMAGE_PIXELS,
    })
    // Sin URL (nada de red) y sin scripting; los datos son una copia (el original no se transfiere).
    expect(options).not.toHaveProperty('url')
    expect(options).not.toHaveProperty('enableScripting')
    expect(options.data).not.toBe(bytes)
    expect(Array.from(options.data as Uint8Array)).toEqual([1, 2, 3])
  })

  it('destroy libera la tarea de carga (pdf.js 6 ya no tiene destroy en el documento)', async () => {
    const { loadPdfDocument } = await import('./pdf.ts')
    const doc = await loadPdfDocument(Uint8Array.from([1]))
    expect(doc.numPages).toBe(1)
    taskDestroy.mockClear()
    await doc.destroy()
    expect(taskDestroy).toHaveBeenCalledTimes(1)
  })

  it('si la carga falla, se libera la tarea y se propaga el error', async () => {
    const { loadPdfDocument } = await import('./pdf.ts')
    taskDestroy.mockClear()
    getDocument.mockImplementationOnce(() => ({
      promise: Promise.reject(new Error('Invalid PDF')),
      destroy: taskDestroy,
    }))
    await expect(loadPdfDocument(Uint8Array.from([1]))).rejects.toThrow('Invalid PDF')
    expect(taskDestroy).toHaveBeenCalledTimes(1)
  })
})

describe('destroyQuietly', () => {
  it('no lanza aunque destroy falle de forma síncrona, asíncrona o no exista', async () => {
    const { destroyQuietly } = await import('./pdf.ts')
    const broken = (destroy: unknown) =>
      ({ numPages: 1, getPage: async () => ({}), destroy }) as never
    expect(() => destroyQuietly(undefined)).not.toThrow()
    expect(() =>
      destroyQuietly(
        broken(() => {
          throw new Error('doc?.destroy is not a function')
        }),
      ),
    ).not.toThrow()
    expect(() => destroyQuietly(broken(async () => Promise.reject(new Error('x'))))).not.toThrow()
    expect(() => destroyQuietly(broken(undefined))).not.toThrow()
  })
})
