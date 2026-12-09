/**
 * Cifras de la interfaz con las convenciones del español (`Intl`, locale `es`): coma decimal, punto de millares a partir
 * de 10 000 y el símbolo de la moneda detrás. Un único sitio para memoria, visor y tokens del agente.
 */

const LOCALE = 'es'

const decimal1 = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 })
const integer = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 })
const usd = (digits: number) =>
  new Intl.NumberFormat(LOCALE, {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
const usd2 = usd(2)
const usd4 = usd(4)

const safe = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0)

/** Número entero o con un decimal: `12345.6` → «12.345,6». No finitos o negativos → «0». */
export function formatNumber(n: number): string {
  return decimal1.format(safe(n))
}

/** Tokens: `950` → «950», `1234` → «1,2 k», `2 500 000` → «2,5 M». */
export function formatTokens(n: number): string {
  const v = safe(n)
  if (v >= 1_000_000) return `${decimal1.format(v / 1_000_000)} M`
  if (v >= 1000) return `${decimal1.format(v / 1000)} k`
  return integer.format(v)
}

/** Dólares con la precisión justa: por debajo de un céntimo, cuatro decimales (`0.0042` → «0,0042 $»). */
export function formatCost(amount: number): string {
  const v = safe(amount)
  return v > 0 && v < 0.01 ? usd4.format(v) : usd2.format(v)
}

/** Tamaño en bytes: «512 B», «1,5 KiB», «3,2 MiB», «1,1 GiB». */
export function formatBytes(bytes: number): string {
  const v = safe(bytes)
  if (v < 1024) return `${integer.format(v)} B`
  if (v < 1024 ** 2) return `${decimal1.format(v / 1024)} KiB`
  if (v < 1024 ** 3) return `${decimal1.format(v / 1024 ** 2)} MiB`
  return `${decimal1.format(v / 1024 ** 3)} GiB`
}

/** Duración: «850 ms», «2,5 s», «3 min 4 s». */
export function formatDuration(ms: number): string {
  const v = safe(ms)
  if (v < 1000) return `${integer.format(v)} ms`
  const s = v / 1000
  // 59,96 s se redondearía a «60 s»: desde ahí ya se cuenta en minutos.
  if (s < 59.95) return `${decimal1.format(s)} s`
  const total = Math.round(s)
  return `${integer.format(Math.floor(total / 60))} min ${integer.format(total % 60)} s`
}
