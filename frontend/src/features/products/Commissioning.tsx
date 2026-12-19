import { useEffect, useState } from 'react'
import { FlaskConical, Settings2, ShieldAlert } from 'lucide-react'
import type { Product, Snapshot } from '../../types/api'
import { InterlockReasons } from '../machine/Interlocks'
import { Disclosure } from '../../components/ui/Disclosure'
import { Button } from '../../components/ui/Button'

/** Integer machine parameters of the frozen SET_PROFILE schema (backend machine_profile.py). */
const NUM_FIELDS = [
  'steps_per_rev', 'home_offset_steps', 'step_interval_us', 'index_settle_ms', 'home_drift_tolerance_steps',
  'ir1_debounce_ms', 'home_debounce_ms', 'feeler_debounce_ms',
  'ir2_min_pulse_ms', 'ir2_max_pulse_ms', 'exit_timeout_ms', 'max_empty_run',
  'sort_pass_pulse_us', 'sort_reject_pulse_us', 'sort_safe_pulse_us',
  'sort_pwm_hz', 'sort_settle_ms', 'sort_clear_ms',
] as const
type NumField = typeof NUM_FIELDS[number]
const LEVEL_FIELDS = ['ir1_active_level', 'ir2_active_level', 'home_active_level', 'feeler_active_level'] as const
type LevelField = typeof LEVEL_FIELDS[number]
const DIRECTION = 'index_direction'
type MachineField = NumField | LevelField | typeof DIRECTION
const ALL_FIELDS: MachineField[] = [...NUM_FIELDS, ...LEVEL_FIELDS, DIRECTION]

/** Display names, units, accepted range (as the firmware validates it) and help. No defaults. */
export const FIELD_META: Record<NumField, { label: string; unit: string; min: number; max: number; help: string }> = {
  steps_per_rev: { label: 'Steps per wheel revolution', unit: 'steps', min: 64, max: 32768, help: 'Measured over at least 3 homing revolutions; record the spread. Never a nominal motor value.' },
  home_offset_steps: { label: 'Home offset to pocket P1', unit: 'steps', min: -32767, max: 32767, help: 'Steps from the home edge until P1 is centred at the inspection station.' },
  step_interval_us: { label: 'Step interval', unit: 'µs', min: 500, max: 20000, help: 'Time between half-steps; confirm reliable motion without missed steps.' },
  index_settle_ms: { label: 'Index settle time', unit: 'ms', min: 0, max: 5000, help: 'Delay after each index move before inspection.' },
  home_drift_tolerance_steps: { label: 'Home drift tolerance', unit: 'steps', min: 1, max: 4096, help: 'Allowed difference between the expected and the observed home edge.' },
  ir1_debounce_ms: { label: 'IR1 debounce', unit: 'ms', min: 0, max: 500, help: 'Stable time before an IR1 change is accepted.' },
  home_debounce_ms: { label: 'Home switch debounce', unit: 'ms', min: 0, max: 500, help: 'Stable time before a home switch change is accepted.' },
  feeler_debounce_ms: { label: 'Feeler debounce', unit: 'ms', min: 0, max: 500, help: 'Stable time before a feeler change is accepted.' },
  ir2_min_pulse_ms: { label: 'IR2 exit pulse — minimum', unit: 'ms', min: 1, max: 2000, help: 'Shortest valid exit-sensor pulse; shorter is ignored as a glitch.' },
  ir2_max_pulse_ms: { label: 'IR2 exit pulse — maximum', unit: 'ms', min: 2, max: 10000, help: 'Longer is an exit jam.' },
  exit_timeout_ms: { label: 'Exit timeout', unit: 'ms', min: 50, max: 30000, help: 'From the start of the index move that carries the item to its exit pulse.' },
  max_empty_run: { label: 'Max consecutive empty pockets', unit: 'pockets', min: 1, max: 100, help: 'Starvation threshold (hopper empty fault).' },
  sort_pass_pulse_us: { label: 'Servo PASS position', unit: 'µs', min: 500, max: 2500, help: 'Measured PWM pulse width for the PASS route.' },
  sort_reject_pulse_us: { label: 'Servo REJECT position', unit: 'µs', min: 500, max: 2500, help: 'Measured PWM pulse width for the REJECT route.' },
  sort_safe_pulse_us: { label: 'Servo safe / idle position', unit: 'µs', min: 500, max: 2500, help: 'Optional; only if the mechanics need one.' },
  sort_pwm_hz: { label: 'Servo PWM frequency', unit: 'Hz', min: 40, max: 400, help: 'Verify against the selected servo and board.' },
  sort_settle_ms: { label: 'Servo settle time', unit: 'ms', min: 50, max: 3000, help: 'Measured delay before item release.' },
  sort_clear_ms: { label: 'Servo clear / hold time', unit: 'ms', min: 0, max: 3000, help: 'Hold after the exit pulse before the next index.' },
}

const LEVEL_LABEL: Record<LevelField, string> = {
  ir1_active_level: 'IR1 (inspect) active level', ir2_active_level: 'IR2 (exit) active level',
  home_active_level: 'Home switch active level', feeler_active_level: 'Feeler active level',
}

const TEACH_STEPS = [
  '1. Wiring, power and sensor levels verified (H6) — read each sensor pin LOW/HIGH in Live State (DIAG)',
  '2. Apply profile, HOME; steps per revolution (≥3 revolutions, record spread), home offset, direction',
  '3. Index settle time and home drift tolerance', '4. IR1 empty vs present separation and debounce',
  '5. IR2 pulse range and exit timeout', '6. Feeler single vs double (REJECT only if safely divertible, approved)',
  '7. Servo PASS position (measured pulse)', '8. Servo REJECT position (measured pulse)',
  '9. Servo settle / clear timing', '10. Sorting validation with known samples',
  '11. Review evidence', '12. Save new immutable profile version',
]

/** Every Teach step and every field appears exactly once, in order. */
const GROUPS: { id: string; title: string; steps: number[]; fields: NumField[]; levels?: LevelField[]; direction?: boolean }[] = [
  { id: 'motion', title: 'Motion', steps: [0, 1, 2], fields: ['steps_per_rev', 'home_offset_steps', 'step_interval_us', 'index_settle_ms', 'home_drift_tolerance_steps', 'home_debounce_ms'],
    levels: ['home_active_level'], direction: true },
  { id: 'sensors', title: 'Sensors', steps: [3, 4], fields: ['ir1_debounce_ms', 'ir2_min_pulse_ms', 'ir2_max_pulse_ms', 'exit_timeout_ms', 'max_empty_run'],
    levels: ['ir1_active_level', 'ir2_active_level'] },
  { id: 'feeler', title: 'Feeler', steps: [5], fields: ['feeler_debounce_ms'], levels: ['feeler_active_level'] },
  { id: 'servo', title: 'Servo (Y-diverter)', steps: [6, 7, 8], fields: ['sort_pass_pulse_us', 'sort_reject_pulse_us', 'sort_safe_pulse_us', 'sort_pwm_hz', 'sort_settle_ms', 'sort_clear_ms'] },
  { id: 'validate', title: 'Validate & save', steps: [9, 10, 11], fields: [] },
]
const SORT_FIELDS = new Set<string>(GROUPS.find((g) => g.id === 'servo')!.fields)
const SORT_REQUIRED: NumField[] = ['sort_pass_pulse_us', 'sort_reject_pulse_us', 'sort_pwm_hz', 'sort_settle_ms', 'sort_clear_ms']

/**
 * Display-only mirror of the server/firmware rules (machine_profile.py, firmware SET_PROFILE).
 * Values that fail keep the profile NOT READY; nothing here blocks saving.
 */
export function fieldIssues(values: Record<string, string>, sortEnabled: boolean): Partial<Record<NumField, string>> {
  const out: Partial<Record<NumField, string>> = {}
  const set = (f: NumField) => (values[f] ?? '') !== ''
  const n = (f: NumField) => Number(values[f])
  for (const f of NUM_FIELDS) {
    if (!set(f) || (SORT_FIELDS.has(f) && !sortEnabled)) continue
    const m = FIELD_META[f]
    if (!Number.isInteger(n(f))) out[f] = 'Must be a whole number.'
    else if (n(f) < m.min || n(f) > m.max) out[f] = `Must be between ${m.min} and ${m.max}.`
  }
  if (!out.ir2_max_pulse_ms && set('ir2_min_pulse_ms') && set('ir2_max_pulse_ms') && !(n('ir2_max_pulse_ms') > n('ir2_min_pulse_ms')))
    out.ir2_max_pulse_ms = 'Must be greater than the IR2 minimum (ir2_pulse_range).'
  if (!out.home_offset_steps && set('home_offset_steps') && set('steps_per_rev') && Math.abs(n('home_offset_steps')) >= n('steps_per_rev'))
    out.home_offset_steps = 'Must be smaller than one revolution.'
  if (!out.home_drift_tolerance_steps && set('home_drift_tolerance_steps') && set('steps_per_rev') && n('home_drift_tolerance_steps') * 16 > n('steps_per_rev'))
    out.home_drift_tolerance_steps = 'Must be at most 1/16 of a revolution.'
  if (sortEnabled) {
    if (!out.sort_reject_pulse_us && set('sort_pass_pulse_us') && set('sort_reject_pulse_us') && n('sort_pass_pulse_us') === n('sort_reject_pulse_us'))
      out.sort_reject_pulse_us = 'PASS and REJECT positions must differ (sort_positions_must_differ).'
    if (set('sort_pwm_hz') && n('sort_pwm_hz') > 0) {
      const period = 1_000_000 / n('sort_pwm_hz')
      for (const f of ['sort_pass_pulse_us', 'sort_reject_pulse_us', 'sort_safe_pulse_us'] as NumField[])
        if (!out[f] && set(f) && n(f) >= period) out[f] = 'Pulse must be shorter than the PWM period.'
    }
  }
  return out
}

type RecordStatus = 'PROVISIONAL' | 'MEASURED' | 'VERIFIED'
const RECORD_STATUSES: RecordStatus[] = ['PROVISIONAL', 'MEASURED', 'VERIFIED']
type FieldStatus = RecordStatus | 'NOT MEASURED' | 'UNSAVED'
const savedText = (v: unknown) => (typeof v === 'number' || typeof v === 'string' ? String(v) : '')

const STATUS_CLS: Record<FieldStatus, string> = {
  VERIFIED: 'bg-ok-soft text-ok',
  MEASURED: 'bg-ok-soft text-ok',
  PROVISIONAL: 'bg-warn-soft text-warn',
  'NOT MEASURED': 'bg-sunken text-ink-2 ring-1 ring-inset ring-line-strong',
  UNSAVED: 'bg-warn-soft text-warn',
}
function StatusTag({ status }: { status: FieldStatus }) {
  return <span className={`inline-flex shrink-0 items-center rounded-control px-1.5 py-0.5 text-[11px] font-bold tracking-wide ${STATUS_CLS[status]}`}>{status}</span>
}

/** Hardware commissioning actions (all re-checked by the backend and the firmware). */
export interface MachineControls {
  apply: (productId: number) => Promise<unknown>
  home: () => Promise<unknown>
  jog: (pockets: number) => Promise<unknown>
}

interface Props {
  product: Product | undefined
  pending: string | null
  runAction: (name: string, fn: () => Promise<unknown>) => Promise<void>
  onSaveProfile: (id: number, profile: Record<string, unknown>) => Promise<Product>
  onCommission: (id: number, technician: string, evidence: string, confirmed: boolean) => Promise<Product>
  /** Source of the connected device (display only), to separate simulator use from hardware measurement. */
  source?: string | null
  /** Live device snapshot: interlock reasons, applied profile. */
  snapshot?: Snapshot | null
  machine?: MachineControls
}

const inputCls = 'block h-9 w-full rounded-control border bg-surface pl-2.5 text-body text-ink placeholder:text-ink-3'
type Rec = { status?: RecordStatus; method?: string | null; evidence?: string | null; technician?: string | null; value?: unknown; recorded_at?: string; device_id?: string | null; fw?: string | null }

/** Commissioning: measured machine parameters with per-value records, then READY. */
export function Commissioning({ product, pending, runAction, onSaveProfile, onCommission, source, snapshot = null, machine }: Props) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [recStatus, setRecStatus] = useState<Record<string, RecordStatus>>({})
  const [technician, setTechnician] = useState('')
  const [evidence, setEvidence] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [sortEnabled, setSortEnabled] = useState(false)

  useEffect(() => { setSortEnabled(Boolean(product?.profile.sort_enabled)) }, [product])
  useEffect(() => {
    const next: Record<string, string> = {}
    const st: Record<string, RecordStatus> = {}
    const recs = (product?.profile.calibration_records ?? {}) as Record<string, Rec>
    for (const f of ALL_FIELDS) {
      next[f] = savedText(product?.profile[f])
      st[f] = recs[f]?.status ?? 'PROVISIONAL'
    }
    setValues(next)
    setRecStatus(st)
  }, [product])

  if (!product) return null
  const records = (product.profile.calibration_records ?? {}) as Record<string, Rec>
  const missing = product.readiness?.missing ?? []
  const unrecorded = product.readiness?.unrecorded ?? []
  const sortMissing = product.sort_readiness?.missing ?? []
  const savedRecStatus = (f: MachineField): RecordStatus => records[f]?.status ?? 'PROVISIONAL'
  const changed = (f: MachineField) => (values[f] ?? '') !== savedText(product.profile[f])
  const recChanged = (f: MachineField) => (values[f] ?? '') !== '' && recStatus[f] !== savedRecStatus(f)
  const buildProfile = (): Record<string, unknown> => {
    const profile: Record<string, unknown> = { ...product.profile }
    for (const f of NUM_FIELDS) profile[f] = values[f] === '' ? null : Number(values[f])
    for (const f of [...LEVEL_FIELDS, DIRECTION]) profile[f] = values[f] === '' ? null : values[f]
    profile.sort_enabled = sortEnabled
    profile.sorter_type = 'Y_DIVERTER'
    // Per-value records: the technician's status / method / evidence; value, time and
    // device identity are stamped by the server. A value changed without a new record
    // is downgraded to PROVISIONAL by the server.
    const recs: Record<string, Rec> = {}
    for (const f of ALL_FIELDS) {
      if (values[f] === '') continue
      const old = records[f] ?? {}
      const touched = changed(f) || recChanged(f)
      recs[f] = touched
        ? { status: recStatus[f], method: evidence || old.method || null, evidence: evidence || old.evidence || null, technician: technician || old.technician || null }
        : { status: old.status ?? 'PROVISIONAL', method: old.method ?? null, evidence: old.evidence ?? null, technician: old.technician ?? null }
    }
    profile.calibration_records = recs
    return profile
  }
  const sortStatus = product.sort_readiness?.status ?? 'NOT_MEASURED'
  const summary = `${product.calibration_status} · Profile ${product.readiness?.status ?? '—'} · Sorting ${sortStatus} · ${missing.length} motion/sensor + ${sortMissing.length} servo values missing`
  const issues = fieldIssues(values, sortEnabled)
  const statusOf = (f: MachineField): FieldStatus =>
    changed(f) || recChanged(f) ? 'UNSAVED' : (values[f] ?? '') === '' ? 'NOT MEASURED' : savedRecStatus(f)
  const unsaved = ALL_FIELDS.filter((f) => statusOf(f) === 'UNSAVED').length + (sortEnabled !== Boolean(product.profile.sort_enabled) ? 1 : 0)
  const measuredIn = (fields: MachineField[]) => fields.filter((f) => product.profile[f] != null && ['MEASURED', 'VERIFIED'].includes(savedRecStatus(f))).length
  const groupFields = (g: typeof GROUPS[number]): MachineField[] => [...g.fields, ...(g.levels ?? []), ...(g.direction ? [DIRECTION as MachineField] : [])]
  const v = product.profile_version
  const hw = snapshot?.connected && snapshot.source === 'hardware'
  const applied = snapshot?.applied_profile

  const recordSelect = (f: MachineField) => (
    <select aria-label={`${f} record status`} value={recStatus[f] ?? 'PROVISIONAL'} disabled={(values[f] ?? '') === ''}
      onChange={(e) => setRecStatus((r) => ({ ...r, [f]: e.target.value as RecordStatus }))}
      className="h-7 rounded-control border border-line-input bg-surface px-1.5 text-meta text-ink disabled:text-ink-3">
      {RECORD_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
    </select>
  )
  const recordLine = (f: MachineField) => {
    const r = records[f]
    if (!r?.recorded_at) return null
    return <p className="mt-0.5 text-[11px] text-ink-3 [overflow-wrap:anywhere]">Recorded {r.recorded_at.slice(0, 19).replace('T', ' ')}{r.technician ? ` by ${r.technician}` : ''}{r.device_id ? ` · ${r.device_id}` : ''}{r.fw ? ` · ${r.fw}` : ''}</p>
  }

  const field = (f: NumField) => {
    const meta = FIELD_META[f]
    const issue = issues[f]
    return (
      <div key={f} className="min-w-0">
        <label htmlFor={`cm-${f}`} className="block text-helper font-medium text-ink">{meta.label}</label>
        <div className="mt-0.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span className="font-mono text-[11px] text-ink-3 [overflow-wrap:anywhere]">{f}</span>
          <StatusTag status={statusOf(f)} />
        </div>
        <div className="relative mt-1">
          <input id={`cm-${f}`} aria-label={f} type="number" value={values[f] ?? ''}
            onChange={(e) => setValues((vals) => ({ ...vals, [f]: e.target.value }))}
            placeholder="NOT MEASURED" aria-invalid={issue ? true : undefined}
            aria-describedby={`cm-${f}-help${issue ? ` cm-${f}-issue` : ''}`}
            className={`${inputCls} pr-16 tabular-nums ${issue ? 'border-bad' : 'border-line-input'}`} />
          <span aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-meta text-ink-2">{meta.unit}</span>
        </div>
        <p id={`cm-${f}-help`} className="mt-1 text-meta text-ink-2">Unit: {meta.unit}. Range {meta.min}–{meta.max}. {meta.help}</p>
        {issue && <p id={`cm-${f}-issue`} className="mt-0.5 text-meta font-semibold text-bad">{issue}</p>}
        <div className="mt-1 flex items-center gap-2 text-meta text-ink-2">Record {recordSelect(f)}</div>
        {recordLine(f)}
      </div>
    )
  }
  const choice = (f: LevelField | typeof DIRECTION, label: string, options: string[]) => (
    <div key={f} className="mt-3 rounded-control bg-sunken px-3 py-2 text-helper">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={`cm-${f}`} className="text-ink">{label} <span className="font-mono text-[11px] text-ink-3">{f}</span></label>
        <span className="flex items-center gap-2">
          <select id={`cm-${f}`} aria-label={f} value={values[f] ?? ''} onChange={(e) => setValues((vals) => ({ ...vals, [f]: e.target.value }))}
            className="h-8 rounded-control border border-line-input bg-surface px-2 font-mono text-helper text-ink">
            <option value="">NOT MEASURED</option>
            {options.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
          {recordSelect(f)}
          <StatusTag status={statusOf(f)} />
        </span>
      </div>
      {recordLine(f)}
    </div>
  )

  return (
    <Disclosure className="mt-6" title="Teach wizard / commissioning" icon={Settings2} summary={summary}>
      <section aria-label="Hardware commissioning">
        <p className="text-helper text-ink-2">
          Enter only values measured on the real machine. Unset fields show NOT MEASURED; there are no defaults.
          Simulator measurements cannot mark a physical profile READY.
          Status: <strong className="text-ink">{product.calibration_status}</strong> · Sorting: <strong className="text-ink">{sortStatus}</strong>
          {missing.length > 0 && <> · Missing motion/sensor: {missing.join(', ')}</>}
          {sortMissing.length > 0 && <> · Missing servo: {sortMissing.join(', ')}</>}
          {unrecorded.length > 0 && <> · Not yet MEASURED/VERIFIED: {unrecorded.join(', ')}</>}
        </p>

        {product.calibration_status === 'STALE' && <StaleNote profile={product.profile} version={v} />}
        <div className="mt-3 grid gap-2 lg:grid-cols-2">
          {source === 'simulator' && (
            <p className="flex items-start gap-2 rounded-control border border-sim/40 bg-sim-soft px-3 py-2 text-helper text-ink">
              <FlaskConical size={16} aria-hidden className="mt-0.5 shrink-0 text-sim" />
              Connected to the simulator. Simulator runs validate the software workflow only; they are not hardware measurements. Mark READY is refused by the server unless a hardware device is connected.
            </p>
          )}
          <p className="flex items-start gap-2 rounded-control border border-warn/40 bg-warn-soft px-3 py-2 text-helper text-ink">
            <ShieldAlert size={16} aria-hidden className="mt-0.5 shrink-0 text-warn" />
            Measure with the machine stopped where possible. Isolate power using the hardware team's approved procedure before reaching into the mechanism.
          </p>
        </div>

        {machine && hw && (
          <div role="group" aria-label="Commissioning moves" className="mt-4 rounded-panel border border-line p-4">
            <p className="text-card font-semibold text-ink">Commissioning moves (hardware)</p>
            <p className="mt-1 text-helper text-ink-2">
              Apply sends the saved values of v{v} to the device (PROVISIONAL values allowed, so they can be measured; this never makes the profile READY).
              Device profile: <strong className="text-ink">{!applied ? 'none applied' : applied.product_id == null
                ? 'firmware PROVISIONAL defaults (HOME / JOG only; no batches)' : `v${applied.profile_version} (${applied.calibration_status})`}</strong>.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button variant="dark" size="sm" disabled={pending !== null || !snapshot?.interlocks?.apply_profile?.allowed}
                onClick={() => void runAction('apply-profile', () => machine.apply(product.id))}>Apply v{v} to device</Button>
              <Button variant="dark" size="sm" disabled={pending !== null || !snapshot?.interlocks?.home?.allowed}
                onClick={() => void runAction('home', machine.home)}>Home</Button>
              <Button size="sm" disabled={pending !== null || !snapshot?.interlocks?.jog?.allowed}
                onClick={() => void runAction('jog', () => machine.jog(-1))}>Jog −1 pocket</Button>
              <Button size="sm" disabled={pending !== null || !snapshot?.interlocks?.jog?.allowed}
                onClick={() => void runAction('jog', () => machine.jog(1))}>Jog +1 pocket</Button>
            </div>
            <InterlockReasons snapshot={snapshot} control="apply_profile" label="Apply" />
            <InterlockReasons snapshot={snapshot} control="home" label="Home" />
            <InterlockReasons snapshot={snapshot} control="jog" label="Jog" />
          </div>
        )}

        <nav aria-label="Commissioning sections" className="mt-4 flex flex-wrap gap-2 text-helper">
          {GROUPS.map((g) => (
            <a key={g.id} href={`#cm-group-${g.id}`} className="inline-flex items-center gap-1.5 rounded-control border border-line bg-surface px-2.5 py-1 font-medium text-ink hover:bg-sunken">
              {g.title}
              {groupFields(g).length > 0 && <span className="font-normal text-ink-2 tabular-nums">{measuredIn(groupFields(g))}/{groupFields(g).length}</span>}
            </a>
          ))}
        </nav>
        <p className="mt-2 text-meta text-ink-2">PROVISIONAL = entered, not yet attested. MEASURED / VERIFIED = the technician's record for that exact value (the software cannot verify it physically). UNSAVED = changed here, not saved yet. A changed value falls back to PROVISIONAL unless its record is updated.</p>

        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          {GROUPS.map((g) => (
            <fieldset key={g.id} id={`cm-group-${g.id}`} className={`min-w-0 scroll-mt-4 rounded-panel border border-line p-4 ${g.id === 'servo' || g.id === 'validate' ? 'lg:col-span-2' : ''}`}>
              <legend className="px-1 text-card font-semibold text-ink">{g.title}</legend>
              {groupFields(g).length > 0 && <p className="mb-2 text-meta text-ink-2 tabular-nums">{measuredIn(groupFields(g))} of {groupFields(g).length} values measured in v{v}</p>}
              <ol className="space-y-0.5 text-helper text-ink-2">
                {g.steps.map((i) => <li key={i}><span className="tabular-nums text-ink-3">{i + 1}.</span> {TEACH_STEPS[i].replace(/^\d+\.\s*/, '')}</li>)}
              </ol>
              {g.direction && choice(DIRECTION, 'Index direction', ['CW', 'CCW'])}
              {g.levels?.map((l) => choice(l, LEVEL_LABEL[l], ['LOW', 'HIGH']))}
              {g.id === 'servo' && (
                <label className="mt-3 flex items-start gap-2 text-helper text-ink">
                  <input type="checkbox" className="mt-0.5 size-4" checked={sortEnabled} onChange={(e) => setSortEnabled(e.target.checked)} />
                  Automatic sorting enabled (Y-diverter) — hardware sorting stays blocked until {SORT_REQUIRED.length} servo values are measured
                </label>
              )}
              {g.fields.length > 0 && (
                <div className={`mt-3 grid gap-4 sm:grid-cols-2 ${g.id === 'servo' ? 'xl:grid-cols-3' : ''}`}>{g.fields.map(field)}</div>
              )}
              {g.id === 'validate' && (
                <>
                  <ReadinessSummary product={product} />
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="block text-helper font-medium text-ink-2">Technician
                      <input aria-label="Technician" value={technician} onChange={(e) => setTechnician(e.target.value)} className={`mt-1 ${inputCls} border-line-input pr-2.5`} />
                    </label>
                    <label className="block text-helper font-medium text-ink-2">Calibration evidence / bench log reference
                      <input aria-label="Calibration evidence" value={evidence} onChange={(e) => setEvidence(e.target.value)} className={`mt-1 ${inputCls} border-line-input pr-2.5`} />
                    </label>
                  </div>
                  <p className="mt-1 text-meta text-ink-2">Saved with every value changed here; the server adds time, device id and firmware.</p>
                  <label className="mt-3 flex items-center gap-2 text-helper text-ink">
                    <input type="checkbox" className="size-4" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                    I confirm these values were measured on the actual machine
                  </label>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button variant="dark" disabled={pending !== null}
                      onClick={() => void runAction('save-profile', async () => { await onSaveProfile(product.id, buildProfile()) })}>Save measured values</Button>
                    <Button variant="primary" disabled={pending !== null || !confirmed}
                      onClick={() => void runAction('commission', async () => { await onCommission(product.id, technician, evidence, confirmed) })}>Mark READY (commission)</Button>
                    <span className="text-helper text-ink-2" role="status">{unsaved > 0 ? `${unsaved} unsaved change${unsaved === 1 ? '' : 's'}` : 'No unsaved changes'}</span>
                  </div>
                  <div className="mt-3 space-y-0.5 text-meta text-ink-2" aria-label="Save and READY rules">
                    <p>Save measured values stores a new profile version (v{v + 1}); batches already run keep the profile snapshot they used. Changing a calibration value of a READY profile makes it STALE until commissioned again.</p>
                    <p>Mark READY is checked by the server on the saved version: a connected hardware device (never the simulator), technician, evidence, this confirmation, and every motion/sensor value present, valid and recorded MEASURED or VERIFIED. Save first.</p>
                    <p>Sorting readiness is separate: hardware sorting stays blocked until the servo values are measured.</p>
                  </div>
                </>
              )}
            </fieldset>
          ))}
        </div>
      </section>
    </Disclosure>
  )
}

/** STALE: a READY profile was changed; shows the superseded commissioning record the server kept. */
function StaleNote({ profile, version }: { profile: Record<string, unknown>; version: number }) {
  const sup = (profile.superseded_commissioning ?? {}) as { profile_version?: number; commissioned_by?: string; changed?: string[] }
  return (
    <p role="status" className="mt-3 rounded-control border border-warn bg-warn-soft px-3 py-2 text-helper text-ink">
      <strong>STALE — re-commissioning required.</strong> Calibration-affecting values changed after v{sup.profile_version ?? '?'} was commissioned
      {sup.commissioned_by ? ` by ${sup.commissioned_by}` : ''}{sup.changed?.length ? ` (${sup.changed.join(', ')})` : ''}. v{version} cannot run hardware until it is commissioned again.
    </p>
  )
}

/** Readiness of the saved profile version, exactly as the server reported it. */
function ReadinessSummary({ product }: { product: Product }) {
  const r = product.readiness
  const s = product.sort_readiness
  const row = (label: string, ready: boolean | undefined, status: string | undefined, missing: string[] = [], invalid: string[] = []) => (
    <div className="rounded-control border border-line px-3 py-2">
      <dt className="flex flex-wrap items-center gap-2 text-helper font-medium text-ink">{label}
        <span className={`rounded-control px-1.5 py-0.5 text-[11px] font-bold ${ready ? 'bg-ok-soft text-ok' : 'bg-sunken text-ink-2 ring-1 ring-inset ring-line-strong'}`}>{status ?? 'NOT REPORTED'}</span>
      </dt>
      <dd className="mt-1 text-meta text-ink-2 [overflow-wrap:anywhere]">
        {missing.length === 0 && invalid.length === 0 ? (ready ? 'All required values measured and valid.' : '—')
          : <>{missing.length > 0 && <>Missing: {missing.join(', ')}. </>}{invalid.length > 0 && <span className="font-semibold text-bad">Invalid: {invalid.join(', ')}.</span>}</>}
      </dd>
    </div>
  )
  return (
    <dl className="mt-3 grid gap-2 sm:grid-cols-2" aria-label={`Readiness of saved profile v${product.profile_version}`}>
      {row(`Motion / sensors (v${product.profile_version})`, r?.ready, r?.status, r?.missing, r?.invalid)}
      {(r?.unrecorded?.length ?? 0) > 0 && <p className="text-meta text-ink-2 sm:col-span-2">Values present but not recorded MEASURED/VERIFIED: {r!.unrecorded!.join(', ')}.</p>}
      {row('Sorting (servo)', s?.ready, s?.status, s?.missing, s?.invalid)}
    </dl>
  )
}
