/** U3a: Run Batch workflow, controls, batch-scoped items and commissioning disclosure. */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Batch, Product, Snapshot } from '../../types/api'
import type { ItemCycle } from '../../lib/pocketCycles'
import { LiveState } from '../machine/LiveState'
import { RunBatch } from './RunBatch'

const mkBatch = (over: Partial<Batch> = {}): Batch => ({
  id: 2, lot_number: 'SIM-NEW', product_id: 1, profile_version: 1, target: 5,
  inspected_count: 0, exit_count: 0, in_flight: 0, pass_count: 0, reject_count: 0, unknown_count: 0,
  execution_status: 'UNRESOLVED', quality_status: 'NOT_EVALUATED', result: 'CREATED', reject_reason: null,
  source: 'simulator', scenario: 'normal', started_at: null, ended_at: null, duration_ms: null,
  gate_open_confirmed_at: null, gate_closed_confirmed_at: null, final_drain_completed: false, ...over,
})
const OLD_ITEMS: ItemCycle[] = [
  { item_seq: 9, pocket: 0, classification: 'REJECT', classification_reason: 'FEELER_TRIP', route: 'REJECT', servo_state: 'REJECT_ROUTE_READY', exit_detected: true },
  { item_seq: 10, pocket: 1, classification: 'PASS', route: 'PASS', servo_state: 'PASS_ROUTE_READY', exit_detected: true },
]
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  type: 'snapshot', source: 'simulator', connected: true, state: 'READY', scenario: 'normal',
  pocket: 1, homed: true, inspected: 0, exits: 0, in_flight: 0, batch: null, protocol_warnings: [], ...over,
})
const product: Product = {
  id: 1, name: 'M3 hex nut', sku: 'M3', ring_id: 'R1', profile_version: 1, profile: {}, calibration_status: 'SIMULATION_ONLY', active: true,
  readiness: { ready: false, missing: ['steps_per_rev', 'index_settle_ms'], invalid: [], status: 'SIMULATION_ONLY' },
  sort_readiness: { ready: false, missing: ['sort_enabled'], invalid: [], status: 'NOT_MEASURED' },
}
const actions = () => ({
  create: vi.fn(async () => mkBatch()), gateOpen: vi.fn(async () => mkBatch()), begin: vi.fn(async () => mkBatch({ result: 'RUNNING' })),
  gateClosed: vi.fn(async () => mkBatch({ result: 'DRAINING' })), stop: vi.fn(async () => mkBatch({ result: 'ABORTED' })),
})
const run = vi.fn(async (_n: string, fn: () => Promise<unknown>) => { await fn() })

function renderRun(props: Partial<Parameters<typeof RunBatch>[0]> = {}) {
  const a = actions()
  const utils = render(<RunBatch snapshot={snap()} products={[product]} batch={null} setBatch={() => {}} actions={a}
    onHome={async () => {}} pending={null} runAction={run} {...props} />)
  return { ...utils, a }
}

describe('batch-scoped item results', () => {
  test('a newly CREATED batch never shows the previous batch’s device items', () => {
    const b = mkBatch()
    renderRun({ batch: b, snapshot: snap({ batch: b, items: OLD_ITEMS }) })
    const results = screen.getByRole('region', { name: 'Item results' })
    expect(results).toHaveTextContent('This batch has not started.')
    expect(within(results).queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByText('#9')).not.toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Batch pocket wheel' })).getAllByRole('img', { name: /No item$/ })).toHaveLength(8)
  })

  test('while the device runs this batch, its live items are shown', () => {
    const b = mkBatch({ result: 'RUNNING', gate_open_confirmed_at: 'x' })
    renderRun({ batch: b, snapshot: snap({ state: 'RUNNING', batch: b, items: OLD_ITEMS }) })
    const table = screen.getByRole('table', { name: 'Item classifications' })
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    expect(screen.getByRole('region', { name: 'Item results' })).toHaveTextContent('Live from the device for this batch.')
    // friendly reason with the original code kept
    expect(within(table).getByText('FEELER_TRIP')).toBeInTheDocument()
  })

  test('an ended batch shows the records stored for its own id, not the device list', async () => {
    const loadItems = vi.fn(async (id: number) => (id === 1 ? [OLD_ITEMS[1]] : []))
    const b = mkBatch({ id: 1, lot_number: 'SIM-OLD', result: 'PASS', execution_status: 'COMPLETED' })
    renderRun({ batch: b, snapshot: snap({ items: [{ item_seq: 99, pocket: 5, classification: 'UNKNOWN' }] }), loadItems })
    expect(loadItems).toHaveBeenCalledWith(1)
    expect(await screen.findByText('Recorded for this batch.')).toBeInTheDocument()
    const table = await screen.findByRole('table', { name: 'Item classifications' })
    expect(within(table).getAllByRole('row')).toHaveLength(2)
    expect(within(table).getByText('#10')).toBeInTheDocument()
    expect(screen.queryByText('#99')).not.toBeInTheDocument()
  })

  test('a late response for a previous batch is never shown under the next batch', async () => {
    let resolveOld!: (v: ItemCycle[]) => void
    const loadItems = vi.fn((id: number) => (id === 1 ? new Promise<ItemCycle[]>((r) => { resolveOld = r }) : Promise.resolve([])))
    const { rerender, a } = renderRun({ batch: mkBatch({ id: 1, result: 'PASS' }), snapshot: snap(), loadItems })
    rerender(<RunBatch snapshot={snap()} products={[product]} batch={mkBatch({ id: 3, result: 'ABORTED' })} setBatch={() => {}} actions={a}
      onHome={async () => {}} pending={null} runAction={run} loadItems={loadItems} />)
    await act(async () => { resolveOld(OLD_ITEMS) })
    expect(screen.queryByRole('table', { name: 'Item classifications' })).not.toBeInTheDocument()
  })

  test('narrow screens get item cards with the same data', () => {
    const b = mkBatch({ result: 'RUNNING', gate_open_confirmed_at: 'x' })
    renderRun({ batch: b, snapshot: snap({ state: 'RUNNING', batch: b, items: OLD_ITEMS }) })
    const cards = within(screen.getByRole('list', { name: 'Item results (cards)' })).getAllByRole('listitem')
    expect(cards).toHaveLength(2)
    expect(cards[0]).toHaveTextContent('#9 · P1')
    expect(cards[0]).toHaveTextContent('exit detected')
  })

  test('Live State also hides the previous batch’s pocket results while the new batch is CREATED', () => {
    render(<LiveState snapshot={snap({ batch: mkBatch(), items: OLD_ITEMS })} events={[]} />)
    const wheel = screen.getByRole('group', { name: /^Pocket wheel/ })
    expect(within(wheel).getAllByRole('button', { name: /: No item/ })).toHaveLength(8)
  })
})

describe('six-step workflow (display-only)', () => {
  const steps = () => within(screen.getByRole('list', { name: 'Batch workflow' })).getAllByRole('listitem')

  test('disconnected: profile and target done, Home blocked with the reason', () => {
    renderRun({ snapshot: null })
    const s = steps()
    expect(s.map((li) => li.textContent?.match(/^\d+(.*?)(Done|Next|Blocked|Waiting)/)?.[2])).toEqual(['Done', 'Done', 'Blocked', 'Waiting', 'Waiting', 'Waiting'])
    expect(s[2]).toHaveTextContent('Connect a device')
  })

  test('homed with a created batch: the gate step is current; the stepper has no buttons', () => {
    const b = mkBatch()
    renderRun({ batch: b, snapshot: snap({ batch: b }) })
    const s = steps()
    expect(s[4]).toHaveAttribute('aria-current', 'step')
    expect(s[3]).toHaveTextContent('SIM-NEW')
    expect(within(screen.getByRole('list', { name: 'Batch workflow' })).queryAllByRole('button')).toHaveLength(0)
  })

  test('running: every step done, step 6 shows the reported result', () => {
    const b = mkBatch({ result: 'RUNNING', gate_open_confirmed_at: 'x' })
    renderRun({ batch: b, snapshot: snap({ state: 'RUNNING', batch: b }) })
    expect(steps().every((li) => li.textContent?.includes('Done'))).toBe(true)
    expect(steps()[5]).toHaveTextContent('RUNNING')
  })
})

describe('operator controls keep their rules', () => {
  test('Start batch enabled only when ready; it calls begin, never automatically', async () => {
    const b = mkBatch({ gate_open_confirmed_at: 'x' })
    const { a } = renderRun({ batch: b, snapshot: snap({ batch: b }) })
    expect(a.begin).not.toHaveBeenCalled()
    const start = screen.getByRole('button', { name: 'Start batch' })
    expect(start).toBeEnabled()
    await act(async () => { fireEvent.click(start) })
    expect(a.begin).toHaveBeenCalledWith(2)
  })

  test('Start is disabled when not homed', () => {
    const b = mkBatch({ gate_open_confirmed_at: 'x' })
    renderRun({ batch: b, snapshot: snap({ batch: b, homed: false }) })
    expect(screen.getByRole('button', { name: 'Start batch' })).toBeDisabled()
  })

  test('Safe stop appears only while RUNNING or GATE_CLOSE_REQUIRED, separate from Start', async () => {
    const { rerender, a } = renderRun({ batch: mkBatch(), snapshot: snap() })
    expect(screen.queryByRole('button', { name: 'Safe stop' })).not.toBeInTheDocument()
    expect(screen.getByText('Safe stop is available while a batch is running.')).toBeInTheDocument()
    const running = mkBatch({ result: 'RUNNING', gate_open_confirmed_at: 'x' })
    rerender(<RunBatch snapshot={snap({ state: 'RUNNING', batch: running })} products={[product]} batch={running} setBatch={() => {}}
      actions={a} onHome={async () => {}} pending={null} runAction={run} />)
    const stop = screen.getByRole('button', { name: 'Safe stop' })
    expect(stop.className).toMatch(/bg-bad/)
    expect(screen.queryByText(/EMERGENCY/i)).not.toBeInTheDocument()
    await act(async () => { fireEvent.click(stop) })
    expect(a.stop).toHaveBeenCalledWith(2)
  })

  test('gate-close attention bar confirms inline', async () => {
    const b = mkBatch({ result: 'GATE_CLOSE_REQUIRED', gate_open_confirmed_at: 'x' })
    const { a } = renderRun({ batch: b, snapshot: snap({ state: 'GATE_CLOSE_REQUIRED', batch: b }) })
    const bar = screen.getByRole('alert')
    expect(bar).toHaveTextContent('This is an operator acknowledgement, not a gate sensor reading.')
    await act(async () => { fireEvent.click(within(bar).getByRole('button', { name: 'Gate is closed — confirm' })) })
    expect(a.gateClosed).toHaveBeenCalledWith(2)
  })
})

describe('commissioning disclosure', () => {
  const props = () => ({ onSaveProfile: vi.fn(async () => product), onCommission: vi.fn(async () => product) })

  test('collapsed by default with the real readiness summary; all 12 steps and 18 numeric fields kept', () => {
    renderRun(props())
    const toggle = screen.getByRole('button', { name: 'Teach wizard / commissioning' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveAccessibleDescription('SIMULATION_ONLY · Profile SIMULATION_ONLY · Sorting NOT_MEASURED · 2 motion/sensor + 1 servo values missing')
    fireEvent.click(toggle)
    const section = screen.getByRole('region', { name: 'Hardware commissioning' })
    expect(within(section).getAllByRole('listitem')).toHaveLength(12)
    expect(within(section).getAllByRole('spinbutton')).toHaveLength(18)
    for (const g of ['Motion', 'Sensors', 'Feeler', 'Servo (Y-diverter)', 'Validate & save']) expect(within(section).getByRole('group', { name: g })).toBeInTheDocument()
  })

  test('unsaved input survives collapse; READY needs the measured-on-machine confirmation', async () => {
    const p = props()
    renderRun(p)
    const toggle = screen.getByRole('button', { name: 'Teach wizard / commissioning' })
    fireEvent.click(toggle)
    fireEvent.change(screen.getByLabelText('steps_per_rev'), { target: { value: '2048' } })
    fireEvent.click(toggle); fireEvent.click(toggle)
    expect(screen.getByLabelText('steps_per_rev')).toHaveValue(2048)
    expect(screen.getByRole('button', { name: 'Mark READY (commission)' })).toBeDisabled()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save measured values' })) })
    expect(p.onSaveProfile).toHaveBeenCalledWith(1, expect.objectContaining({ steps_per_rev: 2048, index_settle_ms: null }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'I confirm these values were measured on the actual machine' }))
    expect(screen.getByRole('button', { name: 'Mark READY (commission)' })).toBeEnabled()
  })
})

describe('U8: a held batch is described by its own values', () => {
  test('after a remount the disabled fields and step 02 show the batch target and product, not the draft defaults', () => {
    const other: Product = { ...product, id: 7, name: 'M4 washer', sku: 'M4' }
    const b = mkBatch({ product_id: 7, target: 10, result: 'GATE_CLOSE_REQUIRED', gate_open_confirmed_at: 'x' })
    renderRun({ batch: b, products: [product, other], snapshot: snap({ state: 'GATE_CLOSE_REQUIRED', batch: b }) })
    const input = screen.getByRole('spinbutton', { name: 'Items to process' })
    expect(input).toHaveValue(10)
    expect(input).toBeDisabled()
    expect(screen.getByRole('combobox', { name: 'Product' })).toHaveValue('7')
    expect(document.body).toHaveTextContent('10 items')
    expect(document.body).not.toHaveTextContent('5 items')
    expect(document.body).toHaveTextContent('M4 washer')
  })

  test('the wheel centre may break a long state only after an underscore', () => {
    const b = mkBatch({ target: 10, result: 'GATE_CLOSE_REQUIRED', gate_open_confirmed_at: 'x' })
    renderRun({ batch: b, snapshot: snap({ state: 'GATE_CLOSE_REQUIRED', batch: b }) })
    const wheel = screen.getByRole('region', { name: 'Batch pocket wheel' })
    const centre = within(wheel).getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === 'GATE_CLOSE_REQUIRED')
    expect(centre.querySelectorAll('wbr')).toHaveLength(2)
  })

  test('without a batch the draft target is editable', () => {
    renderRun()
    const input = screen.getByRole('spinbutton', { name: 'Items to process' })
    expect(input).toBeEnabled()
    fireEvent.change(input, { target: { value: '12' } })
    expect(input).toHaveValue(12)
  })
})
