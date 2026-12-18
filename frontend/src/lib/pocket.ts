/** Number of pockets on the wheel (protocol v1: `pocket` is a 0–7 index). */
export const POCKET_COUNT = 8

/**
 * Operator-facing pocket label. The protocol and backend use a zero-based
 * index (0–7, Pydantic `Field(ge=0, le=7)`); operators see P1–P8.
 * Anything that is not a valid index renders as "—" rather than a guess.
 * Display only: stored, sent and compared values stay zero-based.
 */
export function pocketLabel(index: number | null | undefined): string {
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= POCKET_COUNT) return '—'
  return `P${index + 1}`
}
