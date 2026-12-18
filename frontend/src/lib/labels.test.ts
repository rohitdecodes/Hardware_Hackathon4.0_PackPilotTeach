import { eventLabel, faultLabel, reasonLabel, servoStateLabel } from './labels'

test('known codes get a readable label and keep the original code', () => {
  expect(reasonLabel('FEELER_TRIP')).toEqual({ label: 'Feeler tripped', code: 'FEELER_TRIP', known: true })
  expect(servoStateLabel('PASS_ROUTE_READY')).toEqual({ label: 'PASS route ready', code: 'PASS_ROUTE_READY', known: true })
  expect(faultLabel('NO_EXIT_TIMEOUT').label).toBe('No exit detected in time')
  expect(eventLabel('EXIT_CONFIRMED').label).toBe('Exit detected')
})

test('unknown codes are shown verbatim, never guessed', () => {
  expect(faultLabel('SOMETHING_NEW')).toEqual({ label: 'SOMETHING_NEW', code: 'SOMETHING_NEW', known: false })
  expect(eventLabel('toString')).toEqual({ label: 'toString', code: 'toString', known: false })
})

test('missing codes render as a dash with an empty code', () => {
  expect(reasonLabel(null)).toEqual({ label: '—', code: '', known: false })
  expect(servoStateLabel(undefined).label).toBe('—')
  expect(faultLabel('').label).toBe('—')
})

test('protected vocabulary is not translated', () => {
  // Machine states and PASS / REJECT / UNKNOWN stay verbatim (decision 2).
  expect(servoStateLabel('MOVING_TO_REJECT').label).toContain('REJECT')
  expect(eventLabel('BATCH_PASS').label).toContain('PASS')
  // An exit is "detected", never described as a confirmed destination.
  expect(eventLabel('EXIT_CONFIRMED').label).not.toMatch(/confirm/i)
})
