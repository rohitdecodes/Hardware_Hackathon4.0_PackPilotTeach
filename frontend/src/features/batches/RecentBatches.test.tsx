/** U4: Recent Batches filters, sorting, legacy values, batch detail, item timeline and exports. */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Batch, BatchEvents, Product } from '../../types/api'
import { RecentBatches, filterBatches, NO_FILTERS, scenarioText } from './RecentBatches'

const mk = (over: Partial<Batch>): Batch => ({
  id: 1, lot_number: 'SIM-AAA', product_id: 1, profile_version: 1, target: 10,
  inspected_count: 10, exit_count: 10, in_flight: 0, pass_count: 10, reject_count: 0, unknown_count: 0,
  execution_status: 'COMPLETED', quality_status: 'ALL_PASS', result: 'PASS', reject_reason: null,
  source: 'simulator', scenario: 'normal', started_at: '2026-12-18T04:27:07.408164', ended_at: '2026-12-18T04:27:16.325553', duration_ms: 8917,
  gate_open_confirmed_at: '2026-12-18T04:27:06', gate_closed_confirmed_at: '2026-12-18T04:27:15', final_drain_completed: true, ...over,
})
const BATCHES: Batch[] = [
  mk({ id: 1, lot_number: 'SIM-AAA' }),
  mk({ id: 2, lot_number: 'SIM-CCC', pass_count: 7, reject_count: 3, quality_status: 'REJECTS_PRESENT' }),
  mk({ id: 3, lot_number: 'HW-BBB', source: 'hardware', inspected_count: 0, exit_count: 0, pass_count: 0, reject_count: 0,
    execution_status: 'FAULTED', quality_status: 'NOT_EVALUATED', result: 'ABORTED', reject_reason: 'FEELER_UNSAFE' }),
  // legacy pre-Phase-3 record: no counts / statuses stored
  mk({ id: 4, lot_number: 'OLD-001', pass_count: undefined, reject_count: undefined, unknown_count: undefined, execution_status: undefined, quality_status: undefined }),
]
const products: Product[] = [{ id: 1, name: 'M3 hex nut', sku: 'M3', ring_id: 'R8', profile_version: 4, profile: {}, calibration_status: 'SIMULATION_ONLY', active: true }]

const events = (b: Batch, over: Partial<BatchEvents> = {}): BatchEvents => ({
  batch: b,
  item_cycles: [
    { item_seq: 2, pocket: 1, classification: 'REJECT', classification_reason: 'FEELER_TRIP', route: 'REJECT', servo_state: 'REJECT_ROUTE_READY', exit_detected: true, destination_confirmed: false, pulse_ms: 31, dt_ms: 120 },
    { item_seq: 1, pocket: 0, classification: 'PASS', classification_reason: null, route: 'PASS', servo_state: 'PASS_ROUTE_READY', exit_detected: false, destination_confirmed: false, pulse_ms: null, dt_ms: null },
  ],
  item_events: [],
  fault_events: [],
  device_events: [
    { id: 11, device_seq: 5, event_type: 'ITEM_CLASSIFIED', payload: { t: 4200, item_seq: 1, pocket: 0, classification: 'PASS' } },
    { id: 10, device_seq: 4, event_type: 'BATCH_START', payload: { t: 1500, target: 10 } },
  ],
  ...over,
})

const ok = (body: unknown) => Promise.resolve({ ok: true, json: async () => body, text: async () => String(body) } as Response)
let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn((url: string) => {
    const m = url.match(/\/api\/batches\/(\d+)\/events$/)
    if (m) return ok(events(BATCHES.find((b) => b.id === Number(m[1]))!))
    if (url.includes('/export?kind=')) return ok('csv,data')
    if (url.endsWith('/certificate')) return ok('<html>cert</html>')
    return Promise.reject(new TypeError('network disabled in tests'))
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.stubGlobal('fetch', () => Promise.reject(new TypeError('network disabled in tests'))) })

const lots = () => within(screen.getByRole('table', { name: 'Batch records' })).getAllByRole('row').slice(1).map((r) => within(within(r).getAllByRole('cell')[0]).getByRole('button').textContent)

describe('batch list', () => {
  test('newest first by default; sort options reorder without changing records', () => {
    render(<RecentBatches batches={BATCHES} products={products} />)
    expect(lots()).toEqual(['OLD-001', 'HW-BBB', 'SIM-CCC', 'SIM-AAA'])
    fireEvent.change(screen.getByLabelText('Sort batches'), { target: { value: 'oldest' } })
    expect(lots()).toEqual(['SIM-AAA', 'SIM-CCC', 'HW-BBB', 'OLD-001'])
    fireEvent.change(screen.getByLabelText('Sort batches'), { target: { value: 'lot' } })
    expect(lots()).toEqual(['HW-BBB', 'OLD-001', 'SIM-AAA', 'SIM-CCC'])
    fireEvent.change(screen.getByLabelText('Sort batches'), { target: { value: 'rejects' } })
    expect(lots()[0]).toBe('SIM-CCC')
    expect(lots()[3]).toBe('OLD-001') // NOT_RECORDED never ranks as a count
  })

  test('source / execution / quality / lot filters combine; Clear filters keeps the sort', () => {
    render(<RecentBatches batches={BATCHES} />)
    fireEvent.change(screen.getByLabelText('Source filter'), { target: { value: 'hardware' } })
    expect(lots()).toEqual(['HW-BBB'])
    expect(screen.getByText('Showing 1 of 4')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Quality filter'), { target: { value: 'ALL_PASS' } })
    expect(screen.getByText('No batch records match these filters.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(lots()).toHaveLength(4)
    fireEvent.change(screen.getByLabelText('Search lot'), { target: { value: 'sim-c' } })
    expect(lots()).toEqual(['SIM-CCC'])
    fireEvent.change(screen.getByLabelText('Search lot'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Execution filter'), { target: { value: 'COMPLETED' } })
    expect(lots()).toEqual(['SIM-CCC', 'SIM-AAA'])
  })

  test('legacy records keep NOT_RECORDED / NOT_EVALUATED, never 0', () => {
    render(<RecentBatches batches={BATCHES} products={products} />)
    const legacy = within(screen.getByRole('table', { name: 'Batch records' })).getAllByRole('row')[1]
    expect(within(legacy).getAllByText('NOT_RECORDED')).toHaveLength(3) // PASS, REJECT, execution
    expect(within(legacy).getByText('NOT_EVALUATED')).toBeInTheDocument()
  })

  test('F7: stored UTC times are shown in local time with the offset; profile version is the batch snapshot', () => {
    render(<RecentBatches batches={[BATCHES[0]]} products={products} />)
    const row = within(screen.getByRole('table', { name: 'Batch records' })).getAllByRole('row')[1]
    // test zone is pinned to UTC; a value without an offset is read as UTC, never as local
    expect(row).toHaveTextContent('2026-12-18 04:27:07 UTC')
    const t = row.querySelector('time')!
    expect(t).toHaveAttribute('datetime', '2026-12-18T04:27:07.408Z')
    expect(t).toHaveAttribute('title', '2026-12-18 04:27:07 UTC')
    expect(row).toHaveTextContent('M3 hex nut · v1')
  })

  test('narrow screens get record cards with the same lots and the legacy wording', () => {
    render(<RecentBatches batches={BATCHES} />)
    const cards = within(screen.getByRole('list', { name: 'Batch records (cards)' })).getAllByRole('listitem')
    expect(cards).toHaveLength(4)
    expect(cards[0]).toHaveTextContent('OLD-001')
    expect(cards[0]).toHaveTextContent('NOT_RECORDED')
  })

  test('empty state does not assume simulated batches', () => {
    render(<RecentBatches batches={[]} />)
    expect(screen.getByText(/No batches yet\. Batches appear here once created in Run Batch\./)).toBeInTheDocument()
  })

  test('filterBatches is pure: input order and objects untouched', () => {
    const copy = [...BATCHES]
    filterBatches(BATCHES, { ...NO_FILTERS, sort: 'lot' })
    expect(BATCHES).toEqual(copy)
  })
})

describe('batch detail', () => {
  const openLot = async (lot: string) => {
    const table = screen.getByRole('table', { name: 'Batch records' })
    await act(async () => { fireEvent.click(within(table).getByRole('button', { name: lot })) })
    return screen.getByRole('region', { name: 'Batch detail' })
  }

  test('record, per-item timeline in item order and the device event log', async () => {
    render(<RecentBatches batches={BATCHES} products={products} />)
    const d = await openLot('SIM-CCC')
    expect(within(d).getByRole('heading', { name: /SIM-CCC — batch record/ })).toBeInTheDocument()
    expect(within(d).getByText('Duration').nextSibling).toHaveTextContent('8.9 s')
    expect(within(d).getByText('Ended').nextSibling).toHaveTextContent('2026-12-18 04:27:16 UTC')
    expect(within(d).getByText(/Times are stored in UTC and shown in this computer's local time/)).toBeInTheDocument()
    const rows = within(within(d).getByRole('table', { name: 'Item timeline' })).getAllByRole('row').slice(1)
    expect(rows.map((r) => within(r).getAllByRole('cell')[0].textContent)).toEqual(['#1', '#2'])
    expect(rows[1]).toHaveTextContent('Feeler trippedFEELER_TRIP')
    expect(rows[1]).toHaveTextContent('exit detected(31 ms pulse)')
    expect(rows[0]).toHaveTextContent('no exit')
    expect(rows[0]).toHaveTextContent('not confirmed (no downstream sensor)')
    expect(d).toHaveTextContent('2 item cycles · 1 PASS · 1 REJECT · 0 UNKNOWN · 1 exit detected · 0 destination confirmed')
    const log = within(d).getByRole('button', { name: 'Device event log' })
    expect(log).toHaveAttribute('aria-expanded', 'false')
    expect(log).toHaveAccessibleDescription('2 events · seq 4–5')
    fireEvent.click(log)
    const evRows = within(within(d).getByRole('table', { name: 'Device events' })).getAllByRole('row').slice(1)
    expect(within(evRows[0]).getAllByRole('cell').map((c) => c.textContent).slice(0, 2)).toEqual(['4', '1.5 s']) // seq order; device uptime from t
    expect(evRows[1]).toHaveTextContent('ITEM_CLASSIFIED')
  })

  test('faults keep the safe-recovery guidance verbatim', async () => {
    fetchMock.mockImplementation((url: string) => url.endsWith('/events')
      ? ok(events(BATCHES[2], { fault_events: [{ id: 1, code: 'FEELER_UNSAFE', pocket: 2, device_seq: 9, raised_at: '2026-12-18T04:30:00' }] }))
      : Promise.reject(new TypeError('x')))
    render(<RecentBatches batches={BATCHES} />)
    const d = await openLot('HW-BBB')
    const alert = within(d).getByRole('alert')
    expect(alert).toHaveTextContent('Faults: FEELER_UNSAFE')
    expect(alert).toHaveTextContent('P3 · seq 9 · raised 2026-12-18 04:30:00 UTC')
    expect(alert).toHaveTextContent('Safe recovery: isolate power before reaching into the mechanism; reconcile any pending item, re-home/purge as required. No automatic resume after fault or disconnect.')
  })

  test('legacy record detail shows NOT_RECORDED counts', async () => {
    render(<RecentBatches batches={BATCHES} />)
    const d = await openLot('OLD-001')
    expect(within(d).getByText('PASS (route commanded)').nextSibling).toHaveTextContent('NOT_RECORDED')
    expect(within(d).getByText('Unknown').nextSibling).toHaveTextContent('NOT_RECORDED')
  })

  test('CSV exports and certificate call the existing endpoints', async () => {
    const createObjectURL = vi.fn(() => 'blob:x'); const revokeObjectURL = vi.fn()
    Object.assign(URL, { createObjectURL, revokeObjectURL })
    const write = vi.fn()
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const openSpy = vi.spyOn(window, 'open').mockReturnValue({ document: { write, close: vi.fn() } } as unknown as Window)
    render(<RecentBatches batches={BATCHES} />)
    const d = await openLot('SIM-AAA')
    for (const kind of ['batch', 'items', 'faults']) {
      await act(async () => { fireEvent.click(within(d).getByRole('button', { name: `CSV ${kind}` })) })
      expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`/api/batches/1/export\\?kind=${kind}$`)))
    }
    expect(createObjectURL).toHaveBeenCalledTimes(3)
    await act(async () => { fireEvent.click(within(d).getByRole('button', { name: 'Printable certificate' })) })
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/api\/batches\/1\/certificate$/))
    expect(write).toHaveBeenCalledWith('<html>cert</html>')
    expect(anchorClick).toHaveBeenCalledTimes(3)
    openSpy.mockRestore(); anchorClick.mockRestore()
  })

  test('a slower response for a previously clicked lot never replaces the latest', async () => {
    let releaseFirst!: () => void
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/batches/1/events')) return new Promise((r) => { releaseFirst = () => r(ok(events(BATCHES[0])) as never) })
      if (url.endsWith('/batches/2/events')) return ok(events(BATCHES[1]))
      return Promise.reject(new TypeError('x'))
    })
    render(<RecentBatches batches={BATCHES} />)
    const table = screen.getByRole('table', { name: 'Batch records' })
    fireEvent.click(within(table).getByRole('button', { name: 'SIM-AAA' }))
    await act(async () => { fireEvent.click(within(table).getByRole('button', { name: 'SIM-CCC' })) })
    await act(async () => { releaseFirst() })
    expect(screen.getByRole('region', { name: 'Batch detail' })).toHaveTextContent('SIM-CCC — batch record')
  })

  test('Close hides the detail', async () => {
    render(<RecentBatches batches={BATCHES} />)
    const d = await openLot('SIM-AAA')
    fireEvent.click(within(d).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('region', { name: 'Batch detail' })).not.toBeInTheDocument()
  })
})

test('F3: scenario shows what the simulator ran; hardware batches have no simulator scenario', () => {
  expect(scenarioText({ source: 'simulator', scenario: 'sort_mixed' })).toBe('sort_mixed')
  expect(scenarioText({ source: 'hardware', scenario: 'normal' })).toBe('n/a (hardware)')
})

test('F7: a missing time stays "Not reported", never an empty or invented value', async () => {
  const open = mk({ id: 9, lot_number: 'SIM-OPEN', ended_at: null, gate_closed_confirmed_at: null })
  fetchMock.mockImplementation(() => ok(events(open)))
  render(<RecentBatches batches={[open]} products={products} />)
  await act(async () => { fireEvent.click(within(screen.getByRole('table', { name: 'Batch records' })).getByRole('button', { name: 'SIM-OPEN' })) })
  const d = screen.getByRole('region', { name: 'Batch detail' })
  expect(within(d).getByText('Ended').nextSibling).toHaveTextContent('Not reported')
  expect(within(d).getByText('Gate closed confirmed (operator)').nextSibling).toHaveTextContent('Not reported')
})
