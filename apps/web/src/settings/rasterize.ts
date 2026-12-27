import { isProviderIcon } from '../state/settings.ts'

/** Reduce una imagen elegida por el usuario a un PNG pequeño (`data:image/png`), o `undefined` si no se puede leer. */
export type Rasterize = (file: Blob) => Promise<string | undefined>

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024
/** El doble del mayor tamaño al que se muestra, para pantallas de alta densidad. */
const SIDE = 64

/** Rectángulo que ocupa una imagen de `width`×`height` centrada y entera en un cuadrado de lado `side`. */
export function containRect(width: number, height: number, side = SIDE) {
  const ok = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
  // Un SVG sin medidas dice 0×0: se dibuja al cuadrado completo.
  const longest = Math.max(width, height)
  const w = ok ? Math.max(1, (width / longest) * side) : side
  const h = ok ? Math.max(1, (height / longest) * side) : side
  return { x: (side - w) / 2, y: (side - h) / 2, width: w, height: h }
}

/**
 * Versión del navegador. La imagen se carga en un `<img>` (que no ejecuta scripts ni pide recursos externos) y lo que
 * se guarda es siempre el PNG redibujado, nunca el archivo original.
 */
export const browserRasterize: Rasterize = async (file) => {
  if (file.size === 0 || file.size > MAX_IMAGE_BYTES) return undefined
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = SIDE
    canvas.height = SIDE
    const rect = containRect(image.naturalWidth, image.naturalHeight)
    canvas.getContext('2d')?.drawImage(image, rect.x, rect.y, rect.width, rect.height)
    const icon = canvas.toDataURL('image/png')
    return isProviderIcon(icon) ? icon : undefined
  } catch {
    return undefined
  } finally {
    URL.revokeObjectURL(url)
  }
}
