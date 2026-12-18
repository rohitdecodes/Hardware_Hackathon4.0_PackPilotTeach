import { fireEvent, render, screen, within } from '@testing-library/react'
import type { Snapshot } from '../../types/api'
import { LiveState } from './LiveState'
import { PocketWheel } from './PocketWheel'
import { pocketStates } from '../../lib/pocketCycles'

const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  type: 'snapshot', source: 'simulator', connected: true, state: 'RUNNING', scenario: 'sort_mixed',
  pocket: 4, homed: true, inspected: 4, exits: 3, in_flight: 1, batch: null, protocol_warnings: [], ...over,
})

const wheel = () => screen.getByRole('group', { name: /^Pocket wheel \(schematic\)/ })
const list = () => screen.getByRole('list', { name: 'Pockets P1–P8' })
const node = (label: string) => within(wheel()).getByRole('button', { name: new RegExp(`^${label}:`) })

// F5: the protocol pocket is a 0–7 index; the text must name the same pocket that is highlighted.
test('current pocket text matches the highlighted pocket (index 4 → P5)', () => {
  render(<LiveState snapshot={snap({ pocket: 4 })} events={[]} />)
  expect(screen.getByRole('region', { name: 'Pocket wheel' })).toHaveTextContent('Current pocket: P5 · In flight: 1')
  const current = wheel().querySelectorAll('[aria-current="location"]')
  expect(current).toHaveLength(1)
  expect(current[0]).toHaveAccessibleName(/^P5: .*reported position$/)
  expect(within(list()).getAllByRole('listitem').filter((li) => li.getAttribute('aria-current') === 'location')[0]).toHaveTextContent(/^P5/)
})

test('pocket 0 is P1 and an unreported pocket is a dash with nothing highlighted', () => {
  const { rerender } = render(<LiveState snapshot={snap({ pocket: 0 })} events={[]} />)
  expect(wheel().querySelector('[aria-current="location"]')).toHaveAccessibleName(/^P1:/)
  rerender(<LiveState snapshot={snap({ pocket: null })} events={[]} />)
  expect(screen.getByRole('region', { name: 'Pocket wheel' })).toHaveTextContent('Current pocket: —')
  expect(screen.getByRole('region', { name: 'Pocket wheel' }).querySelectorAll('[aria-current]')).toHaveLength(0)
  expect(within(wheel()).getAllByRole('button').map((b) => b.getAttribute('aria-label')!.split(':')[0]))
    .toEqual(['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'])
})

test('wheel nodes label pockets P1–P8 from the zero-based index', () => {
  render(<LiveState snapshot={snap({ items: [{ item_seq: 1, pocket: 7, classification: 'PASS', route: 'PASS', exit_detected: true }] })} events={[]} />)
  expect(node('P8')).toHaveAccessibleName('P8: PASS, item #1, exit detected')
  expect(node('P1')).toHaveAccessibleName('P1: No item')
})

describe('U3b pocket wheel', () => {
  const items: Snapshot['items'] = [
    { item_seq: 1, pocket: 0, classification: 'PASS', route: 'PASS', exit_detected: true },
    { item_seq: 2, pocket: 1, classification: 'REJECT', classification_reason: 'FEELER_TRIP', route: 'REJECT', servo_state: 'REJECT_ROUTE_READY', exit_detected: false },
    { item_seq: 3, pocket: 2, classification: 'UNKNOWN', exit_detected: false },
    { item_seq: 4, pocket: 3, classification: null, exit_detected: false },
    // Pocket reuse (target > 8): P1 now holds item 9; its latest cycle wins.
    { item_seq: 9, pocket: 0, classification: 'REJECT', route: 'REJECT', exit_detected: false },
  ]

  test('pocket states come only from reported item cycles', () => {
    render(<LiveState snapshot={snap({ items })} events={[]} />)
    expect(node('P1')).toHaveAccessibleName('P1: REJECT, item #9, no exit yet, 2 cycles')
    expect(node('P2')).toHaveAccessibleName('P2: REJECT, item #2, no exit yet')
    expect(node('P3')).toHaveAccessibleName('P3: UNKNOWN, item #3, no exit yet')
    expect(node('P4')).toHaveAccessibleName('P4: Awaiting classification, item #4')
    expect(node('P6')).toHaveAccessibleName('P6: No item')
  })

  test('an unrecognised classification is never shown as PASS', () => {
    const [p] = pocketStates([{ item_seq: 1, pocket: 0, classification: 'MAYBE', exit_detected: true }])
    expect(p.kind).toBe('awaiting')
    expect(pocketStates([{ item_seq: 1, pocket: 8, classification: 'PASS' }]).every((s) => s.kind === 'empty')).toBe(true)
  })

  test('selecting a pocket lists its cycles with humanised reason, code kept, and exit separate from destination', () => {
    render(<LiveState snapshot={snap({ items })} events={[]} />)
    fireEvent.click(node('P2'))
    const detail = screen.getByRole('region', { name: 'P2 item cycles' })
    const row = within(detail).getAllByRole('row')[1]
    expect(row).toHaveTextContent('#2')
    expect(within(row).getByTitle('FEELER_TRIP')).toBeInTheDocument()
    expect(within(row).getByTitle('REJECT_ROUTE_READY')).toBeInTheDocument()
    expect(within(detail).getByRole('columnheader', { name: 'Exit detected' })).toBeInTheDocument()
    expect(within(detail).getByRole('columnheader', { name: 'Destination confirmed' })).toBeInTheDocument()
    expect(node('P2')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(detail).getByRole('button', { name: 'Clear selection' }))
    expect(screen.queryByRole('region', { name: 'P2 item cycles' })).not.toBeInTheDocument()
  })

  test('keyboard: Enter selects a pocket', () => {
    render(<LiveState snapshot={snap({ items })} events={[]} />)
    fireEvent.keyDown(node('P3'), { key: 'Enter' })
    expect(screen.getByRole('region', { name: 'P3 item cycles' })).toBeInTheDocument()
  })

  test('disconnected: no reported position is drawn, last results are labelled as such', () => {
    render(<LiveState snapshot={snap({ connected: false, pocket: 4, items })} events={[]} />)
    expect(screen.getByRole('region', { name: 'Pocket wheel' }).querySelectorAll('[aria-current]')).toHaveLength(0)
    expect(wheel()).toHaveAccessibleName('Pocket wheel (schematic), no reported position')
    expect(screen.getByText(/last reported before disconnect; no position is shown/)).toBeInTheDocument()
  })

  test('stale heartbeat keeps the position but warns', () => {
    render(<LiveState snapshot={snap({ heartbeat_healthy: false })} events={[]} />)
    expect(screen.getByRole('status')).toHaveTextContent('Heartbeat STALE')
    expect(wheel().querySelector('[aria-current="location"]')).toHaveAccessibleName(/^P5:/)
  })

  test('the highlight animates only while RUNNING', () => {
    const { container, rerender } = render(<LiveState snapshot={snap({ state: 'RUNNING' })} events={[]} />)
    expect(container.querySelectorAll('.halo-in').length).toBeGreaterThan(0)
    rerender(<LiveState snapshot={snap({ state: 'IDLE' })} events={[]} />)
    expect(container.querySelectorAll('.halo-in')).toHaveLength(0)
  })

  test('no rotation direction, angle or next-pocket marks are drawn', () => {
    const { container } = render(<LiveState snapshot={snap({ items })} events={[]} />)
    expect(container.textContent).not.toMatch(/°|clockwise →|next pocket|rpm/i)
    expect(container.querySelectorAll('marker, [marker-end]')).toHaveLength(0)
  })

  test('compact variant is display-only with P1–P8 nodes', () => {
    render(<PocketWheel compact states={pocketStates(items)} current={2} mode="live" />)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.getAllByRole('img').map((n) => n.getAttribute('aria-label')!.split(':')[0])).toEqual(['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'])
    expect(screen.getByRole('img', { name: /^P3:.*reported position$/ })).toHaveAttribute('aria-current', 'location')
  })
})

describe('U3b panels', () => {
  test('device health shows Not reported for anything the device did not send', () => {
    render(<LiveState snapshot={snap({ device_id: 'SIM-1', fw: null })} events={[]} />)
    const health = screen.getByRole('region', { name: 'Device health' })
    expect(health).toHaveTextContent('Device IDSIM-1')
    expect(health).toHaveTextContent('FirmwareNot reported')
    expect(health).toHaveTextContent('HeartbeatNot reported')
    expect(health).toHaveTextContent('Gate (last heartbeat)Not reported')
  })

  test('heartbeat-reported gate and drift are shown verbatim from the latest HB event', () => {
    render(<LiveState snapshot={snap()} events={[{ event_type: 'HB', payload: { type: 'HB', seq: 7, t: 1200, gate_state: 'unknown', home_drift: false } }]} />)
    const health = screen.getByRole('region', { name: 'Device health' })
    expect(health).toHaveTextContent('Gate (last heartbeat)unknown')
    expect(health).toHaveTextContent('Home drift (last heartbeat)No')
  })

  test('batch progress shows received counts with in-flight, or an empty state', () => {
    const batch = { id: 1, lot_number: 'SIM-1', target: 10 } as Snapshot['batch']
    const { rerender } = render(<LiveState snapshot={snap({ batch, inspected: 6, exits: 4, in_flight: 2 })} events={[]} />)
    const bars = within(screen.getByRole('region', { name: 'Batch progress' })).getAllByRole('progressbar')
    expect(bars[0]).toHaveAttribute('aria-valuetext', '6 of 10')
    expect(bars[1]).toHaveAttribute('aria-valuetext', '4 of 10, 2 in flight')
    rerender(<LiveState snapshot={snap({ batch: null })} events={[]} />)
    expect(screen.getByText('No active batch')).toBeInTheDocument()
  })
})

describe('U3b event timeline', () => {
  const events = [
    { event_type: 'ITEM_CLASSIFIED', payload: { type: 'ITEM_CLASSIFIED', seq: 41, t: 12345, item_seq: 3, pocket: 2, classification: 'REJECT', reason: 'FEELER_TRIP' } },
    { event_type: 'EXIT_CONFIRMED', payload: { type: 'EXIT_CONFIRMED', seq: 42, t: 12900, item_seq: 3, pocket: 2, pulse_ms: 20, dt_ms: 80 } },
  ]

  test('collapsed by default; expands to seq, device uptime, readable summary and raw JSON', () => {
    render(<LiveState snapshot={snap()} events={events} />)
    const toggle = screen.getByRole('button', { name: 'Event timeline' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const rows = within(screen.getByRole('list', { name: 'Device events, newest first' })).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('#42')
    expect(rows[0]).toHaveTextContent('12.9 s')
    expect(rows[0]).toHaveTextContent('Item #3 exit detected at P3')
    expect(rows[1]).toHaveTextContent('ITEM_CLASSIFIED')
    expect(rows[1]).toHaveTextContent('Item #3 at P3: REJECT')
    expect(rows[1].querySelector('pre')).toHaveTextContent('"reason": "FEELER_TRIP"')
    // Device uptime only; no wall-clock time is invented.
    expect(rows[0]).not.toHaveTextContent(/\d{1,2}:\d{2}/)
  })

  test('shows the latest 15 events until all are requested', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ event_type: 'HB', payload: { type: 'HB', seq: i + 1, t: i * 100, state: 'IDLE' } }))
    render(<LiveState snapshot={snap()} events={many} />)
    fireEvent.click(screen.getByRole('button', { name: 'Event timeline' }))
    const items = () => within(screen.getByRole('list', { name: 'Device events, newest first' })).getAllByRole('listitem')
    expect(items()).toHaveLength(15)
    expect(items()[0]).toHaveTextContent('#20')
    fireEvent.click(screen.getByRole('button', { name: 'Show all 20 events' }))
    expect(items()).toHaveLength(20)
  })

  test('empty timeline keeps the connect hint', () => {
    render(<LiveState snapshot={null} events={[]} />)
    expect(screen.getByText('No events yet. Connect a device to begin.')).toBeInTheDocument()
  })
})
