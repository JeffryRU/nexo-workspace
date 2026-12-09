import { describeUnexpected, type LoggerPort } from '@nexo/core'

/** Lo mínimo de `process` que hace falta (las pruebas pasan un emisor propio). */
export type FatalProcess = {
  on(event: 'unhandledRejection' | 'uncaughtException', listener: (error: unknown) => void): unknown
  off(
    event: 'unhandledRejection' | 'uncaughtException',
    listener: (error: unknown) => void,
  ): unknown
}

export type FatalOptions = {
  proc: FatalProcess
  logger: LoggerPort
  /** Apagado ordenado del daemon (terminales, conexiones, descubrimiento). */
  stop: () => Promise<void>
  exit: (code: number) => void
  /** Tope del apagado ordenado; pasado, se sale igual. */
  timeoutMs?: number
}

/**
 * Un error sin capturar o una promesa rechazada sin manejar no tumban el daemon a ciegas: se registran por el
 * logger (con redactor, a diferencia de la traza que Node escribe en stderr) y se hace un apagado ordenado antes de
 * salir con código 1. Solo el primero dispara el apagado; los siguientes se registran y nada más, así un `stop()`
 * que vuelve a fallar no entra en bucle. Devuelve la función que quita los manejadores.
 */
export function installFatalHandlers(options: FatalOptions): () => void {
  const timeoutMs = options.timeoutMs ?? 5000
  let stopping = false
  const handle = (kind: string) => (error: unknown) => {
    try {
      options.logger.error(`fallo fatal (${kind})`, describeUnexpected(error))
    } catch {
      // sin registro posible se apaga igual
    }
    if (stopping) return
    stopping = true
    let exited = false
    const exitOnce = () => {
      if (exited) return
      exited = true
      options.exit(1)
    }
    const timer = setTimeout(exitOnce, timeoutMs)
    timer.unref?.()
    let stopped: Promise<void>
    try {
      stopped = options.stop()
    } catch (stopError) {
      stopped = Promise.reject(stopError)
    }
    void stopped
      .catch((stopError: unknown) => {
        try {
          options.logger.error(
            'el apagado tras un fallo fatal también falló',
            describeUnexpected(stopError),
          )
        } catch {
          // nada que hacer
        }
      })
      .finally(() => {
        clearTimeout(timer)
        exitOnce()
      })
  }
  const onRejection = handle('promesa rechazada sin manejar')
  const onException = handle('excepción sin capturar')
  options.proc.on('unhandledRejection', onRejection)
  options.proc.on('uncaughtException', onException)
  return () => {
    options.proc.off('unhandledRejection', onRejection)
    options.proc.off('uncaughtException', onException)
  }
}
