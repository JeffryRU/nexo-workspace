import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { browserRasterize, containRect, MAX_IMAGE_BYTES } from './rasterize.ts'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

/** jsdom no decodifica imágenes ni dibuja: se sustituyen esas dos piezas. */
function stubImaging(options: { decode?: () => Promise<void>; dataUrl?: string } = {}) {
  const drawImage = vi.fn()
  const revoke = vi.fn()
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      naturalWidth = 200
      naturalHeight = 100
      decode = options.decode ?? (async () => {})
    },
  )
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: revoke })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
  } as unknown as null)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(options.dataUrl ?? PNG)
  return { drawImage, revoke }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('encajar una imagen en un cuadrado', () => {
  it('conserva la proporción y la centra', () => {
    expect(containRect(200, 100, 64)).toEqual({ x: 0, y: 16, width: 64, height: 32 })
    expect(containRect(16, 16, 64)).toEqual({ x: 0, y: 0, width: 64, height: 64 })
  })

  it('un SVG sin medidas ocupa el cuadrado entero', () => {
    expect(containRect(0, 0, 64)).toEqual({ x: 0, y: 0, width: 64, height: 64 })
  })

  it('propiedad: con cualquier medida cabe dentro y ocupa algo', () => {
    fc.assert(
      fc.property(fc.double(), fc.double(), (w, h) => {
        const r = containRect(w, h, 64)
        expect(r.width).toBeGreaterThanOrEqual(1)
        expect(r.height).toBeGreaterThanOrEqual(1)
        expect(r.x).toBeGreaterThanOrEqual(0)
        expect(r.y).toBeGreaterThanOrEqual(0)
        expect(r.x + r.width).toBeLessThanOrEqual(64.001)
        expect(r.y + r.height).toBeLessThanOrEqual(64.001)
      }),
    )
  })
})

describe('reducir la imagen elegida', () => {
  it('devuelve el PNG redibujado y suelta el archivo', async () => {
    const { drawImage, revoke } = stubImaging()
    expect(await browserRasterize(new Blob(['x']))).toBe(PNG)
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 16, 64, 32)
    expect(revoke).toHaveBeenCalledWith('blob:x')
  })

  it('un archivo vacío o demasiado grande no se llega a leer', async () => {
    const { drawImage } = stubImaging()
    expect(await browserRasterize(new Blob([]))).toBeUndefined()
    const huge = { size: MAX_IMAGE_BYTES + 1 } as Blob
    expect(await browserRasterize(huge)).toBeUndefined()
    expect(drawImage).not.toHaveBeenCalled()
  })

  it('lo que no es una imagen, o no da un PNG, no se acepta y también se suelta', async () => {
    const broken = stubImaging({ decode: () => Promise.reject(new Error('EncodingError')) })
    expect(await browserRasterize(new Blob(['no soy una imagen']))).toBeUndefined()
    expect(broken.revoke).toHaveBeenCalled()
    stubImaging({ dataUrl: 'data:,' })
    expect(await browserRasterize(new Blob(['x']))).toBeUndefined()
  })
})
