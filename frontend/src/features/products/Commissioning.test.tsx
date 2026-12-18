/** U5: commissioning units, measured / NOT MEASURED / UNSAVED tags, validation messages; save and READY rules unchanged. */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Product } from '../../types/api'
import { Commissioning, FIELD_META, fieldIssues } from './Commissioning'

const FIELDS = Object.keys(FIELD_META)
const mkProduct = (profile: Record<string, unknown> = {}, over: Partial<Product> = {}): Product => ({
  id: 7, name: 'M3 hex nut', sku: 'M3', ring_id: 'R8', profile_version: 3, profile, calibration_status: 'SIMULATION_ONLY', active: true,
  readiness: { ready: false, missing: ['index_settle_ms', 'ir1_active_level'], invalid: ['ir2_pulse_range'], status: 'NOT_MEASURED' },
  sort_readiness: { ready: false, missing: ['sort_enabled'], invalid: [], status: 'NOT_MEASURED' },
  ...over,
})
const run = vi.fn(async (_n: string, fn: () => Promise<unknown>) => { await fn() })

function setup(product = mkProduct({ steps_per_rev: 2048, ir2_min_pulse_ms: 30, ir2_max_pulse_ms: 20 }), extra: { source?: string | null; pending?: string | null } = {}) {
  const onSaveProfile = vi.fn(async () => product)
  const onCommission = vi.fn(async () => product)
  render(<Commissioning product={product} pending={extra.pending ?? null} runAction={run} source={extra.source}
    onSaveProfile={onSaveProfile} onCommission={onCommission} />)
  fireEvent.click(screen.getByRole('button', { name: 'Teach wizard / commissioning' }))
  return { onSaveProfile, onCommission }
}
/** The field block (label, status tag, input, help, issue) around one input. */
const block = (key: string) => screen.getByLabelText(key).parentElement!.parentElement!

describe('units and labels', () => {
  test('all 12 fields keep their key as accessible name and placeholder, with a readable label and unit', () => {
    setup()
    expect(FIELDS).toHaveLength(12)
    for (const f of FIELDS) {
      const input = screen.getByLabelText(f)
      expect(input).toHaveAttribute('placeholder', 'NOT MEASURED')
      expect(input).toHaveAccessibleDescription(expect.stringContaining(`Unit: ${FIELD_META[f as keyof typeof FIELD_META].unit}.`))
      expect(block(f)).toHaveTextContent(FIELD_META[f as keyof typeof FIELD_META].label)
    }
    expect(block('sort_pass_pulse_us')).toHaveTextContent('µs')
    expect(block('sort_pwm_hz')).toHaveTextContent('Hz')
    expect(block('max_empty_run')).toHaveTextContent('pockets')
  })

  test('no default or example values are filled in', () => {
    setup(mkProduct())
    for (const f of FIELDS) expect(screen.getByLabelText(f)).toHaveValue(null)
  })
})

describe('measured vs NOT MEASURED', () => {
  test('saved values are MEASURED, empty are NOT MEASURED, edits are UNSAVED until saved', () => {
    setup()
    expect(block('steps_per_rev')).toHaveTextContent('MEASURED')
    expect(block('steps_per_rev')).not.toHaveTextContent('NOT MEASURED')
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
    expect(within(nav).getByRole('link', { name: /Motion/ })).toHaveTextContent('Motion1/2')
    expect(within(nav).getByRole('link', { name: /Sensors/ })).toHaveTextContent('Sensors2/4')
    fireEvent.change(screen.getByLabelText('index_settle_ms'), { target: { value: '80' } })
    expect(within(nav).getByRole('link', { name: /Motion/ })).toHaveTextContent('Motion1/2')
    expect(screen.getByRole('group', { name: 'Motion' })).toHaveTextContent('1 of 2 values measured in v3')
  })

  test('active levels show what the save path writes, never as measured until saved', () => {
    setup()
    const sensors = screen.getByRole('group', { name: 'Sensors' })
    expect(sensors).toHaveTextContent('IR1 active level')
    expect(sensors).toHaveTextContent('Saved as active-high (true) with the values')
    expect(sensors).toHaveTextContent('NOT MEASURED')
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
  test('IR2 range, positive values and minimum empty run', () => {
    setup()
    expect(screen.getByLabelText('ir2_max_pulse_ms')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('ir2_max_pulse_ms')).toHaveAccessibleDescription(expect.stringContaining('Must be greater than the IR2 minimum (ir2_pulse_range).'))
    fireEvent.change(screen.getByLabelText('steps_per_rev'), { target: { value: '0' } })
    expect(block('steps_per_rev')).toHaveTextContent('Must be greater than 0.')
    fireEvent.change(screen.getByLabelText('max_empty_run'), { target: { value: '0' } })
    expect(block('max_empty_run')).toHaveTextContent('Must be at least 1.')
    fireEvent.change(screen.getByLabelText('ir2_max_pulse_ms'), { target: { value: '45' } })
    expect(screen.getByLabelText('ir2_max_pulse_ms')).not.toHaveAttribute('aria-invalid')
  })

  test('servo rules apply only when automatic sorting is enabled (as on the server)', () => {
    expect(fieldIssues({ sort_pass_pulse_us: '1500', sort_reject_pulse_us: '1500' }, false)).toEqual({})
    expect(fieldIssues({ sort_pass_pulse_us: '1500', sort_reject_pulse_us: '1500', sort_settle_ms: '0' }, true)).toEqual({
      sort_reject_pulse_us: 'PASS and REJECT positions must differ (sort_positions_must_differ).',
      sort_settle_ms: 'Must be greater than 0.',
    })
    expect(fieldIssues({ index_settle_ms: '-5', sort_safe_pulse_us: '0' }, true)).toEqual({}) // no server rule: not invented here
  })

  test('messages never block saving; the save payload is built exactly as before', async () => {
    const { onSaveProfile } = setup()
    const save = screen.getByRole('button', { name: 'Save measured values' })
    expect(save).toBeEnabled()
    await act(async () => { fireEvent.click(save) })
    const sent = onSaveProfile.mock.calls[0] as unknown as [number, Record<string, unknown>]
    expect(sent[0]).toBe(7)
    expect(sent[1]).toMatchObject({ steps_per_rev: 2048, ir2_min_pulse_ms: 30, ir2_max_pulse_ms: 20, index_settle_ms: null,
      ir1_active_level: true, feeler_active_level: true, sort_enabled: false, sorter_type: 'Y_DIVERTER', sort_calibration_status: 'NOT_MEASURED' })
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
