import type { TurnUsage } from '@nexo/contracts'
import { formatCost, formatDuration, formatTokens } from '../i18n/numbers.ts'

export { formatCost, formatDuration, formatTokens } from '../i18n/numbers.ts'

/** Piezas legibles de las métricas de un turno, en orden fijo; las que faltan se omiten. */
export function usageParts(
  usage: TurnUsage,
  labels: { input: string; output: string; cache: string },
): string[] {
  const parts: string[] = []
  if (usage.inputTokens !== undefined)
    parts.push(`${labels.input} ${formatTokens(usage.inputTokens)}`)
  if (usage.outputTokens !== undefined)
    parts.push(`${labels.output} ${formatTokens(usage.outputTokens)}`)
  const cache = (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
  if (cache > 0) parts.push(`${labels.cache} ${formatTokens(cache)}`)
  if (usage.costUsd !== undefined) parts.push(formatCost(usage.costUsd))
  if (usage.durationMs !== undefined) parts.push(formatDuration(usage.durationMs))
  return parts
}
