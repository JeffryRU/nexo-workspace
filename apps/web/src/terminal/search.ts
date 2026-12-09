// Aparte del adaptador de xterm para que la barra de búsqueda no arrastre xterm al módulo de entrada.

/** Recuento de una búsqueda: `index` es la coincidencia activa (desde 0, o -1 si no se sabe) y `count` cuántas hay. */
export type SearchResults = { index: number; count: number }

/** Con más coincidencias que esto no se resaltan todas y el recuento no da la activa. */
export const SEARCH_HIGHLIGHT_LIMIT = 1000
