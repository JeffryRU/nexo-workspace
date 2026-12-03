import type { XtermFactory } from './xterm-adapter.ts'

/**
 * Carga diferida de xterm y sus complementos (WebGL incluido, la mayor parte del JS de la interfaz): el módulo se
 * importa al mostrar la primera terminal o, antes, cuando el navegador está en reposo. Hasta entonces no hay
 * `XtermFactory`; la interfaz espera a `ready()` antes de crear la primera terminal.
 */
export type XtermLoader = {
  /** ¿Ya se puede crear una terminal? */
  ready(): boolean
  /** Empieza la carga (una sola vez; tras un fallo se reintenta en la siguiente llamada). */
  load(): Promise<void>
  /** Crea la terminal; lanza si aún no está cargado. */
  factory: XtermFactory
}

export function createXtermLoader(
  importer: () => Promise<{ createXtermHandle: XtermFactory }> = () => import('./xterm-adapter.ts'),
): XtermLoader {
  let loaded: XtermFactory | undefined
  let pending: Promise<void> | undefined
  return {
    ready: () => loaded !== undefined,
    load() {
      if (loaded !== undefined) return Promise.resolve()
      pending ??= importer().then(
        (m) => {
          loaded = m.createXtermHandle
        },
        (error: unknown) => {
          pending = undefined
          throw error
        },
      )
      return pending
    },
    factory: () => {
      if (loaded === undefined) throw new Error('xterm aún no está cargado')
      return loaded()
    },
  }
}

/** Un cargador que ya está listo (pruebas y entornos que traen su propia fábrica). */
export function readyXtermLoader(factory: XtermFactory): XtermLoader {
  return { ready: () => true, load: () => Promise.resolve(), factory }
}
