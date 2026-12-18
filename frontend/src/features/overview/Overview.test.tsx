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

test('last batch keeps legacy fallbacks; older backend without outcomes shows no counts; Open Run Batch calls back', () => {
  const onGoRun = vi.fn()
  const last = { ...baseBatch, result: 'PASS', execution_status: undefined, quality_status: undefined, ended_at: '2026-12-18T04:27:16.325553' }
  render(<Overview snapshot={null} backendOk products={[]} summary={{ total: 3, pass: 2, reject: 1, last_batch: last }} onGoRun={onGoRun} />)
  // F6: legacy result-field counts are never shown as completion counts.
  expect(screen.queryByText('3 / 2 / 1')).not.toBeInTheDocument()
  expect(screen.getByText('Outcome counts not reported by the backend.')).toBeInTheDocument()
  expect(screen.getByText('NOT RECORDED')).toBeInTheDocument()
  expect(screen.getByText('2026-12-18 04:27:16 UTC')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /Open Run Batch/ }))
  expect(onGoRun).toHaveBeenCalledOnce()
})

describe('U2-R3 layout', () => {
  test('machine state leads the system strip, with reported pocket and homing', () => {
    render(<Overview snapshot={snap({ pocket: 4, homed: true })} backendOk products={[]} summary={null} onGoRun={() => {}} />)
    const strip = screen.getByRole('region', { name: 'Summary' }).firstElementChild!
    expect(strip.children[0]).toHaveTextContent(/^Machine state/)
    expect(strip.children[0]).toHaveTextContent('RUNNING')
    expect(strip.children[0]).toHaveTextContent('Current pocket P5 · Homed')
    expect(strip.children[1]).toHaveTextContent('Connected · Simulator')
  })

  test('no pocket or homing claim while disconnected', () => {
    render(<Overview snapshot={snap({ connected: false, state: 'DISCONNECTED', pocket: 3 })} backendOk products={[]} summary={null} onGoRun={() => {}} />)
    expect(screen.queryByText(/Current pocket/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Homed/)).not.toBeInTheDocument()
  })

  test('required operator action is shown before the status strip', () => {
    render(<Overview snapshot={snap({ state: 'GATE_CLOSE_REQUIRED', batch: { ...baseBatch, result: 'GATE_CLOSE_REQUIRED' } })}
      backendOk products={[]} summary={null} onGoRun={() => {}} />)
    const alert = screen.getByRole('alert')
    const summary = screen.getByRole('region', { name: 'Summary' })
    expect(alert.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(alert).toHaveTextContent('physically close the hopper slide gate')
  })

  test('progress bars carry the received counts, exited includes in-flight', () => {
    render(<Overview snapshot={snap({ batch: baseBatch })} backendOk products={[]} summary={null} onGoRun={() => {}} />)
    expect(screen.getByRole('progressbar', { name: 'Inspected' })).toHaveAttribute('aria-valuetext', '6 of 10')
    expect(screen.getByRole('progressbar', { name: 'Exited' })).toHaveAttribute('aria-valuetext', '5 of 10, 1 in flight')
  })

  test('active batch does not repeat the source; the last batch record keeps its own', () => {
    render(<Overview snapshot={snap({ batch: baseBatch })} backendOk products={[]} summary={null} onGoRun={() => {}} />)
    expect(screen.queryByText('SIMULATOR')).not.toBeInTheDocument()
  })

  test('last batch uses a sentence-case heading', () => {
    render(<Overview snapshot={null} backendOk products={[]} onGoRun={() => {}}
      summary={{ total: 1, pass: 1, reject: 0, last_batch: { ...baseBatch, result: 'PASS', execution_status: 'COMPLETED', quality_status: 'REJECTS_PRESENT' } }} />)
    expect(screen.getByRole('heading', { name: 'Last batch' })).toBeInTheDocument()
    expect(screen.getByText('COMPLETED')).toBeInTheDocument()
  })
})

describe('F6 batch-record counts', () => {
  const outcomes = {
    completed: 3, completed_all_pass: 1, completed_with_rejects: 2, completed_not_evaluated: 0,
    not_started: 1, in_progress: 1, faulted: 2, aborted: 1, unresolved: 4,
  }
  // Legacy fields deliberately disagree: they must not be displayed as outcomes.
  const summary = { total: 12, pass: 7, reject: 5, outcomes, last_batch: null }

  test('completed comes only from outcomes and is split into ALL PASS and REJECTS PRESENT', () => {
    render(<Overview snapshot={null} backendOk products={[]} summary={summary} onGoRun={() => {}} />)
    expect(screen.queryByText('Completed / Pass / Reject')).not.toBeInTheDocument()
    expect(screen.queryByText(/12 \/ 7 \/ 5/)).not.toBeInTheDocument()
    const completed = screen.getByText('Completed batches').parentElement!
    expect(completed).toHaveTextContent('3')
    expect(completed).toHaveTextContent('of 12 batch records')
    expect(screen.getByText('ALL PASS').parentElement).toHaveTextContent('1')
    expect(screen.getByText('REJECTS PRESENT').parentElement).toHaveTextContent('2')
    expect(screen.queryByText('NOT EVALUATED')).not.toBeInTheDocument()
  })

  test('running, not started, faulted, aborted and unresolved batches are listed apart from completed', () => {
    render(<Overview snapshot={null} backendOk products={[]} summary={summary} onGoRun={() => {}} />)
    expect(screen.getByLabelText('Not completed').tagName).toBe('DL')
    const row = (label: string) => screen.getByText(label, { selector: 'dt' }).parentElement!
    expect(row('In progress')).toHaveTextContent('1')
    expect(row('Not started')).toHaveTextContent('1')
    expect(row('FAULTED')).toHaveTextContent('2')
    expect(row('ABORTED')).toHaveTextContent('1')
    expect(row('UNRESOLVED')).toHaveTextContent('4')
  })

  test('completed-but-not-evaluated batches get their own cell only when present', () => {
    render(<Overview snapshot={null} backendOk products={[]} onGoRun={() => {}}
      summary={{ ...summary, outcomes: { ...outcomes, completed: 4, completed_not_evaluated: 1 } }} />)
    expect(screen.getByText('NOT EVALUATED').parentElement).toHaveTextContent('1')
  })
})
