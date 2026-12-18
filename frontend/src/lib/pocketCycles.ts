import type { Snapshot } from '../types/api'
import { POCKET_COUNT } from './pocket'

export type ItemCycle = NonNullable<Snapshot['items']>[number]

/**
 * Display state of one pocket, derived only from reported item cycles
 * (`snapshot.items`) — never from timing, direction or prediction.
 *
 * - empty:     no item cycle has been reported in this pocket
 * - awaiting:  item inspected, no classification reported yet
 * - PASS / REJECT / UNKNOWN: reported classification of the latest cycle
 */
export type PocketKind = 'empty' | 'awaiting' | 'PASS' | 'REJECT' | 'UNKNOWN'

export interface PocketState {
  pocket: number
  kind: PocketKind
  /** Latest cycle in this pocket (highest item_seq), if any. */
  latest: ItemCycle | null
  /** All cycles reported in this pocket, oldest first (pockets are reused when target > 8). */
  cycles: ItemCycle[]
  /** Exit detected for the latest cycle. Exit detected ≠ destination confirmed. */
  exitDetected: boolean
}

function kindOf(c: ItemCycle | null): PocketKind {
  if (!c) return 'empty'
  const cls = c.classification
  if (cls === 'PASS' || cls === 'REJECT' || cls === 'UNKNOWN') return cls
  // Any other / missing classification is shown as not yet classified, never as PASS.
  return 'awaiting'
}

/** One entry per pocket P1–P8 (index 0–7). Items with an invalid pocket index are ignored. */
export function pocketStates(items: Snapshot['items']): PocketState[] {
  const byPocket: ItemCycle[][] = Array.from({ length: POCKET_COUNT }, () => [])
  for (const it of items ?? []) {
    if (Number.isInteger(it.pocket) && it.pocket >= 0 && it.pocket < POCKET_COUNT) byPocket[it.pocket].push(it)
  }
  return byPocket.map((list, pocket) => {
    const cycles = [...list].sort((a, b) => a.item_seq - b.item_seq)
    const latest = cycles.length ? cycles[cycles.length - 1] : null
    return { pocket, kind: kindOf(latest), latest, cycles, exitDetected: Boolean(latest?.exit_detected) }
  })
}

/** Short operator label for a pocket kind. Classification words stay verbatim. */
export const KIND_LABEL: Record<PocketKind, string> = {
  empty: 'No item', awaiting: 'Awaiting classification', PASS: 'PASS', REJECT: 'REJECT', UNKNOWN: 'UNKNOWN',
}
