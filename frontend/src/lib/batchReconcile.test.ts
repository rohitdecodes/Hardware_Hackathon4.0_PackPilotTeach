import type { Batch } from '../types/api'
import { needsFinalRecord, SNAPSHOT_ACTIVE_RESULTS } from './batchReconcile'

const b = (result: string) => ({ id: 1, result } as Batch)

test('a held batch that was active and is no longer reported needs its final record', () => {
  for (const r of SNAPSHOT_ACTIVE_RESULTS) expect(needsFinalRecord(b(r), null)).toBe(true)
})

test('final, absent or still-reported batches are left alone', () => {
  for (const r of ['PASS', 'REJECT', 'INCONSISTENT', 'ABORTED', 'CONNECTION_LOST']) expect(needsFinalRecord(b(r), null)).toBe(false)
  expect(needsFinalRecord(null, null)).toBe(false)
  expect(needsFinalRecord(b('DRAINING'), b('DRAINING'))).toBe(false)
})
