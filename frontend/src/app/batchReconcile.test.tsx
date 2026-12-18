/**
 * F1 regression: when a batch leaves the backend's active set (completion,
 * connection loss), Run Batch must show the batch's persisted final record
 * instead of staying on its last active state, and allow the next batch to be
 * set up. Drives <App/> against a fake backend and a controllable WebSocket.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Batch, Snapshot } from '../types/api'
import { App } from './App'

const mkBatch = (over: Partial<Batch> = {}): Batch => ({
  id: 1, lot_number: 'SIM-0001', product_id: 1, profile_version: 1, target: 10,
  inspected_count: 10, exit_count: 9, in_flight: 1, pass_count: 7, reject_count: 3, unknown_count: 0,
  execution_status: 'UNRESOLVED', quality_status: 'NOT_EVALUATED',
  result: 'DRAINING', reject_reason: null, source: 'simulator', scenario: 'sort_mixed',
  started_at: '2026-12-18T05:00:00', ended_at: null, duration_ms: null,
  gate_open_confirmed_at: 'x', gate_closed_confirmed_at: 'x', final_drain_completed: false, ...over,
})

const COMPLETED = { result: 'PASS', execution_status: 'COMPLETED', quality_status: 'REJECTS_PRESENT', exit_count: 10, in_flight: 0, final_drain_completed: true }

/** Minimal in-memory backend: `active` is what the snapshot reports, `stored` is the database. */
function fakeBackend(active: Batch | null) {
  const be = { active, stored: new Map<number, Batch>(), gets: new Map<number, number>(), onGateClosed: (b: Batch) => b }
  if (active) be.stored.set(active.id, active)
  const snapshot = (): Snapshot => ({
    type: 'snapshot', source: 'simulator', connected: true, state: be.active ? 'RUNNING' : 'IDLE', scenario: 'sort_mixed',
    pocket: 0, homed: true, inspected: 0, exits: 0, in_flight: 0, batch: be.active, protocol_warnings: [],
  })
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }))
  const fetchImpl = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const path = url.pathname
    const method = init?.method ?? 'GET'
    if (path === '/api/device') return json(snapshot())
    if (path === '/api/products') return json([])
    if (path === '/api/batches/summary') return json({ total: be.stored.size, pass: 0, reject: 0, last_batch: null })
    if (path === '/api/batches') return json({ items: [...be.stored.values()], total: be.stored.size })
    if (path === '/api/batches/start' && method === 'POST') {
      const b = mkBatch({ id: be.stored.size + 1, lot_number: `SIM-000${be.stored.size + 1}`, result: 'CREATED', target: 5,
        inspected_count: 0, exit_count: 0, in_flight: 0, pass_count: 0, reject_count: 0, gate_open_confirmed_at: null, gate_closed_confirmed_at: null })
      be.stored.set(b.id, b); be.active = b
      return json(b)
    }
    const gate = path.match(/^\/api\/batches\/(\d+)\/gate-closed-confirm$/)
    if (gate && method === 'POST') return json(be.onGateClosed(be.stored.get(Number(gate[1]))!))
    const one = path.match(/^\/api\/batches\/(\d+)$/)
    if (one) {
      const id = Number(one[1])
      be.gets.set(id, (be.gets.get(id) ?? 0) + 1)
      return json(be.stored.get(id))
    }
    return Promise.reject(new TypeError(`unexpected ${method} ${path}`))
  }
  return { be, snapshot, fetchImpl }
}

let sockets: { onmessage: ((ev: MessageEvent) => void) | null }[] = []
class FakeWebSocket {
  onmessage: ((ev: MessageEvent) => void) | null = null
  onclose: ((ev: CloseEvent) => void) | null = null
  constructor() { sockets.push(this) }
  close() {}
  send() {}
}
const push = async (snap: Snapshot) => {
  await act(async () => { sockets.at(-1)!.onmessage!({ data: JSON.stringify(snap) } as MessageEvent) })
}

beforeEach(() => { sockets = []; vi.stubGlobal('WebSocket', FakeWebSocket) })
afterEach(() => { vi.unstubAllGlobals(); vi.stubGlobal('fetch', () => Promise.reject(new TypeError('network disabled in tests'))) })

async function openRunBatch(fetchImpl: typeof fetch, held: Batch) {
  vi.stubGlobal('fetch', fetchImpl)
  render(<App />)
  fireEvent.click(screen.getAllByRole('button', { name: /Run Batch/ })[0])
  await screen.findByRole('heading', { name: held.lot_number })
}

test('completion via WebSocket: DRAINING is replaced by the persisted PASS record', async () => {
  const { be, snapshot, fetchImpl } = fakeBackend(mkBatch())
  await openRunBatch(fetchImpl as typeof fetch, be.active!)
  expect(screen.getByText(/DRAINING — waiting for final pending item exit/)).toBeInTheDocument()

  // Backend completes the batch: it leaves the active set and is stored as PASS / COMPLETED.
  be.stored.set(1, mkBatch(COMPLETED)); be.active = null
  await push(snapshot())

  expect(await screen.findByText(/COMPLETED — 7 PASS \/ 3 REJECT — 10\/10 items exited/)).toBeInTheDocument()
  expect(screen.queryByText(/DRAINING — waiting/)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'New batch setup' })).toBeInTheDocument()

  // The completed result stays on screen across later snapshots, and is not re-fetched once final.
  await push(snapshot()); await push(snapshot())
  expect(screen.getByText(/COMPLETED — 7 PASS \/ 3 REJECT/)).toBeInTheDocument()
  expect(be.gets.get(1)).toBe(1)
})

test('completion via refresh after an operator action (no WebSocket message)', async () => {
  const { be, fetchImpl } = fakeBackend(mkBatch({ result: 'GATE_CLOSE_REQUIRED' }))
  // The device finishes draining before the post-action refresh runs.
  be.onGateClosed = (b) => {
    const draining = { ...b, result: 'DRAINING' }
    be.stored.set(1, mkBatch(COMPLETED)); be.active = null
    return draining
  }
  await openRunBatch(fetchImpl as typeof fetch, be.active!)
  fireEvent.click(screen.getByRole('button', { name: 'Gate is closed — confirm' }))
  expect(await screen.findByText(/COMPLETED — 7 PASS \/ 3 REJECT/)).toBeInTheDocument()
  expect(screen.queryByText(/DRAINING — waiting/)).not.toBeInTheDocument()
})

test('after completion the next batch can be set up and created', async () => {
  const { be, snapshot, fetchImpl } = fakeBackend(mkBatch())
  await openRunBatch(fetchImpl as typeof fetch, be.active!)
  be.stored.set(1, mkBatch(COMPLETED)); be.active = null
  await push(snapshot())
  await screen.findByText(/COMPLETED — 7 PASS/)

  // Create stays disabled while the finished batch is shown; the operator clears it explicitly.
  expect(screen.getByRole('button', { name: 'Create batch' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'New batch setup' }))
  const create = screen.getByRole('button', { name: 'Create batch' })
  expect(create).toBeEnabled()
  fireEvent.click(create)
  expect(await screen.findByRole('heading', { name: 'SIM-0002' })).toBeInTheDocument()
  expect(screen.queryByText(/COMPLETED — 7 PASS/)).not.toBeInTheDocument()
  // The new CREATED batch is not overwritten by the old record.
  await push(snapshot())
  expect(screen.getByRole('heading', { name: 'SIM-0002' })).toBeInTheDocument()
  // Nothing was started automatically.
  expect(be.active!.result).toBe('CREATED')
})

test('connection lost mid-run shows the stored CONNECTION_LOST record, never a silent resume', async () => {
  const { be, snapshot, fetchImpl } = fakeBackend(mkBatch({ result: 'RUNNING' }))
  await openRunBatch(fetchImpl as typeof fetch, be.active!)
  be.stored.set(1, mkBatch({ result: 'CONNECTION_LOST', reject_reason: 'UNRESOLVED_CONNECTION_LOST' })); be.active = null
  await push({ ...snapshot(), connected: false })
  expect(await screen.findByText(/CONNECTION LOST — batch unresolved/)).toBeInTheDocument()
})

test('a batch the backend still reports as active is left to the snapshot (FAULT is not F1)', async () => {
  const { be, snapshot, fetchImpl } = fakeBackend(mkBatch({ result: 'RUNNING' }))
  await openRunBatch(fetchImpl as typeof fetch, be.active!)
  be.active = mkBatch({ result: 'FAULT', reject_reason: 'FEELER_UNSAFE' }); be.stored.set(1, be.active)
  await push(snapshot())
  await waitFor(() => expect(screen.getByText(/FAULT: FEELER_UNSAFE — no automatic restart/)).toBeInTheDocument())
  expect(be.gets.get(1) ?? 0).toBe(0)
})

test('F2: after a simulator reset the FAULT batch is shown as its persisted ABORTED record', async () => {
  const { be, snapshot, fetchImpl } = fakeBackend(mkBatch({ result: 'FAULT', reject_reason: 'FEELER_UNSAFE', execution_status: 'FAULTED' }))
  await openRunBatch(fetchImpl as typeof fetch, be.active!)
  expect(screen.queryByRole('button', { name: 'New batch setup' })).not.toBeInTheDocument()
  be.stored.set(1, mkBatch({ result: 'ABORTED', reject_reason: 'FEELER_UNSAFE', execution_status: 'FAULTED', ended_at: 'x' })); be.active = null
  await push(snapshot())
  expect(await screen.findByText(/ABORTED: FEELER_UNSAFE — no automatic restart/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'New batch setup' })).toBeInTheDocument()
})
