import { deviceUptime, eventSummary } from './eventSummary'

test('summaries use only fields present in the payload, with pockets as P1–P8', () => {
  expect(eventSummary('INSPECT_PRESENT', { item_seq: 5, pocket: 0 })).toBe('Item #5 present at P1')
  expect(eventSummary('SERVO_ROUTE', { item_seq: 5, pocket: 7, route: 'PASS', servo_state: 'PASS_ROUTE_READY' })).toMatch(/^Item #5 at P8: PASS route, /)
  expect(eventSummary('NO_EXIT_TIMEOUT', { pocket: 3, waited_ms: 900 })).toBe('No exit at P4 after 900 ms')
  expect(eventSummary('NO_EXIT_TIMEOUT', {})).toBe('No exit')
  expect(eventSummary('DRAIN_FINAL_ITEM', { pending_pocket: 6 })).toBe('Pending item at P7')
  expect(eventSummary('BATCH_PROGRESS', { inspected: 4, target: 10, exits: 3, in_flight: 1 })).toBe('Inspected 4 / 10 · exited 3 · in flight 1')
  expect(eventSummary('SOMETHING_NEW', { x: 1 })).toBe('')
})

test('device uptime is seconds since boot, never a clock time', () => {
  expect(deviceUptime(12345)).toBe('12.3 s')
  expect(deviceUptime(undefined)).toBe('—')
})
