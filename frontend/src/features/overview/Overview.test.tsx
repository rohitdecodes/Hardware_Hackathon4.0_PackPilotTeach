import { fireEvent, render, screen } from '@testing-library/react'
import { Overview } from './Overview'
import type { Batch, Snapshot } from '../../types/api'

const baseBatch: Batch = {
  id: 7, lot_number: 'SIM-ABC123', product_id: 1, profile_version: 1, target: 10,
  inspected_count: 6, exit_count: 5, in_flight: 1, pass_count: 4, reject_count: 1, unknown_count: 0,
  result: 'RUNNING', reject_reason: null, source: 'simulator', scenario: 'normal',
  started_at: '2026-12-18T04:27:07.408164', ended_at: null, duration_ms: null,
  gate_open_confirmed_at: 'x', gate_closed_confirmed_at: null, final_drain_completed: false,
}

const snap = (over: Partial<Snapshot>): Snapshot => ({
  type: 'snapshot', source: 'simulator', connected: true, state: 'RUNNING', scenario: 'normal',
  pocket: 0, homed: true, inspected: 0, exits: 0, in_flight: 0, batch: null, protocol_warnings: [], ...over,
})

test('empty state when nothing is connected or recorded', () => {
  render(<Overview snapshot={null} backendOk={false} products={[]} summary={null} onGoRun={() => {}} />)
  expect(screen.getByRole('heading', { name: 'Overview' })).toBeInTheDocument()
  expect(screen.getByText('Unavailable')).toBeInTheDocument()
  expect(screen.getByText('Activity unavailable')).toBeInTheDocument()
  expect(screen.queryByText('No active batch')).not.toBeInTheDocument()
  expect(screen.getByText('No batches yet')).toBeInTheDocument()
})

test('reachable backend with no active batch shows the empty state', () => {
  render(<Overview snapshot={null} backendOk products={[]} summary={null} onGoRun={() => {}} />)
  expect(screen.getByText('No active batch')).toBeInTheDocument()
})

test('active batch renders only received counts, with separate execution and quality', () => {
  render(<Overview snapshot={snap({ batch: baseBatch })} backendOk products={[]} summary={null} onGoRun={() => {}} />)
  expect(screen.getByText('SIM-ABC123')).toBeInTheDocument()
  expect(screen.getByText('Inspected')).toBeInTheDocument()
  expect(screen.getByText('Exited')).toBeInTheDocument()
  expect(screen.getByText('PASS (route commanded)')).toBeInTheDocument()
  expect(screen.getByText('UNRESOLVED')).toBeInTheDocument()
  expect(screen.getByText('NOT EVALUATED')).toBeInTheDocument()
})

test('fault keeps the no-auto-resume alert and gate-close prompt', () => {
  render(<Overview snapshot={snap({ state: 'GATE_CLOSE_REQUIRED', batch: { ...baseBatch, result: 'FAULT', reject_reason: 'FEELER_UNSAFE' } })}
    backendOk products={[]} summary={null} onGoRun={() => {}} />)
  const alerts = screen.getAllByRole('alert')
  expect(alerts[0]).toHaveTextContent('Operator action required: FEELER_UNSAFE — do not auto-resume.')
  expect(alerts[1]).toHaveTextContent('Gate close required')
})

test('persisted totals and last batch keep legacy fallbacks; Open Run Batch calls back', () => {
  const onGoRun = vi.fn()
  const last = { ...baseBatch, result: 'PASS', execution_status: undefined, quality_status: undefined, ended_at: '2026-12-18T04:27:16.325553' }
  render(<Overview snapshot={null} backendOk products={[]} summary={{ total: 3, pass: 2, reject: 1, last_batch: last }} onGoRun={onGoRun} />)
  expect(screen.getByText('3 / 2 / 1')).toBeInTheDocument()
  expect(screen.getByText('NOT RECORDED')).toBeInTheDocument()
  expect(screen.getByText('2026-12-18 04:27:16')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /Open Run Batch/ }))
  expect(onGoRun).toHaveBeenCalledOnce()
})
