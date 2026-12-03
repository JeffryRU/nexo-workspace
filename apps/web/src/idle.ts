/**
 * Ejecuta `cb` cuando el navegador está en reposo (`requestIdleCallback`); sin esa API, tras `fallbackMs`.
 * `timeoutMs` acota la espera si la página nunca queda en reposo. Devuelve la función que lo cancela.
 */
export function whenIdle(cb: () => void, timeoutMs = 2000, fallbackMs = 200): () => void {
  const w = globalThis as {
    requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number
    cancelIdleCallback?: (handle: number) => void
  }
  if (typeof w.requestIdleCallback === 'function') {
    const handle = w.requestIdleCallback(cb, { timeout: timeoutMs })
    return () => w.cancelIdleCallback?.(handle)
  }
  const timer = setTimeout(cb, fallbackMs)
  return () => clearTimeout(timer)
}
