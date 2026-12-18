import { useEffect, useState } from 'react'
import { FlaskConical, Settings2, ShieldAlert } from 'lucide-react'
import type { Product } from '../../types/api'
import { Disclosure } from '../../components/ui/Disclosure'
import { Button } from '../../components/ui/Button'

const NUM_FIELDS = [
  'steps_per_rev', 'index_settle_ms', 'ir2_min_pulse_ms',
  'ir2_max_pulse_ms', 'exit_timeout_ms', 'max_empty_run',
  'sort_pass_pulse_us', 'sort_reject_pulse_us', 'sort_safe_pulse_us',
  'sort_pwm_hz', 'sort_settle_ms', 'sort_clear_ms',
] as const
type NumField = typeof NUM_FIELDS[number]

/** U5: display names, units and help only. Keys, stored values and readiness rules are unchanged. */
export const FIELD_META: Record<NumField, { label: string; unit: string; help: string }> = {
  steps_per_rev: { label: 'Steps per revolution', unit: 'steps', help: 'Measured over at least 3 homing revolutions; record the spread.' },
  index_settle_ms: { label: 'Index settle time', unit: 'ms', help: 'Delay after each index move before inspection.' },
  ir2_min_pulse_ms: { label: 'IR2 exit pulse — minimum', unit: 'ms', help: 'Shortest valid exit-sensor pulse.' },
  ir2_max_pulse_ms: { label: 'IR2 exit pulse — maximum', unit: 'ms', help: 'Longest valid exit-sensor pulse.' },
  exit_timeout_ms: { label: 'Exit timeout', unit: 'ms', help: 'Wait for an exit pulse before a no-exit timeout.' },
  max_empty_run: { label: 'Max consecutive empty pockets', unit: 'pockets', help: 'Starvation threshold.' },
  sort_pass_pulse_us: { label: 'Servo PASS position', unit: 'µs', help: 'Measured PWM pulse width for the PASS route.' },
  sort_reject_pulse_us: { label: 'Servo REJECT position', unit: 'µs', help: 'Measured PWM pulse width for the REJECT route.' },
  sort_safe_pulse_us: { label: 'Servo safe / idle position', unit: 'µs', help: 'Optional; only if the mechanics need one.' },
  sort_pwm_hz: { label: 'Servo PWM frequency', unit: 'Hz', help: 'Verify against the selected servo and board.' },
  sort_settle_ms: { label: 'Servo settle time', unit: 'ms', help: 'Measured delay before item release.' },
  sort_clear_ms: { label: 'Servo clear / hold time', unit: 'ms', help: 'Only if the geometry needs it.' },
}

const TEACH_STEPS = [
  '1. Home / steps per revolution (≥3 measurements, record spread)',
  '2. Index settle time', '3. IR1 empty vs present separation',
  '4. IR2 pulse range and exit timeout', '5. Feeler single vs double (REJECT only if safely divertible, approved)',
  '6. Servo PASS position (measured pulse)', '7. Servo REJECT position (measured pulse)',
  '8. Servo settle / clear timing', '9. Sorting validation with known samples',
  '10. Review evidence', '11. Save new immutable profile version',
]

/** Levels the existing save path writes as `true` (active-high); shown here, never edited. */
type LevelField = 'ir1_active_level' | 'feeler_active_level'

/** U3a grouping: every Teach step and every field appears exactly once, in order. */
const GROUPS: { id: string; title: string; steps: number[]; fields: NumField[]; levels?: { key: LevelField; label: string }[] }[] = [
  { id: 'motion', title: 'Motion', steps: [0, 1], fields: ['steps_per_rev', 'index_settle_ms'] },
  { id: 'sensors', title: 'Sensors', steps: [2, 3], fields: ['ir2_min_pulse_ms', 'ir2_max_pulse_ms', 'exit_timeout_ms', 'max_empty_run'],
    levels: [{ key: 'ir1_active_level', label: 'IR1 active level' }] },
  { id: 'feeler', title: 'Feeler', steps: [4], fields: [], levels: [{ key: 'feeler_active_level', label: 'Feeler active level' }] },
  { id: 'servo', title: 'Servo (Y-diverter)', steps: [5, 6, 7], fields: ['sort_pass_pulse_us', 'sort_reject_pulse_us', 'sort_safe_pulse_us', 'sort_pwm_hz', 'sort_settle_ms', 'sort_clear_ms'] },
  { id: 'validate', title: 'Validate & save', steps: [8, 9, 10], fields: [] },
]

const SORT_REQUIRED: NumField[] = ['sort_pass_pulse_us', 'sort_reject_pulse_us', 'sort_settle_ms']

/**
 * Display-only mirror of the server readiness rules (profile_readiness.py).
 * Values that fail keep the profile NOT READY; nothing here blocks saving or
 * changes what the server accepts.
 */
export function fieldIssues(values: Record<string, string>, sortEnabled: boolean): Partial<Record<NumField, string>> {
  const out: Partial<Record<NumField, string>> = {}
  const set = (f: NumField) => (values[f] ?? '') !== ''
  const n = (f: NumField) => Number(values[f])
  const positive = (f: NumField) => { if (set(f) && !(n(f) > 0)) out[f] = 'Must be greater than 0.' }
  positive('steps_per_rev')
  positive('exit_timeout_ms')
  if (set('max_empty_run') && !(n('max_empty_run') >= 1)) out.max_empty_run = 'Must be at least 1.'
  if (set('ir2_min_pulse_ms') && set('ir2_max_pulse_ms') && !(n('ir2_max_pulse_ms') > n('ir2_min_pulse_ms')))
    out.ir2_max_pulse_ms = 'Must be greater than the IR2 minimum (ir2_pulse_range).'
  if (sortEnabled) {
    SORT_REQUIRED.forEach(positive)
    if (set('sort_pass_pulse_us') && set('sort_reject_pulse_us') && n('sort_pass_pulse_us') === n('sort_reject_pulse_us') && !out.sort_reject_pulse_us)
      out.sort_reject_pulse_us = 'PASS and REJECT positions must differ (sort_positions_must_differ).'
  }
  return out
}

type FieldStatus = 'MEASURED' | 'NOT MEASURED' | 'UNSAVED'
const savedText = (v: unknown) => (typeof v === 'number' ? String(v) : '')
const fieldStatus = (input: string, saved: unknown): FieldStatus =>
  input !== savedText(saved) ? 'UNSAVED' : input === '' ? 'NOT MEASURED' : 'MEASURED'

const STATUS_CLS: Record<FieldStatus, string> = {
  MEASURED: 'bg-ok-soft text-ok',
  'NOT MEASURED': 'bg-sunken text-ink-2 ring-1 ring-inset ring-line-strong',
  UNSAVED: 'bg-warn-soft text-warn',
}
function StatusTag({ status }: { status: FieldStatus }) {
  return <span className={`inline-flex shrink-0 items-center rounded-control px-1.5 py-0.5 text-[11px] font-bold tracking-wide ${STATUS_CLS[status]}`}>{status}</span>
}

interface Props {
  product: Product | undefined
  pending: string | null
  runAction: (name: string, fn: () => Promise<unknown>) => Promise<void>
  onSaveProfile: (id: number, profile: Record<string, unknown>) => Promise<Product>
  onCommission: (id: number, technician: string, evidence: string, confirmed: boolean) => Promise<Product>
  /** U5: source of the connected device (display only), to separate simulator use from hardware measurement. */
  source?: string | null
}

const inputCls = 'block h-9 w-full rounded-control border bg-surface pl-2.5 text-body text-ink placeholder:text-ink-3'

/** Minimal Phase 2 commissioning (not the Phase 3 Teach wizard). */
export function Commissioning({ product, pending, runAction, onSaveProfile, onCommission, source }: Props) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [technician, setTechnician] = useState('')
  const [evidence, setEvidence] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [sortEnabled, setSortEnabled] = useState(false)

  useEffect(() => { setSortEnabled(Boolean(product?.profile.sort_enabled)) }, [product])
  useEffect(() => {
    const next: Record<string, string> = {}
    for (const f of NUM_FIELDS) {
      const v = product?.profile[f]
      next[f] = typeof v === 'number' ? String(v) : ''
    }
    setValues(next)
  }, [product])

  if (!product) return null
  const missing = product.readiness?.missing ?? []
  const sortMissing = product.sort_readiness?.missing ?? []
  const buildProfile = (): Record<string, unknown> => {
    const profile: Record<string, unknown> = { ...product.profile }
    for (const f of NUM_FIELDS) profile[f] = values[f] === '' ? null : Number(values[f])
    profile.ir1_active_level = true
    profile.feeler_active_level = true
    profile.sort_enabled = sortEnabled
    profile.sorter_type = 'Y_DIVERTER'
    profile.sort_calibration_status = sortMissing.length === 0 && sortEnabled ? 'MEASURED' : 'NOT_MEASURED'
    return profile
  }
  const sortStatus = product.sort_readiness?.status ?? 'NOT_MEASURED'
  const summary = `${product.calibration_status} · Sorting ${sortStatus} · ${missing.length} motion/sensor + ${sortMissing.length} servo items missing`
  const issues = fieldIssues(values, sortEnabled)
  const statusOf = (f: NumField) => fieldStatus(values[f] ?? '', product.profile[f])
  const unsaved = NUM_FIELDS.filter((f) => statusOf(f) === 'UNSAVED').length + (sortEnabled !== Boolean(product.profile.sort_enabled) ? 1 : 0)
  const measuredIn = (fields: NumField[]) => fields.filter((f) => typeof product.profile[f] === 'number').length
  const v = product.profile_version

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
        <p id={`cm-${f}-help`} className="mt-1 text-meta text-ink-2">Unit: {meta.unit}. {meta.help}</p>
        {issue && <p id={`cm-${f}-issue`} className="mt-0.5 text-meta font-semibold text-bad">{issue}</p>}
      </div>
    )
  }

  return (
    <Disclosure className="mt-6" title="Teach wizard / commissioning" icon={Settings2} summary={summary}>
      <section aria-label="Hardware commissioning">
        <p className="text-helper text-ink-2">
          Enter only values measured on the real machine. Unset fields show NOT MEASURED.
          Simulator measurements cannot mark a physical profile READY.
          Status: <strong className="text-ink">{product.calibration_status}</strong> · Sorting: <strong className="text-ink">{sortStatus}</strong>
          {missing.length > 0 && <> · Missing motion/sensor: {missing.join(', ')}</>}
          {sortMissing.length > 0 && <> · Missing servo: {sortMissing.join(', ')}</>}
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

        <nav aria-label="Commissioning sections" className="mt-4 flex flex-wrap gap-2 text-helper">
          {GROUPS.map((g) => (
            <a key={g.id} href={`#cm-group-${g.id}`} className="inline-flex items-center gap-1.5 rounded-control border border-line bg-surface px-2.5 py-1 font-medium text-ink hover:bg-sunken">
              {g.title}
              {g.fields.length > 0 && <span className="font-normal text-ink-2 tabular-nums">{measuredIn(g.fields)}/{g.fields.length}</span>}
            </a>
          ))}
        </nav>
        <p className="mt-2 text-meta text-ink-2">MEASURED = a value saved in profile v{v}; it is the technician's entry and the software cannot verify it physically. UNSAVED = changed here, not saved yet.</p>

        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          {GROUPS.map((g) => (
            <fieldset key={g.id} id={`cm-group-${g.id}`} className={`min-w-0 scroll-mt-4 rounded-panel border border-line p-4 ${g.id === 'servo' || g.id === 'validate' ? 'lg:col-span-2' : ''}`}>
              <legend className="px-1 text-card font-semibold text-ink">{g.title}</legend>
              {g.fields.length > 0 && <p className="mb-2 text-meta text-ink-2 tabular-nums">{measuredIn(g.fields)} of {g.fields.length} values measured in v{v}</p>}
              <ol className="space-y-0.5 text-helper text-ink-2">
                {g.steps.map((i) => <li key={i}><span className="tabular-nums text-ink-3">{i + 1}.</span> {TEACH_STEPS[i].replace(/^\d+\.\s*/, '')}</li>)}
              </ol>
              {g.levels?.map((l) => {
                const saved = product.profile[l.key]
                return (
                  <div key={l.key} className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-control bg-sunken px-3 py-2 text-helper">
                    <span className="text-ink">{l.label} <span className="font-mono text-[11px] text-ink-3">{l.key}</span></span>
                    <span className="flex items-center gap-2 text-ink-2">
                      {saved == null ? 'Saved as active-high (true) with the values' : `Saved: ${String(saved)}`}
                      <StatusTag status={saved == null ? 'NOT MEASURED' : 'MEASURED'} />
                    </span>
                  </div>
                )
              })}
              {g.id === 'servo' && (
                <label className="mt-3 flex items-start gap-2 text-helper text-ink">
                  <input type="checkbox" className="mt-0.5 size-4" checked={sortEnabled} onChange={(e) => setSortEnabled(e.target.checked)} />
                  Automatic sorting enabled (Y-diverter) — hardware sorting stays blocked until servo PASS/REJECT pulses and settle time are measured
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
                    <p>Mark READY is checked by the server on the saved version: a connected hardware device (never the simulator), technician, evidence, this confirmation, and every motion/sensor value measured and valid. Save first.</p>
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
      {row('Sorting (servo)', s?.ready, s?.status, s?.missing, s?.invalid)}
    </dl>
  )
}
