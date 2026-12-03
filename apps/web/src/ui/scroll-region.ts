import { onCleanup } from 'solid-js'

/**
 * Mientras el cuerpo desplaza (su contenido es más alto o más ancho que él) lo hace alcanzable con teclado:
 * `tabindex="0"` y `role="region"` con nombre. Sigue su tamaño y el de sus hijos directos (el contenido cambia al
 * cargar datos). Lo usan el cuerpo de los diálogos y las tablas Markdown anchas.
 * Sin `ResizeObserver` (pruebas) no hace nada.
 */
export function watchScroll(label: string): (body: HTMLElement) => void {
  return (body) => {
    const apply = () => {
      const scrolls =
        body.scrollHeight > body.clientHeight + 1 || body.scrollWidth > body.clientWidth + 1
      if (scrolls) {
        body.tabIndex = 0
        body.setAttribute('role', 'region')
        body.setAttribute('aria-label', label)
      } else {
        body.removeAttribute('tabindex')
        body.removeAttribute('role')
        body.removeAttribute('aria-label')
      }
    }
    if (typeof ResizeObserver === 'undefined') return
    const resize = new ResizeObserver(apply)
    const observeAll = () => {
      resize.disconnect()
      resize.observe(body)
      for (const child of body.children) resize.observe(child)
      apply()
    }
    const mutations =
      typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(observeAll)
    mutations?.observe(body, { childList: true })
    observeAll()
    onCleanup(() => {
      resize.disconnect()
      mutations?.disconnect()
    })
  }
}
