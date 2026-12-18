import { render, screen, within } from '@testing-library/react'
import type { Snapshot } from '../../types/api'
import { LiveState } from './LiveState'

const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  type: 'snapshot', source: 'simulator', connected: true, state: 'RUNNING', scenario: 'sort_mixed',
  pocket: 4, homed: true, inspected: 4, exits: 3, in_flight: 1, batch: null, protocol_warnings: [], ...over,
})

// F5: the protocol pocket is a 0–7 index; the text must name the same pocket that is highlighted.
test('current pocket text matches the highlighted pocket (index 4 → P5)', () => {
  render(<LiveState snapshot={snap({ pocket: 4 })} events={[]} />)
  expect(screen.getByText(/Current pocket: P5\b/)).toBeInTheDocument()
  expect(screen.queryByText(/Current pocket: 4\b/)).not.toBeInTheDocument()
  const wheel = screen.getByRole('region', { name: 'Pocket wheel' })
  const highlighted = [...wheel.children].filter((n) => n.className.includes('border-teal-700'))
  expect(highlighted).toHaveLength(1)
  expect(highlighted[0]).toHaveTextContent(/^P5/)
})

test('pocket 0 is P1 and an unreported pocket is a dash with nothing highlighted', () => {
  const { rerender } = render(<LiveState snapshot={snap({ pocket: 0 })} events={[]} />)
  expect(screen.getByText(/Current pocket: P1\b/)).toBeInTheDocument()
  rerender(<LiveState snapshot={snap({ pocket: null })} events={[]} />)
  expect(screen.getByText(/Current pocket: —/)).toBeInTheDocument()
  const wheel = screen.getByRole('region', { name: 'Pocket wheel' })
  expect([...wheel.children].filter((n) => n.className.includes('border-teal-700'))).toHaveLength(0)
  expect(within(wheel).getAllByText(/^P[1-8]$/)).toHaveLength(8)
})

test('wheel nodes label pockets P1–P8 from the zero-based index', () => {
  render(<LiveState snapshot={snap({ items: [{ item_seq: 1, pocket: 7, classification: 'PASS', route: 'PASS', exit_detected: true }] })} events={[]} />)
  const wheel = screen.getByRole('region', { name: 'Pocket wheel' })
  expect(within(wheel).getByText('P8').parentElement).toHaveTextContent('PASS · PASS · exited')
})
