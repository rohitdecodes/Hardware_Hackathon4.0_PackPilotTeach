/*
 * F4 regression tests: no hardcoded simulator / development-phase wording.
 * Source labels come from the reported snapshot / batch source, and sensor
 * values appear only when the device actually sent SENSOR_RAW.
 */
import { render, screen, waitFor } from '@testing-library/react'
import type { Batch, Product, Snapshot } from '../types/api'
import { App } from '../app/App'
import { Overview } from './overview/Overview'
import { LiveState } from './machine/LiveState'
import { RunBatch } from './batches/RunBatch'
import { RecentBatches } from './batches/RecentBatches'
import { sourceName } from '../lib/source'

const batch = (over: Partial<Batch> = {}): Batch => ({
  id: 3, lot_number: 'HW-0001', product_id: 1, profile_version: 2, target: 5,
  inspected_count: 2, exit_count: 1, in_flight: 1, result: 'RUNNING', reject_reason: null,
  source: 'hardware', scenario: 'normal', started_at: '2026-12-18T05:00:00', ended_at: null, duration_ms: null,
  gate_open_confirmed_at: 'x', gate_closed_confirmed_at: null, final_drain_completed: false, ...over,
})

const hwSnap = (over: Partial<Snapshot> = {}): Snapshot => ({
  type: 'snapshot', source: 'hardware', connected: true, state: 'RUNNING', scenario: 'normal',
  pocket: 2, homed: true, inspected: 2, exits: 1, in_flight: 1, batch: null, protocol_warnings: [],
  device_id: 'ESP32-C3-01', fw: '2.0.1', port: 'COM3', heartbeat_healthy: true, ...over,
})

const readyProfile: Product = {
  id: 1, name: 'M3 hex nut', sku: 'M3', ring_id: 'R8', profile_version: 2, profile: {},
  calibration_status: 'READY', active: true,
}

const SIM_WORDING = /SIMULATOR|SIMULATION ONLY|simulated|Simulator tools|Phase \d/

const noopActions = {
  create: async () => { throw new Error('x') }, gateOpen: async () => { throw new Error('x') },
  begin: async () => { throw new Error('x') }, gateClosed: async () => { throw new Error('x') },
  stop: async () => { throw new Error('x') },
}

test('sourceName names only the reported source and never defaults to simulator', () => {
  expect(sourceName('simulator')).toBe('Simulator')
  expect(sourceName('hardware')).toBe('Hardware')
  expect(sourceName(undefined)).toBe('Unknown source')
  expect(sourceName('')).toBe('Unknown source')
})

describe('Overview', () => {
  test('a connected hardware device is never described as the simulator', () => {
    const last = batch({ result: 'PASS', ended_at: '2026-12-18T05:10:00' })
    const { container } = render(
      <Overview snapshot={hwSnap({ batch: batch() })} backendOk products={[readyProfile]}
        summary={{ total: 1, pass: 1, reject: 0, last_batch: last }} onGoRun={() => {}} />,
    )
    expect(screen.getByText('Connected · Hardware')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(SIM_WORDING)
    // Profile tile: real calibration status only, no hardcoded "SIMULATION ONLY".
    expect(screen.getByText('M3 hex nut')).toBeInTheDocument()
    expect(screen.getByText(/v2 · READY/)).toBeInTheDocument()
    // Last batch keeps a source label, taken from the batch record.
    expect(screen.getByText('HARDWARE')).toBeInTheDocument()
  })

  test('a simulator batch record is labelled from its own source', () => {
    render(<Overview snapshot={null} backendOk products={[]} onGoRun={() => {}}
      summary={{ total: 1, pass: 1, reject: 0, last_batch: batch({ source: 'simulator', lot_number: 'SIM-1' }) }} />)
    expect(screen.getByText('SIMULATOR')).toBeInTheDocument()
  })

  test('fault guidance keeps the safety instruction without development-phase wording', () => {
    render(<Overview snapshot={hwSnap({ batch: batch({ result: 'FAULT', reject_reason: 'FEELER_UNSAFE' }) })}
      backendOk products={[]} summary={null} onGoRun={() => {}} />)
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('do not auto-resume')
    expect(alert).toHaveTextContent("stop the machine and isolate power using the hardware team's approved procedure before reaching into the mechanism")
    expect(alert.textContent).not.toMatch(/Phase|simulated/)
  })
})

describe('Live State', () => {
  test('no source labels and sensors "Not reported" without SENSOR_RAW', () => {
    const { container } = render(<LiveState snapshot={hwSnap()} events={[{ event_type: 'HB', payload: {} }]} />)
    expect(container.textContent).not.toMatch(SIM_WORDING)
    expect(container.textContent).not.toMatch(/Source:|\(HARDWARE\)|see event feed/)
    const sensors = screen.getByRole('region', { name: 'Sensors' })
    expect(sensors).toHaveTextContent(/Not reported/)
    expect(sensors.querySelector('dl')).toBeNull()
  })

  test('live hardware sample shows pin level, active interpretation and freshness', () => {
    const sensors = { ir1_level: 'LOW', ir2_level: 'HIGH', home_level: 'HIGH', feeler_level: 'HIGH', ir1: true, ir2: false, home: false, feeler: false, age_s: 0.08, stale: false } as const
    const { rerender } = render(<LiveState snapshot={hwSnap({ diag_on: true, sensors })} events={[]} />)
    const panel = screen.getByRole('region', { name: 'Sensors' })
    expect(panel).toHaveTextContent('Live — sample 80 ms old (10 Hz stream).')
    expect(panel).toHaveTextContent('IR1 (inspect)ACTIVEpin LOW')
    expect(panel).toHaveTextContent('IR2 (exit)inactivepin HIGH')
    rerender(<LiveState snapshot={hwSnap({ diag_on: true, sensors: { ...sensors, age_s: 2.4, stale: true } })} events={[]} />)
    expect(screen.getByRole('region', { name: 'Sensors' })).toHaveTextContent('STALE — last sample 2.4 s ago.')
    const levelsOnly = { ir1_level: 'LOW', ir2_level: 'HIGH', home_level: 'HIGH', feeler_level: 'HIGH', age_s: 0.1, stale: false } as const
    rerender(<LiveState snapshot={hwSnap({ diag_on: true, sensors: levelsOnly })} events={[]} />)
    expect(screen.getByRole('region', { name: 'Sensors' })).toHaveTextContent('Pin levels only: no profile with sensor active levels is applied')
  })

  test('sensor values appear only from a received SENSOR_RAW event', () => {
    const raw = { event_type: 'SENSOR_RAW', payload: { type: 'SENSOR_RAW', ir1: true, ir2: false, home: true, feeler: false } }
    const { rerender } = render(<LiveState snapshot={hwSnap()} events={[raw, { event_type: 'HB', payload: {} }]} />)
    const sensors = screen.getByRole('region', { name: 'Sensors' })
    expect(sensors).toHaveTextContent('Latest raw reading (SENSOR_RAW) from the device.')
    expect(sensors).toHaveTextContent('IR1 (inspect)ACTIVE')
    expect(sensors).toHaveTextContent('IR2 (exit)inactive')
    expect(sensors).toHaveTextContent('Home switchACTIVE')
    expect(sensors).toHaveTextContent('Feelerinactive')
    // After disconnect the same reading is explicitly marked stale.
    rerender(<LiveState snapshot={hwSnap({ connected: false })} events={[raw]} />)
    expect(screen.getByRole('region', { name: 'Sensors' })).toHaveTextContent(/before disconnect — stale/)
  })
})

describe('Run Batch', () => {
  const renderRun = (b: Batch) => render(
    <RunBatch snapshot={null} products={[]} batch={b} setBatch={() => {}}
      actions={noopActions} onHome={async () => {}} pending={null} runAction={async () => {}} />,
  )

  test('no per-page source line or active-batch source label (the global mode strip covers it)', () => {
    const { container } = renderRun(batch())
    expect(container.textContent).not.toMatch(/Source:|HARDWARE|SIMULATOR/)
    expect(screen.getByRole('heading', { name: 'HW-0001' })).toBeInTheDocument()
  })

  test('hardware fault advice does not point to Simulator tools; no auto-restart kept', () => {
    renderRun(batch({ result: 'FAULT', reject_reason: 'FEELER_UNSAFE' }))
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('no automatic restart')
    expect(alert).toHaveTextContent('re-home')
    expect(alert.textContent).not.toMatch(/Simulator/)
  })

  test('simulator fault advice offers the Reset fault step, then re-home (F2)', () => {
    renderRun(batch({ source: 'simulator', result: 'PAUSED', reject_reason: 'NO_EXIT_TIMEOUT' }))
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('no automatic restart')
    expect(alert).toHaveTextContent('Reset the fault. This ends the batch; it is never resumed.')
    expect(alert).toHaveTextContent('Re-home the wheel, then use New batch setup.')
    expect(screen.getByRole('button', { name: 'Reset fault' })).toBeInTheDocument()
  })
})

test('Recent Batches empty state does not assume simulated batches', () => {
  const { container } = render(<RecentBatches batches={[]} />)
  expect(container.textContent).not.toMatch(/simulated/i)
  expect(screen.getByText(/No batches yet/)).toBeInTheDocument()
})

describe('App shell with a hardware device already connected (e.g. after a page reload)', () => {
  const ok = (body: unknown) => Promise.resolve({ ok: true, json: async () => body } as Response)
  beforeEach(() => {
    vi.stubGlobal('fetch', (url: string) => {
      if (url.endsWith('/api/device')) return ok(hwSnap({ state: 'READY', pocket: null, in_flight: 0 }))
      if (url.endsWith('/api/products')) return ok([readyProfile])
      if (url.includes('/api/batches/summary')) return ok({ total: 0, pass: 0, reject: 0, last_batch: null })
      if (url.includes('/api/batches')) return ok({ items: [], total: 0 })
      return Promise.reject(new TypeError('network disabled in tests'))
    })
  })
  afterEach(() => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('network disabled in tests')))
  })

  test('header, mode strip and toggle follow the reported source, not the default toggle', async () => {
    render(<App />)
    await waitFor(() => expect(screen.getByText('Hardware connected')).toBeInTheDocument())
    expect(screen.getByText(/HARDWARE MODE — CONNECTED TO PHYSICAL DEVICE VIA COM3/)).toBeInTheDocument()
    expect(screen.queryByText(/SIMULATOR MODE/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hardware' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Simulator' })).toHaveAttribute('aria-pressed', 'false')
    // Switching is still locked while connected (unchanged behaviour).
    expect(screen.getByRole('button', { name: 'Simulator' })).toBeDisabled()
    expect(screen.getByText('Connected · Hardware')).toBeInTheDocument()
  })
})
