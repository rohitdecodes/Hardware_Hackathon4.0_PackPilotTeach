/** Commissioning: frozen machine schema, units/ranges, per-value records, LOW/HIGH levels, interlocked moves; READY rules unchanged. */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Product, Snapshot } from '../../types/api'
import { Commissioning, FIELD_META, fieldIssues } from './Commissioning'

const FIELDS = Object.keys(FIELD_META)
const mkProduct = (profile: Record<string, unknown> = {}, over: Partial<Product> = {}): Product => ({
  id: 7, name: 'M3 hex nut', sku: 'M3', ring_id: 'R8', profile_version: 3, profile, calibration_status: 'SIMULATION_ONLY', active: true,
  readiness: { ready: false, missing: ['index_settle_ms', 'ir1_active_level'], invalid: ['ir2_pulse_range'], status: 'NOT_MEASURED' },
  sort_readiness: { ready: false, missing: ['sort_enabled'], invalid: [], status: 'NOT_MEASURED' },
  ...over,
})
const run = vi.fn(async (_n: string, fn: () => Promise<unknown>) => { await fn() })

// Test data only (not hardware values).
const SAVED = { steps_per_rev: 2048, ir2_min_pulse_ms: 30, ir2_max_pulse_ms: 20, ir1_active_level: 'LOW',
  calibration_records: { steps_per_rev: { status: 'MEASURED', technician: 't', recorded_at: '2026-12-19T10:00:00+00:00', device_id: 'glyphc3-x', fw: 'fw-1' } } }
const machine = { apply: vi.fn(async () => ({})), home: vi.fn(async () => ({})), jog: vi.fn(async () => ({})) }

function setup(product = mkProduct(SAVED), extra: { source?: string | null; pending?: string | null; snapshot?: Snapshot | null } = {}) {
  const onSaveProfile = vi.fn(async () => product)
  const onCommission = vi.fn(async () => product)
  render(<Commissioning product={product} pending={extra.pending ?? null} runAction={run} source={extra.source}
    onSaveProfile={onSaveProfile} onCommission={onCommission} snapshot={extra.snapshot} machine={machine} />)
  fireEvent.click(screen.getByRole('button', { name: 'Teach wizard / commissioning' }))
  return { onSaveProfile, onCommission }
}
/** The field block (label, status tag, input, help, issue) around one input. */
const block = (key: string) => screen.getByLabelText(key).parentElement!.parentElement!

describe('units and labels', () => {
  test('all 18 numeric machine fields keep their key as accessible name and placeholder, with label, unit and range', () => {
    setup()
    expect(FIELDS).toHaveLength(18)
    for (const f of FIELDS) {
      const input = screen.getByLabelText(f)
      const m = FIELD_META[f as keyof typeof FIELD_META]
      expect(input).toHaveAttribute('placeholder', 'NOT MEASURED')
      expect(input).toHaveAccessibleDescription(expect.stringContaining(`Unit: ${m.unit}. Range ${m.min}–${m.max}.`))
      expect(block(f)).toHaveTextContent(FIELD_META[f as keyof typeof FIELD_META].label)
    }
    expect(block('sort_pass_pulse_us')).toHaveTextContent('µs')
    expect(block('sort_pwm_hz')).toHaveTextContent('Hz')
    expect(block('max_empty_run')).toHaveTextContent('pockets')
  })

  test('no default or example values are filled in; levels and direction start NOT MEASURED', () => {
    setup(mkProduct())
    for (const f of FIELDS) expect(screen.getByLabelText(f)).toHaveValue(null)
    for (const f of ['ir1_active_level', 'ir2_active_level', 'home_active_level', 'feeler_active_level', 'index_direction'])
      expect(screen.getByLabelText(f)).toHaveValue('')
  })
})

describe('measured vs NOT MEASURED', () => {
  test('recorded values show their record status, empty are NOT MEASURED, edits are UNSAVED until saved', () => {
    setup()
    expect(block('steps_per_rev')).toHaveTextContent('MEASURED')
    expect(block('steps_per_rev')).not.toHaveTextContent('NOT MEASURED')
    expect(block('ir2_min_pulse_ms')).toHaveTextContent('PROVISIONAL') // a value without a record is not measured
    expect(screen.getByLabelText('steps_per_rev').closest('div.min-w-0')).toHaveTextContent('Recorded 2026-12-19 10:00:00 by t · glyphc3-x · fw-1')
    expect(block('index_settle_ms')).toHaveTextContent('NOT MEASURED')
    expect(screen.getByText('No unsaved changes')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('index_settle_ms'), { target: { value: '80' } })
    expect(block('index_settle_ms')).toHaveTextContent('UNSAVED')
    fireEvent.change(screen.getByLabelText('steps_per_rev'), { target: { value: '' } })
    expect(block('steps_per_rev')).toHaveTextContent('UNSAVED') // clearing a saved value is a change too
    expect(screen.getByText('2 unsaved changes')).toBeInTheDocument()
  })

  test('section progress counts saved values only', () => {
    setup()
    const nav = screen.getByRole('navigation', { name: 'Commissioning sections' })
    expect(within(nav).getByRole('link', { name: /Motion/ })).toHaveTextContent('Motion1/8')
    expect(within(nav).getByRole('link', { name: /Sensors/ })).toHaveTextContent('Sensors0/7') // values without a MEASURED record
    fireEvent.change(screen.getByLabelText('index_settle_ms'), { target: { value: '80' } })
    expect(within(nav).getByRole('link', { name: /Motion/ })).toHaveTextContent('Motion1/8')
    expect(screen.getByRole('group', { name: 'Motion' })).toHaveTextContent('1 of 8 values measured in v3')
  })

  test('every sensor active level is an explicit LOW / HIGH choice', () => {
    setup()
    const sensors = screen.getByRole('group', { name: 'Sensors' })
    expect(sensors).toHaveTextContent('IR1 (inspect) active level')
    expect(screen.getByLabelText('ir1_active_level')).toHaveValue('LOW')
    expect(screen.getByLabelText('ir2_active_level')).toHaveValue('')
    expect(within(screen.getByRole('group', { name: 'Motion' })).getByLabelText('home_active_level')).toBeInTheDocument()
    expect(within(screen.getByRole('group', { name: 'Feeler' })).getByLabelText('feeler_active_level')).toBeInTheDocument()
    const opts = within(screen.getByLabelText('ir2_active_level')).getAllByRole('option').map((o) => o.textContent)
    expect(opts).toEqual(['NOT MEASURED', 'LOW', 'HIGH'])
  })

  test('server readiness of the saved version is shown verbatim', () => {
    setup()
    const r = screen.getByRole('group', { name: 'Validate & save' })
    expect(r).toHaveTextContent('Motion / sensors (v3)NOT_MEASURED')
    expect(r).toHaveTextContent('Missing: index_settle_ms, ir1_active_level.')
    expect(r).toHaveTextContent('Invalid: ir2_pulse_range.')
    expect(r).toHaveTextContent('Save measured values stores a new profile version (v4)')
  })
})

describe('validation messages (display-only mirror of server rules)', () => {
  test('IR2 range, firmware ranges and geometry rules', () => {
    setup()
    expect(screen.getByLabelText('ir2_max_pulse_ms')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('ir2_max_pulse_ms')).toHaveAccessibleDescription(expect.stringContaining('Must be greater than the IR2 minimum (ir2_pulse_range).'))
    fireEvent.change(screen.getByLabelText('steps_per_rev'), { target: { value: '0' } })
    expect(block('steps_per_rev')).toHaveTextContent('Must be between 64 and 32768.')
    fireEvent.change(screen.getByLabelText('max_empty_run'), { target: { value: '0' } })
    expect(block('max_empty_run')).toHaveTextContent('Must be between 1 and 100.')
    fireEvent.change(screen.getByLabelText('steps_per_rev'), { target: { value: '2048' } })
    fireEvent.change(screen.getByLabelText('home_offset_steps'), { target: { value: '2048' } })
    expect(block('home_offset_steps')).toHaveTextContent('Must be smaller than one revolution.')
    fireEvent.change(screen.getByLabelText('index_settle_ms'), { target: { value: '1.5' } })
    expect(block('index_settle_ms')).toHaveTextContent('Must be a whole number.')
    fireEvent.change(screen.getByLabelText('ir2_max_pulse_ms'), { target: { value: '45' } })
    expect(screen.getByLabelText('ir2_max_pulse_ms')).not.toHaveAttribute('aria-invalid')
  })

  test('servo rules apply only when automatic sorting is enabled (as on the server)', () => {
    expect(fieldIssues({ sort_pass_pulse_us: '1500', sort_reject_pulse_us: '1500' }, false)).toEqual({})
    expect(fieldIssues({ sort_pass_pulse_us: '1500', sort_reject_pulse_us: '1500', sort_settle_ms: '0' }, true)).toEqual({
      sort_reject_pulse_us: 'PASS and REJECT positions must differ (sort_positions_must_differ).',
      sort_settle_ms: 'Must be between 50 and 3000.',
    })
    expect(fieldIssues({ sort_pwm_hz: '400', sort_pass_pulse_us: '2500', sort_reject_pulse_us: '1000' }, true)).toEqual({
      sort_pass_pulse_us: 'Pulse must be shorter than the PWM period.',
    })
    expect(fieldIssues({ index_settle_ms: '0', sort_clear_ms: '0' }, true)).toEqual({}) // 0 is in range for these
  })

  test('messages never block saving; levels are strings, never booleans; records carry the technician entry', async () => {
    const { onSaveProfile } = setup()
    fireEvent.change(screen.getByLabelText('ir2_active_level'), { target: { value: 'HIGH' } })
    fireEvent.change(screen.getByLabelText('ir2_active_level record status'), { target: { value: 'MEASURED' } })
    fireEvent.change(screen.getByLabelText('Technician'), { target: { value: 'A. Tech' } })
    fireEvent.change(screen.getByLabelText('Calibration evidence'), { target: { value: 'DIAG log 4' } })
    const save = screen.getByRole('button', { name: 'Save measured values' })
    expect(save).toBeEnabled()
    await act(async () => { fireEvent.click(save) })
    const sent = onSaveProfile.mock.calls[0] as unknown as [number, Record<string, unknown>]
    expect(sent[0]).toBe(7)
    expect(sent[1]).toMatchObject({ steps_per_rev: 2048, ir2_min_pulse_ms: 30, ir2_max_pulse_ms: 20, index_settle_ms: null,
      ir1_active_level: 'LOW', ir2_active_level: 'HIGH', feeler_active_level: null, home_active_level: null, index_direction: null,
      sort_enabled: false, sorter_type: 'Y_DIVERTER' })
    const recs = sent[1].calibration_records as Record<string, Record<string, unknown>>
    expect(recs.ir2_active_level).toEqual({ status: 'MEASURED', method: 'DIAG log 4', evidence: 'DIAG log 4', technician: 'A. Tech' })
    expect(recs.steps_per_rev).toMatchObject({ status: 'MEASURED', technician: 't' }) // untouched record kept
    expect(recs.index_settle_ms).toBeUndefined() // no value, no record
  })
})

describe('READY gate and source', () => {
  test('Mark READY still needs the measured-on-machine confirmation and sends the same fields', async () => {
    const { onCommission } = setup()
    const ready = screen.getByRole('button', { name: 'Mark READY (commission)' })
    expect(ready).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Technician'), { target: { value: 'A. Tech' } })
    fireEvent.change(screen.getByLabelText('Calibration evidence'), { target: { value: 'BENCH-12' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'I confirm these values were measured on the actual machine' }))
    await act(async () => { fireEvent.click(ready) })
    expect(onCommission).toHaveBeenCalledWith(7, 'A. Tech', 'BENCH-12', true)
  })

  test('a pending command disables both actions', () => {
    setup(undefined, { pending: 'home' })
    expect(screen.getByRole('button', { name: 'Save measured values' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Mark READY (commission)' })).toBeDisabled()
  })

  test('simulator connection is called out as not a hardware measurement; hardware is not', () => {
    setup(undefined, { source: 'simulator' })
    expect(screen.getByText(/Connected to the simulator\. Simulator runs validate the software workflow only; they are not hardware measurements\./)).toBeInTheDocument()
    expect(screen.getByText(/Simulator measurements cannot mark a physical profile READY\./)).toBeInTheDocument()
  })

  test('no simulator note when connected to hardware', () => {
    setup(undefined, { source: 'hardware' })
    expect(screen.queryByText(/Connected to the simulator/)).not.toBeInTheDocument()
    expect(screen.getByText(/isolate power using the hardware team's approved procedure/i)).toBeInTheDocument()
  })
})

test('a STALE profile explains why it needs commissioning again', () => {
  setup(mkProduct({ steps_per_rev: 2050, superseded_commissioning: { profile_version: 4, commissioned_by: 'tech-a', changed: ['steps_per_rev'] } },
    { calibration_status: 'STALE', profile_version: 5 }))
  expect(screen.getByText(/STALE — re-commissioning required\./).closest('p')).toHaveTextContent(
    'Calibration-affecting values changed after v4 was commissioned by tech-a (steps_per_rev). v5 cannot run hardware until it is commissioned again.')
})

test('READY rules state that the server requires connected hardware, and the simulator note says so', () => {
  setup(mkProduct({}), { source: 'simulator' })
  expect(screen.getByLabelText('Save and READY rules')).toHaveTextContent('a connected hardware device (never the simulator)')
  expect(screen.getByText(/Connected to the simulator\./)).toHaveTextContent('Mark READY is refused by the server unless a hardware device is connected.')
})

describe('commissioning moves (hardware)', () => {
  const hwSnap = (over: Partial<Snapshot> = {}): Snapshot => ({
    type: 'snapshot', source: 'hardware', connected: true, state: 'READY', scenario: 'normal', pocket: null, homed: false,
    inspected: 0, exits: 0, in_flight: 0, batch: null, protocol_warnings: [], applied_profile: null,
    interlocks: {
      apply_profile: { allowed: true, reasons: [] },
      home: { allowed: false, reasons: ['motor_outputs_disabled_by_safety_gate', 'profile_not_applied'] },
      jog: { allowed: false, reasons: ['motor_outputs_disabled_by_safety_gate'] },
    }, ...over,
  })

  test('moves are hidden for the simulator', () => {
    setup(undefined, { source: 'simulator', snapshot: hwSnap({ source: 'simulator' }) })
    expect(screen.queryByRole('group', { name: 'Commissioning moves' })).not.toBeInTheDocument()
  })

  test('HOME and JOG stay disabled with the interlock reasons the backend reports', () => {
    setup(undefined, { source: 'hardware', snapshot: hwSnap() })
    const g = screen.getByRole('group', { name: 'Commissioning moves' })
    expect(within(g).getByRole('button', { name: 'Home' })).toBeDisabled()
    expect(within(g).getByRole('button', { name: 'Jog +1 pocket' })).toBeDisabled()
    expect(within(g).getByRole('button', { name: 'Apply v3 to device' })).toBeEnabled()
    expect(within(g).getByLabelText('Home unavailable')).toHaveTextContent('Motor outputs are disabled in this firmware build (H6 safety gate) motor_outputs_disabled_by_safety_gate')
    expect(within(g).getByLabelText('Home unavailable')).toHaveTextContent('profile_not_applied')
    expect(g).toHaveTextContent('Device profile: none applied')
  })

  test('allowed moves call the device actions', async () => {
    machine.jog.mockClear()
    setup(undefined, { source: 'hardware', snapshot: hwSnap({
      applied_profile: { product_id: 7, profile_version: 3, calibration_status: 'SIMULATION_ONLY', applied_at: 'x' },
      interlocks: { apply_profile: { allowed: true, reasons: [] }, home: { allowed: true, reasons: [] }, jog: { allowed: true, reasons: [] } } }) })
    const g = screen.getByRole('group', { name: 'Commissioning moves' })
    expect(g).toHaveTextContent('Device profile: v3 (SIMULATION_ONLY)')
    await act(async () => { fireEvent.click(within(g).getByRole('button', { name: 'Jog −1 pocket' })) })
    expect(machine.jog).toHaveBeenCalledWith(-1)
    await act(async () => { fireEvent.click(within(g).getByRole('button', { name: 'Apply v3 to device' })) })
    expect(machine.apply).toHaveBeenCalledWith(7)
  })
})
