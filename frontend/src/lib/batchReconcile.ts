import type { Batch } from '../types/api'

/**
 * Batch results the backend snapshot reports as the active batch
 * (`AppService.snapshot()`: CREATED, RUNNING, GATE_CLOSE_REQUIRED, DRAINING,
 * PAUSED, FAULT). Any other result is final and never appears there.
 */
export const SNAPSHOT_ACTIVE_RESULTS: readonly string[] = ['CREATED', 'RUNNING', 'GATE_CLOSE_REQUIRED', 'DRAINING', 'PAUSED', 'FAULT']

/**
 * F1: the held batch was last seen active, but the snapshot no longer reports
 * an active batch — it has ended (completed, connection lost, stopped). The
 * persisted record must be fetched so the final result is shown instead of
 * the last active state. Never used to start, resume or clear a batch.
 */
export function needsFinalRecord(held: Batch | null, active: Batch | null): held is Batch {
  return Boolean(held && !active && SNAPSHOT_ACTIVE_RESULTS.includes(held.result))
}
