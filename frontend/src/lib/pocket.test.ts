import { POCKET_COUNT, pocketLabel } from './pocket'

test('zero-based protocol index maps to P1–P8', () => {
  expect(pocketLabel(0)).toBe('P1')
  expect(pocketLabel(4)).toBe('P5')
  expect(pocketLabel(7)).toBe('P8')
  expect(Array.from({ length: POCKET_COUNT }, (_, i) => pocketLabel(i))).toEqual(['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'])
})

test('missing or invalid indexes render as a dash', () => {
  for (const bad of [null, undefined, -1, 8, 9, 1.5, Number.NaN]) expect(pocketLabel(bad)).toBe('—')
})
