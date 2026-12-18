/**
 * Operator-facing name for a reported device / batch source. Only the two
 * known values are named; anything else (including missing) is shown
 * honestly rather than defaulting to "simulator".
 */
export function sourceName(source: string | null | undefined): string {
  if (source === 'simulator') return 'Simulator'
  if (source === 'hardware') return 'Hardware'
  return source ? source : 'Unknown source'
}
