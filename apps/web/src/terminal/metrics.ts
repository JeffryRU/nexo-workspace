/**
 * Avisos de que cambió algo que altera el tamaño de la celda de la terminal: la escala de pantalla (`devicePixelRatio`,
 * p. ej. al mover la ventana a otro monitor) y la carga de fuentes. Quien los usa vuelve a medir y a ajustar.
 */

export type MediaQueryLike = {
  addEventListener(type: 'change', cb: () => void): void
  removeEventListener(type: 'change', cb: () => void): void
}

export type DprEnv = {
  devicePixelRatio: number
  matchMedia(query: string): MediaQueryLike
  /** Opcional (`window`): el aviso de `resize` sirve de respaldo donde la consulta de resolución no avisa. */
  addEventListener?(type: 'resize', cb: () => void): void
  removeEventListener?(type: 'resize', cb: () => void): void
}

/**
 * Llama a `cb` cada vez que cambia `devicePixelRatio`. Una consulta `(resolution: Xdppx)` solo avisa una vez (al
 * dejar de cumplirse), así que se vuelve a armar con la escala nueva en cada cambio. Como respaldo mira también
 * `resize`. Solo avisa si la escala cambió de verdad. Devuelve la función que lo desarma.
 */
export function watchDevicePixelRatio(env: DprEnv, cb: () => void): () => void {
  if (typeof env.matchMedia !== 'function') return () => {}
  let stop: (() => void) | undefined
  let closed = false
  let last = env.devicePixelRatio
  const changed = (): boolean => {
    if (env.devicePixelRatio === last) return false
    last = env.devicePixelRatio
    return true
  }
  const arm = () => {
    const query = env.matchMedia(`(resolution: ${env.devicePixelRatio}dppx)`)
    const onChange = () => {
      query.removeEventListener('change', onChange)
      if (closed) return
      arm()
      if (changed()) cb()
    }
    query.addEventListener('change', onChange)
    stop = () => query.removeEventListener('change', onChange)
  }
  const onResize = () => {
    if (closed || !changed()) return
    stop?.()
    arm()
    cb()
  }
  arm()
  env.addEventListener?.('resize', onResize)
  return () => {
    closed = true
    stop?.()
    env.removeEventListener?.('resize', onResize)
  }
}

export type FontsLike = {
  ready: Promise<unknown>
  addEventListener(type: 'loadingdone', cb: () => void): void
  removeEventListener(type: 'loadingdone', cb: () => void): void
}

/** Llama a `cb` cuando las fuentes pendientes terminan de cargar (ahora, si ya están) y en cada carga posterior. */
export function watchFonts(fonts: FontsLike | undefined, cb: () => void): () => void {
  if (fonts === undefined) return () => {}
  let closed = false
  const onDone = () => {
    if (!closed) cb()
  }
  fonts.addEventListener('loadingdone', onDone)
  void fonts.ready.then(onDone, () => {})
  return () => {
    closed = true
    fonts.removeEventListener('loadingdone', onDone)
  }
}
