import { createContext } from 'solid-js'

// Aparte de markdown.tsx para que quien solo da el entorno (paneles, visor, enlaces) no arrastre `marked` al módulo de
// entrada: el analizador se descarga con el panel de agente o con el visor de Markdown.

/**
 * Entorno opcional del Markdown (F4.2): con él, los enlaces a archivos locales se abren en el visor y, si trae
 * `loadImage`, las imágenes locales se leen por `fs.read` (nunca se pide nada a la red). Sin entorno, solo
 * se admiten enlaces absolutos `http(s)`/`mailto` y no hay imágenes.
 */
export type MarkdownEnv = {
  /** Carpeta contra la que se resuelven las rutas relativas. */
  baseDir: string | undefined
  openFile(path: string): void
  /** URL local (`blob:`) de la imagen en `path`, o `undefined` si no se puede mostrar. */
  loadImage?(path: string): Promise<string | undefined>
}

export const MarkdownEnvContext = createContext<MarkdownEnv | undefined>(undefined)
