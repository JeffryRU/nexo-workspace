# Responsive en equipos reales (issue #85)

La interfaz se prueba en los tamaños de ventana y escalados de sistema de portátiles y equipos de escritorio
reales, no solo en anchos sueltos. La prueba es `e2e/equipos.spec.ts` (Playwright, con un daemon real y el
proveedor de agente falso); la matriz y las comprobaciones viven en `e2e/equipos.ts`.

## Matriz

Cada combinación es un tamaño de ventana en píxeles CSS más un `deviceScaleFactor` (el escalado de Windows). El
zoom del navegador (Ctrl +/−) equivale a una ventana más pequeña con más escala: 1920×1080 con zoom 150 % es
1280×720 CSS con factor 1,5, y así se modela.

| Familia              | Ejemplos                                                                    |
| -------------------- | --------------------------------------------------------------------------- |
| Portátiles           | 1280×720, 1366×768, 1440×900, 1600×900 con escalados 1, 1,25, 1,5 y 1,75    |
| Escritorio           | 1920×1080 (1, 1,25 → 1536×864, 1,5 → 1280×720, 1,75), 2560×1440 (1, 1,5, 2) |
| Ultrapanorámica y 4K | 3440×1440 (1, 1,25), 3840×2160 (1,5, 2)                                     |
| Zoom del navegador   | 125 y 150 % sobre 1366×768, 1920×1080 y 2560×1440                           |
| Media pantalla       | 960×1040, 683×728 con factor 1,25                                           |
| Mínimo de Tauri      | 480×360 (`WINDOW_MIN_SIZE`), también con factor 1,5                         |

En el CI corre un subconjunto (`ciMatrix`): 1280×720, 1920×1080 a 1,25 y 1,5, 2560×1440, 3440×1440, zoom 150 %
sobre 1920×1080, 960×1040, 683×728 a 1,25 y 480×360. La matriz completa se pide con `NEXO_EQUIPOS=completo`.

## Vistas y comprobaciones

En cada combinación se recorren: terminal con tres paneles y con paneles anidados, agente (conversación larga con
bloques de código, tablas, diff, salida ANSI, permiso y pregunta pendientes, compositor largo, pestaña nueva),
visor de Markdown y de código, historial (lista y sesión), memoria, mascota (diálogo, barra colapsada, visible y
oculta), límites, ayuda, búsqueda de terminal, cajón (< 760 px), un espacio con 14 pestañas y, al final, el aviso de
conexión perdida a los tamaños extremos.

En cada vista se comprueba (`audit`):

- sin desbordamiento del documento ni de los contenedores clave (tolerancia de 1 px);
- ningún interactivo fuera de la ventana, recortado ni tapado (`elementFromPoint` en su centro);
- los diálogos caben en la ventana y su cuerpo se desplaza, con la cabecera alcanzable;
- cada xterm con tamaño válido, sin barra horizontal, con la última fila entera y bien ajustada (#93): no sobra una
  fila entera ni más de una celda de ancho más los 14 px de barra de desplazamiento que reserva `FitAddon` y el relleno
  de xterm. Es igual en Linux y en Windows, y se cumple a escala 1, 1,25 y 1,5; el adaptador vuelve a ajustar al
  cargar o soltar WebGL (que redondea la celda a píxeles de pantalla), al cargar fuentes y al cambiar `devicePixelRatio`;
- objetivos de clic de al menos 24 px;
- el texto con elipsis lleva `title` y el texto no se corta sin elipsis;
- el ancho de lectura del agente no pasa de `--reading-width` (880 px).

La ventana de agentes tiene su propia prueba, `e2e/ventana-agentes.spec.ts`: 1440×900, 960×600, 480×900, 480×360 y
1280×720 con contraste alto, con las mismas comprobaciones (`audit`) y axe. `NEXO_VENTANA_CAPTURAS=<carpeta>` guarda una
captura por pantalla y tamaño.

## Cómo correrla

Desde la raíz (en un VPS o máquina holgada: arranca un daemon por prueba y compila la web):

```
pnpm --filter @nexo/e2e exec playwright test equipos.spec.ts --project=e2e
NEXO_EQUIPOS=completo pnpm --filter @nexo/e2e exec playwright test equipos.spec.ts --project=e2e
```

Variables:

- `NEXO_EQUIPOS=completo`: matriz completa.
- `NEXO_EQUIPOS_NOMBRE=<regex>`: solo las combinaciones cuyo nombre coincida (p. ej. `^3440|minimo`).
- `NEXO_EQUIPOS_SOLO=<texto>`: solo las vistas cuyo nombre contenga el texto.
- `NEXO_EQUIPOS_CAPTURAS=<carpeta>`: guarda un PNG por vista y combinación (`<combinación>__<vista>.png`) para
  revisarlas a ojo; con factor 1,25 o 1,5 sirven para ver la nitidez de los iconos.

La lógica de la matriz tiene pruebas unitarias en `e2e/test/equipos.test.ts` (proyecto `e2e-matriz` de Vitest).

## Tamaño inicial de la ventana

`WINDOW_SIZE` (1280×860 px lógicos) ya no se aplica tal cual: `apps/desktop/src-tauri/src/window_size.rs` lo limita
al 90 % del área útil del monitor principal (sin bajar de `WINDOW_MIN_SIZE`). Así la ventana cabe en un portátil de
1366×768 o en un 1920×1080 al 150 % (1280×720 lógicos), donde antes nacía más alta que la pantalla.

## Decisiones de diseño que la prueba vigila

- Ancho de lectura: el agente (conversación, franjas y redactor) se centra en una columna de `--reading-width`
  (880 px); con ventanas más estrechas ocupa todo el ancho.
- Diálogos: 520 px en portátiles; crecen con la ventana (30 vw, hasta 720 px) en pantallas grandes. Por debajo de
  520 px de ancho o 480 px de alto ocupan toda la ventana.
- Paneles de agente bajos: modo compacto (sección siguiente).
- Con muchos paneles en un mínimo de 120 px, la división se desplaza dentro de su contenedor en vez de aplastarlos.
- La mascota se esconde sola con menos de 520 px de alto.

## Modo compacto del agente (issue #87)

Lo decide la **altura del panel del agente**, no la de la ventana: así también se activa en un panel dividido hacia
abajo en una pantalla grande. `.agent-panel` es un contenedor (`container: agent / size`) y `agent.css` aplica el
modo con `@container agent (max-height: 420px)`. El umbral es `COMPACT_MAX_HEIGHT` (`agent/compact.ts`): con menos
de 420 px el diseño normal (franjas, fichas y tarjetas) deja menos de unas 10 líneas de conversación. Una prueba
unitaria vigila que el CSS y la constante coinciden. Lo que el CSS no puede mover (juntar la memoria con las fichas,
quitar la franja de pendientes) lo hace `createCompact`, que sigue la altura del panel con un `ResizeObserver` y
entrega el modo por contexto (`useCompact`); un panel oculto (altura 0) conserva su modo.

Qué cambia en compacto (fuera de él el diseño es el de siempre):

- **Una fila de fichas.** Con sesión: resumen «proveedor · modelo · esfuerzo» (con `title` completo), modo de
  permisos, la carpeta como icono (ruta en `title` y en `aria-label`), la memoria recibida como icono y «Renovar
  sesión» como botón de icono (mismos textos accesibles, ahora en `sr-only` o `aria-label`). Sin sesión: proveedor,
  modelo y permisos, y un botón «⋯» (`aria-expanded`, `aria-controls`) que despliega esfuerzo, carpeta y los avisos de
  proveedores no disponibles; Esc lo cierra y devuelve el foco al botón.
- **Pendientes en la tarjeta.** La franja «N pendiente(s)» desaparece (queda su región viva `sr-only`, así que los
  lectores oyen lo mismo). Con más de una pendiente, cada tarjeta lleva «k de N» y un botón de icono «Ir al
  siguiente» (`title` con Alt+Shift+↓; el atajo sigue igual).
- **Tarjeta de permiso de una fila.** Herramienta, título (con elipsis y `title`) y botones juntos si caben; la ayuda
  «Pulsa 1-2…» queda oculta a la vista pero enlazada con `aria-describedby`. El detalle del comando se limita a unas
  tres líneas con desplazamiento.
- **Campo de texto de una línea** que crece hasta 4 (8 en modo normal), con enviar y detener a la derecha, alineados
  con la primera línea. Los objetivos de clic miden 28 px (`--hit`).

Líneas de conversación a la vista (`.vlist` ÷ altura de línea, prueba «líneas de conversación visibles» de
`equipos.spec.ts`; el mínimo es el de la prueba, a la derecha el valor medido):

| Caso                                    |       Antes | Después | Mínimo exigido |
| --------------------------------------- | ----------: | ------: | -------------: |
| 480×360, permiso pendiente              |         6,3 |    10,1 |             10 |
| 480×360, sin nada pendiente             |         8,2 |    10,1 |             10 |
| 1280×720, panel dividido, permiso       |         6,4 |    11,6 |             10 |
| 1280×720, panel dividido, sin pendiente |         8,7 |    11,6 |             10 |
| 683×728 (permiso / sin pendiente)       |   23,7 / 26 |   igual |    23,2 / 25,5 |
| 1280×720 (permiso / sin pendiente)      | 23,3 / 25,6 |   igual |    22,8 / 25,1 |
