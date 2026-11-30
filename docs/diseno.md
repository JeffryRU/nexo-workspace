# Iconos y alineación de cajas (issue #90)

Reglas de diseño que la interfaz cumple y que se comprueban solas. Complementa a [`responsive.md`](responsive.md).

## Iconos

El componente `Icon` (`apps/web/src/ui/Icon.tsx`) pinta SVG en línea: `viewBox="0 0 24 24"`, `fill="none"`,
`stroke="currentColor"`, trazo de **1,75** con extremos y uniones redondeados. Solo `stop`, `circle-half` y `ellipsis`
llevan formas rellenas (siempre `currentColor`). Nunca se pone `width`/`height` en el SVG: el tamaño sale de una clase.

| Token       | Clase     |  px | Uso                                                                                                                       |
| ----------- | --------- | --: | ------------------------------------------------------------------------------------------------------------------------- |
| `--icon-sm` | `icon-sm` |  14 | Dentro de texto o de controles pequeños: cerrar pestaña, chevron de bloque plegable, estado de acción o de plan, «Volver» |
| `--icon-md` | `icon-md` |  16 | Por omisión: botones de icono (`--hit` 28 px), barra de estado, fichas, cabeceras de panel y de diálogo                   |
| `--icon-lg` | `icon-lg` |  20 | Reservado para elementos destacados (hoy sin usos)                                                                        |

Reglas:

- Los tres tamaños son **pares**: un icono de 14, 16 o 20 px en un botón de 28 px deja 7, 6 o 4 px a cada lado, siempre
  píxeles enteros con escala 1. Con escalas fraccionarias (1,25 y 1,5) Chromium reparte el redondeo por su cuenta; lo
  que se vigila es que el centro del `<svg>` coincida con el del botón (tolerancia 0,5 px).
- Ningún glifo de texto o emoji hace de icono (×, ↑, ⋯, ▸, ✓, ○, ●, ◐…). El plan del agente usa `circle`,
  `circle-half` y `check`. El signo «−» de las estadísticas de un diff es tipografía, no un icono.
- Todo botón que solo tiene icono lleva `aria-label` y `title`. Los iconos son `aria-hidden`.
- Si hace falta un icono nuevo: coordenadas dentro de 24, a ser posible enteras (o múltiplos de 1,5, que a 16 px caen en
  la rejilla), y registrarlo en `ICONS` (el registro lo valida `Icon.design.test.tsx`).

## Alineación y espaciado

- Los espacios salen de `--space-1..6` (2, 4, 8, 12, 16, 24 px). Los valores fuera de escala se dejan solo con motivo y
  con un comentario (p. ej. `margin-left: -18px` de las tareas de Markdown, que compensa la casilla).
- Filas (`ROW_SELECTORS` en `e2e/alineacion.ts`): cabecera de panel, barra de pestañas y cada pestaña, barra de estado,
  cabecera de diálogo, cabecera de la barra lateral, fichas, cabecera de tarjeta de permiso, botones de permiso, barra
  de búsqueda… Los hijos directos comparten el centro vertical con 1 px de tolerancia.
- Los diálogos comparten relleno de cabecera (`.dialog-header`) y de cuerpo (`.dialog-body`); las tarjetas de permiso,
  de pregunta, de plan y de error comparten el suyo (`var(--space-3) var(--space-4)`).
- La cabecera de permiso (etiqueta de la herramienta, título y contador) alinea por el centro, no por la línea base:
  la etiqueta es monoespaciada y más pequeña, y por línea base quedaba 1,5 px por encima del resto.

## Fuentes y Windows

`--font-mono` pone delante fuentes que existen en cada sistema: las Nerd Font del usuario, `Cascadia Mono` y `Consolas`
(Windows), `Menlo` (macOS), `DejaVu Sans Mono` y `Liberation Mono` (Linux). No se empaqueta ninguna fuente.

El CI corre un subconjunto de la matriz en `windows-latest` (`equipos-windows`: 1280×720 a 1, 1920×1080 a 1,25 y 1,5) y
sube las capturas como artefacto `capturas-equipos-windows`. La comprobación de ajuste de la terminal es la misma
en Linux y en Windows: no sobra una fila entera ni más de una celda de ancho más el hueco de la barra de desplazamiento
(14 px que reserva `FitAddon`) y el relleno de xterm (#93; antes toleraba 32 px más el 15 % o el 10 % del ancho).

La celda de la terminal la mide xterm según el renderer: el DOM usa el ancho real del carácter (7,83 px) y WebGL lo redondea
hacia abajo a píxeles de pantalla (7 px a escala 1). Por eso `xterm-adapter.ts` vuelve a ajustar al cargar o soltar WebGL, al
cargar las fuentes y al cambiar `devicePixelRatio` (`metrics.ts`); si no, las columnas salen calculadas con la celda del DOM
y la terminal deja sin usar un 10–15 % del ancho.

## Comprobaciones automáticas

- `apps/web/src/ui/Icon.design.test.tsx`: registro de iconos (viewBox, trazo, rellenos, coordenadas), tamaños en tokens
  pares, sin tamaños sueltos en CSS ni en `<Icon size>`, sin glifos de texto en TSX y botones de icono con `aria-label` y
  `title`.
- `e2e/alineacion.ts`, llamada desde `equipos.spec.ts` en cada vista y combinación: centrado de iconos (0,5 px), centro
  vertical de las filas (1 px) y coherencia de rellenos entre diálogos y entre tarjetas.

# Accesibilidad (issue #94)

Objetivo: WCAG 2.1 AA. Se comprueba solo con `e2e/accesibilidad.spec.ts` (axe con las etiquetas `wcag2a`, `wcag2aa`,
`wcag21a` y `wcag21aa`, a 1280×720 y en el cajón de 683×728) sobre la misma escena de `equipos.spec.ts`
(`e2e/escena.ts`). Las violaciones `serious` y `critical` hacen fallar la prueba; las `moderate` y `minor` quedan en un
informe adjunto al resultado de Playwright (`axe-no-bloqueantes-*.txt`). No se excluye nada del análisis: axe también
revisa el DOM de xterm. Un id repetido se comprueba aparte (axe retiró esa regla).

## Contraste mínimo

| Qué                                                                | Mínimo | Dónde se comprueba                                     |
| ------------------------------------------------------------------ | -----: | ------------------------------------------------------ |
| Texto (`--fg`, `--fg-strong`, `--fg-muted`, acentos de estado)     |  4,5:1 | `e2e/test/accesibilidad.test.ts` (tokens) y axe        |
| Texto atenuado sobre hover (`--bg-hover`) y activo (`--bg-active`) |  4,5:1 | `e2e/test/accesibilidad.test.ts`                       |
| Anillo de foco, iconos y bordes que transmiten estado              |    3:1 | `e2e/test/accesibilidad.test.ts` y el recorrido de Tab |

- Los colores se ajustan en los tokens de `apps/web/src/styles/app.css`, nunca con un color suelto en un componente.
- No se atenúa un texto con `opacity`: baja el contraste sin que un token lo refleje. Se usa `--fg-muted`. `opacity` solo
  vale en controles deshabilitados (WCAG los exime) y en animaciones.
- `--fg-muted` pasó de `#7f848e` a `#979da8`: sobre `--bg-elevated` con hover pasó de 3,87:1 a 5,34:1 y con el
  fondo activo de 3,42:1 a 4,72:1 (el peor caso). El resto de tokens de texto ya superaba 4,5:1.

## Foco y teclado

- Todo control alcanzable con teclado muestra `:focus-visible` con un anillo de 2 px de `--focus-ring` (7:1 sobre las
  superficies). Nunca se pone `outline: none` sin un indicador equivalente.
- Orden de Tab: barra lateral, pestañas, panel y barra de estado. Las pestañas usan tabindex itinerante (solo la
  seleccionada está en el orden; flechas, Inicio y Fin mueven). El botón de cerrar de cada pestaña queda fuera del
  árbol de accesibilidad (`aria-hidden`, `tabindex=-1`) porque un `tablist` solo puede contener pestañas; con teclado
  se cierra con Alt+Shift+W.
- La terminal consume Tab (va al intérprete de órdenes): es la única excepción a «sin trampas de foco» y se sale de
  ella con Alt+flechas, que mueven el foco entre paneles.
- Los diálogos (`Dialog`) y el cajón de espacios enfocan su caja al abrir, atrapan Tab y Shift+Tab, se cierran con Esc y
  devuelven el foco a lo que lo tenía.
- Un área con desplazamiento propio (el cuerpo del visor) es alcanzable con teclado: `tabindex="0"`, `role="region"` y
  nombre.

## Estructura

- `main` (área de trabajo: pestañas y paneles), `nav` con nombre (espacios de trabajo) y `contentinfo` (barra de estado).
  Los diálogos son `role="dialog"` con `aria-modal` y nombre.
- Los controles que solo tienen icono llevan `aria-label` (ver arriba). Los encabezados no saltan de nivel.

## Movimiento reducido

Con `prefers-reduced-motion: reduce` no hay animaciones ni transiciones: cada componente que anima (mascota, spinners,
pulsos, desvanecidos de pestañas y del cajón) lleva su bloque `@media (prefers-reduced-motion: reduce)` junto a la
animación. Toda animación o transición nueva trae el suyo. La mascota queda en su primer cuadro. La prueba lo mide en todas las vistas con `getComputedStyle` y `document.getAnimations()`, y comprueba que sin
la preferencia sí hay movimiento (que la comprobación no sea vacía).
