import type { Batch, Snapshot } from '../types/api'
import type { ItemCycle } from './pocketCycles'

/**
 * Batch results during which the device's live item list belongs to the batch:
 * BATCH_START resets the device's items, and they stay with this batch until it
 * ends. A CREATED batch has not been started, so any items the device still
 * reports belong to a previous batch.
 */
export const LIVE_ITEM_RESULTS: readonly string[] = ['RUNNING', 'GATE_CLOSE_REQUIRED', 'DRAINING', 'PAUSED', 'FAULT']

/** Where a batch's item cycles come from. */
export type ItemSource = 'live' | 'stored' | 'none'

/**
 * - live:   the connected device is running this batch (snapshot batch has the same id)
 * - stored: the batch has ended or its device is gone; use the records persisted for this batch id
 * - none:   no batch, or a CREATED batch that has no items yet
 */
export function itemSourceFor(batch: Batch | null, snapshot: Snapshot | null): ItemSource {
  if (!batch || batch.result === 'CREATED') return 'none'
  if (snapshot?.connected && snapshot.batch?.id === batch.id && LIVE_ITEM_RESULTS.includes(batch.result)) return 'live'
  return 'stored'
}

/** Device items that belong to the snapshot's own batch (none while that batch is only CREATED). */
export function liveDeviceItems(snapshot: Snapshot | null): ItemCycle[] {
  if (!snapshot) return []
  if (snapshot.batch?.result === 'CREATED') return []
  return snapshot.items ?? []
}
