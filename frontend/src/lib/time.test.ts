import { formatTimestamp, formatUtc, isoWithOffset, parseApiTime } from './time'

test('explicit-offset API values convert to the viewer zone and show the offset', () => {
  expect(formatTimestamp('2026-12-18T04:27:07.408164+00:00', 'Asia/Kolkata')).toBe('2026-12-18 09:57:07 UTC+5:30')
  expect(formatTimestamp('2026-12-18T04:27:07+00:00', 'America/New_York')).toBe('2026-12-17 23:27:07 UTC-5')
  expect(formatTimestamp('2026-12-18T04:27:07Z', 'UTC')).toBe('2026-12-18 04:27:07 UTC')
})

test('values without an offset (records stored before F7) are UTC, never local', () => {
  expect(formatTimestamp('2026-12-18T04:27:07.408164', 'Asia/Kolkata')).toBe('2026-12-18 09:57:07 UTC+5:30')
  expect(parseApiTime('2026-12-18T04:27:07')?.toISOString()).toBe('2026-12-18T04:27:07.000Z')
  expect(formatUtc('2026-12-18T23:59:59.9')).toBe('2026-12-18 23:59:59 UTC')
})

test('date rolls over with the zone; missing and unparseable values are never invented', () => {
  expect(formatTimestamp('2026-12-18T20:00:00+00:00', 'Asia/Kolkata')).toBe('2026-12-19 01:30:00 UTC+5:30')
  expect(formatTimestamp(null)).toBeNull()
  expect(formatTimestamp('')).toBeNull()
  expect(formatTimestamp('not a time')).toBe('not a time')
  expect(isoWithOffset('2026-12-18T04:27:07')).toBe('2026-12-18T04:27:07.000Z')
  expect(isoWithOffset('garbage')).toBeUndefined()
})
