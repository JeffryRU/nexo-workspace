import { createSignal, onCleanup } from 'solid-js'

const TICK_MS = 30_000

/** Hora actual para los tiempos relativos («2 min»); avanza cada medio minuto mientras vive el componente. */
export function useNow(): () => number {
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), TICK_MS)
  onCleanup(() => clearInterval(timer))
  return now
}
