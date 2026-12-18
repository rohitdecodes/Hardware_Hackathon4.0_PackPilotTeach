/** U6: analytics presentation of /api/analytics (stored records only); no client-side recalculation. */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { AnalyticsPanel, type Analytics } from './AnalyticsPanel'

const DATA: Analytics = {
  batches: 3, completed: 2, inspected: 13, exits: 13, pass_count: 7, reject_count: 3,
  reject_rate: 0.23076923, yield: 0.53846, throughput_per_min: 84.36, fault_count: 1,
  faults_by_code: { FEELER_UNSAFE: 1 }, reject_reasons: { FEELER_TRIP: 3 },
  per_pocket: { P1: { PASS: 2, REJECT: 1 }, P2: { PASS: 3 }, P3: { REJECT: 1, UNKNOWN: 1 } },
  batches_by_source: { simulator: 3 },
}
const respond = (body: unknown, ok = true) => vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok, statusText: 'x', json: async () => body } as Response)))
afterEach(() => { vi.stubGlobal('fetch', () => Promise.reject(new TypeError('network disabled in tests'))) })

test('shows the backend values verbatim with route-commanded wording', async () => {
  respond(DATA)
  render(<AnalyticsPanel refreshKey="a" />)
  const panel = await screen.findByRole('region', { name: 'Analytics summary' })
  await within(panel).findByText('Batch records')
  const metric = (label: string) => within(panel).getByText(label).parentElement!
  expect(metric('Inspected')).toHaveTextContent('13')
  expect(metric('PASS (route commanded)')).toHaveTextContent('7')
  expect(metric('Yield')).toHaveTextContent('53.8%')
  expect(metric('Reject rate')).toHaveTextContent('23.1%')
  expect(metric('Batch records')).toHaveTextContent('2 completed')
  expect(metric('Exits (exit detected)')).toHaveTextContent('84.4/min of run time')
  expect(panel).toHaveTextContent('not destination-confirmed sorting')
  expect(panel).toHaveTextContent('Computed by the backend from stored batch records only. All sources combined.')
})

test('simulator-only records are called out as not hardware evidence', async () => {
  respond(DATA)
  render(<AnalyticsPanel refreshKey="a" />)
  expect(await screen.findByText(/All 3 records are from the simulator\. Simulator results validate the software only; they are not hardware or sorting evidence\./)).toBeInTheDocument()
})

test('mixed sources are counted; hardware-only shows no simulator note', async () => {
  respond({ ...DATA, batches_by_source: { simulator: 2, hardware: 1 } })
  const { unmount } = render(<AnalyticsPanel refreshKey="a" />)
  expect(await screen.findByText(/Includes 2 simulator and 1 hardware batch records\./)).toBeInTheDocument()
  unmount()
  respond({ ...DATA, batches_by_source: { hardware: 3 } })
  render(<AnalyticsPanel refreshKey="b" />)
  await screen.findByText('Batch records')
  expect(screen.queryByText(/simulator/i)).not.toBeInTheDocument()
})

test('per-pocket chart has a legend, a text alternative and a table view with the same counts', async () => {
  respond(DATA)
  render(<AnalyticsPanel refreshKey="a" />)
  const chart = await screen.findByRole('img', { name: /Item classifications per pocket/ })
  expect(chart).toHaveAccessibleName(expect.stringContaining('P1 2 PASS, 1 REJECT, 0 UNKNOWN'))
  expect(screen.getByLabelText('Legend')).toHaveTextContent('✓ PASS✕ REJECT? UNKNOWN')
  fireEvent.click(screen.getByRole('button', { name: 'Table view' }))
  const rows = within(screen.getByRole('table', { name: 'Item classifications by pocket (table)' })).getAllByRole('row')
  expect(rows).toHaveLength(9)
  expect(rows[3]).toHaveTextContent('P3011' + '2')
  expect(rows[8]).toHaveTextContent('P80000')
})

test('reject reasons and faults use friendly labels with codes', async () => {
  respond(DATA)
  render(<AnalyticsPanel refreshKey="a" />)
  expect(await screen.findByRole('region', { name: 'REJECT reasons' })).toHaveTextContent('Feeler trippedFEELER_TRIP3')
  expect(screen.getByRole('region', { name: 'Faults by code' })).toHaveTextContent('FEELER_UNSAFE1')
})

test('no records, loading and unavailable states', async () => {
  respond({ ...DATA, batches: 0, batches_by_source: {} })
  const { unmount } = render(<AnalyticsPanel refreshKey="a" />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading analytics…')
  expect(await screen.findByText('No stored batch records yet. Analytics appear after batches are run.')).toBeInTheDocument()
  unmount()
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('down')))
  render(<AnalyticsPanel refreshKey="a" />)
  expect(await screen.findByText(/Analytics unavailable/)).toBeInTheDocument()
})

test('re-reads analytics when the batch list changes', async () => {
  respond(DATA)
  const { rerender } = render(<AnalyticsPanel refreshKey="a" />)
  await screen.findByText('Batch records')
  rerender(<AnalyticsPanel refreshKey="b" />)
  await screen.findByText('Batch records')
  expect(fetch).toHaveBeenCalledTimes(2)
})

describe('U8: legacy and unclassified records', () => {
  const LEGACY: Analytics = {
    ...DATA, batches: 4, inspected: 17, classified: 10, yield: 0.7, reject_rate: 0.3,
    records_missing_counts: 1, records_without_classification: 2,
    per_pocket: { P1: { PASS: 2 }, P3: { NOT_CLASSIFIED: 1, UNKNOWN: 1 } },
  }

  test('yield and reject rate state the classified-items denominator from the backend', async () => {
    respond(LEGACY)
    render(<AnalyticsPanel refreshKey="a" />)
    const panel = await screen.findByRole('region', { name: 'Analytics summary' })
    await within(panel).findByText('Batch records')
    const metric = (label: string) => within(panel).getByText(label).parentElement!
    expect(metric('Yield')).toHaveTextContent('70.0%')
    expect(metric('Yield')).toHaveTextContent('PASS ÷ 10 classified items')
    expect(metric('Reject rate')).toHaveTextContent('REJECT ÷ 10 classified items')
    const note = screen.getByTestId('analytics-legacy-note')
    expect(note).toHaveTextContent('2 batch records have inspected items but no stored PASS / REJECT classification')
    expect(note).toHaveTextContent('1 older record does not store inspected / exit counts; they are left out of the totals (not recorded, not zero).')
  })

  test('an unevaluated rate is "Not evaluated", never 0 %', async () => {
    respond({ ...LEGACY, classified: 0, yield: null, reject_rate: null, throughput_per_min: null })
    render(<AnalyticsPanel refreshKey="a" />)
    const panel = await screen.findByRole('region', { name: 'Analytics summary' })
    await within(panel).findByText('Batch records')
    const metric = (label: string) => within(panel).getByText(label).parentElement!
    expect(metric('Yield')).toHaveTextContent('Not evaluated')
    expect(metric('Yield')).not.toHaveTextContent('%')
    expect(metric('Reject rate')).toHaveTextContent('Not evaluated')
    expect(metric('Exits (exit detected)')).not.toHaveTextContent('/min')
  })

  test('cycles without a stored classification are "Not classified", not UNKNOWN', async () => {
    respond(LEGACY)
    render(<AnalyticsPanel refreshKey="a" />)
    const chart = await screen.findByRole('img', { name: /Item classifications per pocket/ })
    expect(chart).toHaveAccessibleName(expect.stringContaining('P3 0 PASS, 0 REJECT, 1 UNKNOWN, 1 Not classified'))
    expect(screen.getByLabelText('Legend')).toHaveTextContent('– Not classified')
  })

  test('no note and no "Not classified" series when every record is complete', async () => {
    respond({ ...DATA, classified: 10, records_missing_counts: 0, records_without_classification: 0 })
    render(<AnalyticsPanel refreshKey="a" />)
    await screen.findByText('Batch records')
    expect(screen.queryByTestId('analytics-legacy-note')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Legend')).not.toHaveTextContent('Not classified')
  })
})
