import { fireEvent, render, screen } from '@testing-library/react'
import { App } from './App'
import { RunBatch } from '../features/batches/RunBatch'
import type { Batch } from '../types/api'

const noopActions = {
  create: async () => { throw new Error('x') },
  gateOpen: async () => { throw new Error('x') },
  begin: async () => { throw new Error('x') },
  gateClosed: async () => { throw new Error('x') },
  stop: async () => { throw new Error('x') },
}

test('renders simulator banner and connection status', () => {
  render(<App />)
  expect(screen.getByText(/SIMULATOR MODE/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Connect simulator/ })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Overview' })).toBeInTheDocument()
})

test('hardware source requires explicit port selection', () => {
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: 'Hardware' }))
  expect(screen.getByText(/HARDWARE MODE — NOT CONNECTED/)).toBeInTheDocument()
  expect(screen.getByLabelText('Serial port')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Connect hardware/ })).toBeDisabled()
  expect(screen.queryByText(/Simulator tools/)).not.toBeInTheDocument()
})

test('start remains disabled until prerequisites satisfied', () => {
  render(
    <RunBatch snapshot={null} products={[]} batch={null} setBatch={() => {}}
      actions={noopActions} onHome={async () => {}} pending={null} runAction={async () => {}} />,
  )
  expect(screen.getByRole('button', { name: /Start batch/ })).toBeDisabled()
})

test('gate-close prompt and independent counters render', () => {
  const batch: Batch = {
    id: 1, lot_number: 'SIM-1', product_id: 1, profile_version: 1, target: 3,
    inspected_count: 3, exit_count: 2, in_flight: 1, result: 'GATE_CLOSE_REQUIRED',
    reject_reason: null, source: 'simulator', scenario: 'normal', started_at: null,
    ended_at: null, duration_ms: null, gate_open_confirmed_at: 'x', gate_closed_confirmed_at: null,
    final_drain_completed: false,
  }
  render(
    <RunBatch snapshot={null} products={[]} batch={batch} setBatch={() => {}}
      actions={noopActions} onHome={async () => {}} pending={null} runAction={async () => {}} />,
  )
  expect(screen.getByText(/Physically close the hopper slide gate/)).toBeInTheDocument()
  expect(screen.getByText('Inspected')).toBeInTheDocument()
  expect(screen.getByText('Exited')).toBeInTheDocument()
  expect(screen.queryByText(/PASS — validated/)).not.toBeInTheDocument()
})
