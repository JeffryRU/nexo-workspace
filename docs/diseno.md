# Iconos y alineación de cajas (issue #90)

Reglas de diseño que la interfaz cumple y que se comprueban solas. Complementa a [`responsive.md`](responsive.md).

## Iconos

El componente `Icon` (`apps/web/src/ui/Icon.tsx`) pinta SVG en línea: `viewBox="0 0 24 24"`, `fill="none"`,
`stroke="currentColor"`, trazo de **1,75** con extremos y uniones redondeados. Solo `stop`, `circle-half`,
`ellipsis` y los estados `state-needs-input` y `state-done` llevan formas rellenas (siempre `currentColor`). Nunca se pone `width`/`height` en el SVG: el tamaño sale de una clase.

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

### Estados de un agente

Cada estado tiene su silueta, además de su color (`AttentionDot`): se distinguen en blanco y negro y con contraste alto.

| Estado                | Icono               | Forma                                   |
| --------------------- | ------------------- | --------------------------------------- |
| Necesita tu respuesta | `state-needs-input` | Rombo macizo con un signo de admiración |
| Con error             | `state-error`       | Octógono con un aspa                    |
| Terminado, sin ver    | `state-done`        | Círculo macizo con una marca            |
| Trabajando            | `state-working`     | Dos arcos abiertos                      |
| En reposo             | `state-idle`        | Círculo vacío                           |

Los proveedores se distinguen por su nombre y, si el usuario la eligió en Ajustes, por su imagen (`ProviderMark`). El
repositorio y los instaladores no incluyen logos de terceros.

## Alineación y espaciado

- Los espacios salen de `--space-1..6` (2, 4, 8, 12, 16, 24 px). Los valores fuera de escala se dejan solo con motivo y
  con un comentario (p. ej. `margin-left: -18px` de las tareas de Markdown, que compensa la casilla).
- Filas (`ROW_SELECTORS` en `e2e/alineacion.ts`): cabecera de panel, barra de pestañas y cada pestaña, barra de estado,
  cabecera de diálogo, cabecera de la barra lateral, fichas, cabecera de tarjeta de permiso, botones de permiso, barra
  de búsqueda… Los hijos directos comparten el centro vertical con 1 px de tolerancia.
- `auditAlignment` también mide cada `svg.icon` (cuadrado y de exactamente `--icon-sm|md|lg`), que los iconos de un
  mismo rol (`ICON_ROLES`: acciones de panel, barra de pestañas, ficha, barra de estado, cabecera de diálogo…) midan
  lo mismo, que el icono grande de un estado vacío sea `--icon-lg`, que todo `button.icon-button` sea cuadrado y tenga
  `aria-label`, y que el texto del botón de límites de la barra de estado no quede pegado al borde (relleno lateral de
  8 px también en estrecho).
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
  También vigila el porcentaje de cada ventana de límites (en la fila de su nombre, no en una propia) y que la ruta de una
  sesión abierta del historial conserve su separador « · » (en un elemento flex el espacio inicial se colapsa si no lleva
  `white-space: pre`).
- La lista del agente (`VirtualList`) solo suelta el final cuando la subida del scroll es del usuario (rueda, gesto,
  teclas o barra); un recorte o recolocación del navegador no cuenta. Las pruebas que desplazan por código deben
  disparar antes un `wheel` con `deltaY < 0` (`e2e/historial-reanudar.spec.ts`, `e2e/perf.spec.ts`).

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

## Contraste alto (forced-colors)

Con un tema de contraste de Windows (Configuración > Accesibilidad > Temas de contraste), WebView2 activa
`forced-colors: active`: los fondos y colores del CSS se sustituyen por los del sistema y **`box-shadow` desaparece**. Un
estado que solo se marca con sombra, fondo o color deja de verse.

Regla para todo estado nuevo (foco, activo, seleccionado, atención, error, progreso, separador):

- Además del color, el estado lleva algo que sobrevive: `outline` o `border` (ancho ≥ 1 px, estilo distinto de `none`), la
  forma, el subrayado o el estilo del borde (continuo, discontinuo, punteado, doble). Nunca solo `box-shadow` ni solo un
  fondo.
- Se arregla en un `@media (forced-colors: active)` al final del CSS del propio componente, con colores de sistema:
  `Highlight` para lo activo o enfocado, `CanvasText` y `GrayText` para el resto, `ButtonBorder` para líneas separadoras,
  `Canvas` para «vacío». Los colores de sistema no se mezclan con tokens.
- `forced-color-adjust: none` solo donde el color es el contenido (relleno de una barra, punto de atención, divisor): ahí
  se usan únicamente colores de sistema. Los iconos SVG con `currentColor` y las imágenes no necesitan nada.
- Un `:hover` o un estado con contorno lleva `:not(:focus-visible)` para no pisar el anillo de foco.
- Una `border` de color `transparent` no es fiable: se sustituye por un color de sistema; pon el color de forma explícita
  (`Canvas` para ocultarla).

`e2e/contraste.spec.ts` emula `forced-colors: active` (esquemas oscuro y claro, 1280×720 y 480×360) sobre las vistas de
`escena.ts`: mide con `getComputedStyle` que el panel enfocado, la pestaña activa, el foco por teclado, la selección,
los separadores, las barras de límites y los puntos de atención tengan contorno, borde o color distinto del lienzo, y pasa
axe (sin `color-contrast`: con forced-colors axe lee los colores del autor y no los del sistema; los colores los garantiza
el tema de Windows y los tokens ya los vigila `accesibilidad.spec.ts`). `NEXO_CONTRASTE_CAPTURAS=<carpeta>` guarda una captura por vista. Añade a `probe` la medida del estado nuevo.

# Primer arranque y estados vacíos (issue #99)

Lo primero que ve el usuario al instalar es el primer arranque; todo estado sin datos tiene que explicar qué pasa y cuál
es el siguiente paso. Se comprueba en `e2e/primer-arranque.spec.ts`, a 1280×720 y 480×360, con axe (WCAG 2.1 A y AA),
`audit` de `equipos.ts` y las comprobaciones de `alineacion.ts`; `NEXO_EQUIPOS_CAPTURAS=<carpeta>` guarda una captura por
estado y tamaño.

## Regla

Un estado vacío es el componente `EmptyState` (`apps/web/src/ui/EmptyState.tsx`): un `Icon` de 20 px en un círculo de
40 px (32 px con la ventana baja), el mensaje en `--fg-strong`, la pista en `--fg-muted`, las acciones (la principal
en `.text-button.primary`, acento con texto oscuro, 7,9:1) y, si hace falta, un detalle que explica el estado
(`detail`, siempre visible) o contenido secundario (`extra`, se oculta con `max-height: 420px`). Va centrado en su
contenedor: `.empty-fill` lo estira dentro de un área y los diálogos lo usan en línea. Con `live` lleva
`role="status"` (cuando aparece de golpe, como un resultado vacío). No usa encabezados (no rompe el orden de niveles).

| Estado                                                 | Icono                 | Mensaje y acción siguiente                                                                                             |
| ------------------------------------------------------ | --------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Sin espacios ni pestañas (primer arranque, `Welcome`)  | `layers`              | «Bienvenido a Nexo Workspace»: «Crear un espacio» (principal), «Abrir un agente», tres atajos y «Ver todos los atajos» |
| Espacio sin pestañas (`EmptyWorkspace`)                | `terminal`            | «Este espacio no tiene pestañas.»: «Nueva terminal» y «Nuevo agente»                                                   |
| Lista de espacios vacía (barra lateral)                | —                     | Texto breve; la acción está en la bienvenida y en el botón «+» (no se repite)                                          |
| Agente sin sesión (`AgentEmpty`)                       | `sparkle`             | «Nuevo agente»: elige proveedor y escribe; lista lo que falta de los no disponibles                                    |
| Ningún proveedor disponible                            | `alert`               | «Aún no puedes abrir un agente»: qué falta en cada uno y «Volver a comprobar»                                          |
| Historial sin sesiones                                 | `clock`               | «No hay sesiones anteriores.» y cuándo aparecerán                                                                      |
| Memoria sin carpeta o sin observaciones                | `folder`, `layers`    | Qué abrir para verlas / cuándo aparecen solas                                                                          |
| Sin mascotas instaladas                                | `smile`               | «Aún no hay mascotas»: Nexo funciona igual; dónde copiar un paquete (`docs/mascotas.md`)                               |
| Sin datos de límites (indicador de la barra de estado) | `gauge`               | «Aún no hay datos de límites»: aparecen cuando un proveedor que los informa los entrega                                |
| Conectando, daemon que tarda, sin conexión             | `refresh-cw`, `alert` | Pantalla de conexión: aviso de que tarda, «Reintentar» y qué hacer                                                     |

## Proveedores no disponibles

El motivo lo da cada adaptador (`unavailableReason()`) y dice **qué falta y cómo resolverlo**, siempre sin pedir ni leer
credenciales: Nexo nunca inicia sesión. Sin instalar: cómo instalarlo (Claude Code, `npm i -g @openai/codex`,
`npm i -g @google/gemini-cli`, la CLI `agy`, `ollama.com` y `ollama serve`) o qué variable apunta a su ejecutable
(`NEXO_*_EXECUTABLE`). Sin sesión: qué orden ejecutar en una terminal (`claude`, `codex login`, `agy`, la CLI de
Gemini) y que «Nexo no inicia sesión por ti». El panel de agente lo muestra completo en `AgentEmpty` (la ficha del
redactor se recorta con puntos suspensivos); el `title` de la opción deshabilitada del selector lo repite. Con ninguno
disponible el aviso es el centro del panel, con «Volver a comprobar» (vuelve a pedir la lista; el daemon vuelve a
sondear a cada proveedor) y, bajo el botón, una tarjeta por proveedor (nombre en negrita y el motivo debajo). Mientras
ninguno esté listo el redactor se oculta: no hay a dónde enviar.

## Daemon que tarda o se cae

- Al abrir la interfaz, si el daemon aún no escucha, la conexión se reintenta sola (`bootRetry`: 8 intentos, de 0,5 a 4 s)
  y la pantalla sigue en «Conectando con el daemon…» con el aviso «El daemon tarda en responder». Agotados, pasa a «Sin
  conexión» con la causa, una explicación y «Reintentar» (que vuelve a contar los intentos).
- Con la interfaz abierta, si el daemon cae, la franja «Conexión perdida. Reconectando…» (con icono) reintenta con espera
  creciente (`NexoClient`); si el daemon se reinició con un token nuevo se explica qué dirección abrir.

## Ayuda y atajos

La barra de estado tiene un botón «Ayuda» (`help`, a la derecha de las notificaciones) que abre los atajos, con el atajo
de teclado en su `title`. La bienvenida enseña los tres atajos para empezar (nueva pestaña, nueva pestaña de agente,
dividir) y un botón a la lista completa; las pestañas de agente ya mostraban su atajo en el `title`.

## Cabecera de panel compacta

En paneles bajos la cabecera baja de 30 a 24 px y sus botones quedan en 24×24 (el mínimo de WCAG 2.5.8; el icono de 16 px
sigue centrado, 4 px a cada lado). El umbral es el del agente: 420 px de contenido más la cabecera normal de 30 px,
`@container pane (max-height: 450px)`. Para poder consultar el alto, `.pane` es contenedor de tamaño
(`container: pane / size`; antes solo de ancho). Vale para todos los tipos de panel (terminal, agente y visor). Los
tokens son `--pane-header-compact-h` y `--hit-compact`; `compact.test.tsx` vigila que el umbral del CSS sea
`COMPACT_MAX_HEIGHT + --pane-header-h`.

## Mascota (Robi) a nivel de píxel

Revisada a escala 1, 1,25 y 1,5 (`e2e/primer-arranque.spec.ts`, recortes de la mascota y de su contenedor ampliados ×3):

- Robi son SVG de 96 unidades dibujados a 96 px CSS: una unidad por píxel CSS, así que a escala 1 no hay suavizado y a
  1,25 y 1,5 el navegador los rasteriza a 120 y 144 px sin reescalar un mapa de bits. El dibujo queda centrado en su
  recuadro y el recuadro en la columna (0,5 px), el botón de cerrar queda dentro de la columna sin pisar el dibujo, y el
  conjunto no se solapa con la lista de espacios, la zona principal ni la barra de estado.
- Con altura menor de 520 px la mascota se oculta (`companion.css`). Con la barra colapsada, el carril de 72 px solo
  contenía la mascota y quedaba como una columna vacía: ahora el carril desaparece con ella.
