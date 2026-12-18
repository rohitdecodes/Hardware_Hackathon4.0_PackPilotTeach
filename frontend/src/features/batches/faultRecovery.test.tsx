/** F2: Run Batch fault recovery — explicit simulator reset, re-home, no resume. */
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { Batch, Snapshot } from '../../types/api'
import { RunBatch } from './RunBatch'

const batch = (over: Partial<Batch> = {}): Batch => ({
  id: 7, lot_number: 'SIM-F2', product_id: 1, profile_version: 1, target: 5,
  inspected_count: 2, exit_count: 1, in_flight: 1, result: 'FAULT', reject_reason: 'FEELER_UNSAFE',
  execution_status: 'FAULTED', quality_status: 'NOT_EVALUATED',
  source: 'simulator', scenario: 'sort_hard_fault', started_at: 'x', ended_at: null, duration_ms: null,
  gate_open_confirmed_at: 'x', gate_closed_confirmed_at: null, final_drain_completed: false, ...over,
})
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  type: 'snapshot', source: 'simulator', connected: true, state: 'FAULT', scenario: 'sort_hard_fault',
  pocket: 2, homed: true, inspected: 2, exits: 1, in_flight: 1, batch: null, protocol_warnings: [], ...over,
})
const failing = async () => { throw new Error('must not be called') }
const actions = { create: vi.fn(failing), gateOpen: vi.fn(failing), begin: vi.fn(failing), gateClosed: vi.fn(failing), stop: vi.fn(failing) }

function setup(b: Batch, s: Snapshot | null, onReset: (() => Promise<unknown>) | undefined = vi.fn(async () => ({}))) {
  const runAction = vi.fn(async (_name: string, fn: () => Promise<unknown>) => { await fn() })
  render(<RunBatch snapshot={s ? { ...s, batch: s.batch ?? (['FAULT', 'PAUSED'].includes(b.result) ? b : null) } : null}
    products={[]} batch={b} setBatch={() => {}} actions={actions} onHome={async () => {}}
    pending={null} runAction={runAction} onReset={onReset} />)
  return { runAction, onReset }
}

test('simulator FAULT: Reset requires the operator confirmation, which is not presented as isolation proof', () => {
  const { runAction, onReset } = setup(batch(), snap())
  const alert = screen.getByRole('alert')
  expect(alert).toHaveTextContent("isolate power using the hardware team's approved procedure")
  const reset = within(alert).getByRole('button', { name: 'Reset fault' })
  expect(reset).toBeDisabled()
  const confirm = within(alert).getByRole('checkbox', { name: /machine is stopped and the cause is cleared/ })
  expect(confirm.closest('label')).toHaveTextContent('not proof of electrical isolation')
  fireEvent.click(confirm)
  expect(reset).toBeEnabled()
  fireEvent.click(reset)
  expect(runAction).toHaveBeenCalledWith('reset', expect.any(Function))
  expect(onReset).toHaveBeenCalledOnce()
  // Reset never starts, resumes or re-creates anything.
  for (const fn of Object.values(actions)) expect(fn).not.toHaveBeenCalled()
})

test('simulator PAUSED: Reset needs no physical-clear confirmation', () => {
  setup(batch({ result: 'PAUSED', reject_reason: 'NO_EXIT_TIMEOUT', execution_status: 'UNRESOLVED' }), snap({ state: 'PAUSED' }))
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Reset fault' })).toBeEnabled()
})

test('hardware FAULT: no reset control is offered; the limitation is stated', () => {
  setup(batch({ source: 'hardware', lot_number: 'HW-F2' }), snap({ source: 'hardware' }))
  const alert = screen.getByRole('alert')
  expect(within(alert).queryByRole('button', { name: 'Reset fault' })).not.toBeInTheDocument()
  expect(alert).toHaveTextContent('Fault reset is not available on hardware yet: the firmware does not implement RESET_FAULT.')
  expect(alert.textContent).not.toMatch(/Simulator/)
})

test('Reset is unavailable while disconnected', () => {
  setup(batch(), snap({ connected: false, state: 'DISCONNECTED' }))
  expect(screen.getByRole('button', { name: 'Reset fault' })).toBeDisabled()
})

test('Home is disabled during an unresolved fault', () => {
  setup(batch(), snap())
  expect(screen.getByRole('button', { name: 'Home' })).toBeDisabled()
  expect(screen.getByText('Reset the fault before homing.')).toBeInTheDocument()
})

test('a FAULT batch offers no New batch setup; an ABORTED one does, with a re-home prompt', () => {
  const { unmount } = render(<RunBatch snapshot={snap()} products={[]} batch={batch()} setBatch={() => {}} actions={actions}
    onHome={async () => {}} pending={null} runAction={async () => {}} />)
  expect(screen.queryByRole('button', { name: 'New batch setup' })).not.toBeInTheDocument()
  unmount()
  setup(batch({ result: 'ABORTED' }), snap({ state: 'READY', homed: false }))
  expect(screen.getByRole('button', { name: 'New batch setup' })).toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('ABORTED: FEELER_UNSAFE — no automatic restart. Re-home before a new batch.')
  expect(screen.getByRole('button', { name: 'Home' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Start batch' })).toBeDisabled()
})
