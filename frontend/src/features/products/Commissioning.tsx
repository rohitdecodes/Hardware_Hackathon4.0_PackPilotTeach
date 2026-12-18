import { useEffect, useState } from 'react'
import { Settings2 } from 'lucide-react'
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

const TEACH_STEPS = [
  '1. Home / steps per revolution (≥3 measurements, record spread)',
  '2. Index settle time', '3. IR1 empty vs present separation',
  '4. IR2 pulse range and exit timeout', '5. Feeler single vs double (REJECT only if safely divertible, approved)',
  '6. Servo PASS position (measured pulse)', '7. Servo REJECT position (measured pulse)',
  '8. Servo settle / clear timing', '9. Sorting validation with known samples',
  '10. Review evidence', '11. Save new immutable profile version',
]

/** U3a grouping only: every Teach step and every field appears exactly once, in order. */
const GROUPS: { title: string; steps: number[]; fields: NumField[] }[] = [
  { title: 'Motion', steps: [0, 1], fields: ['steps_per_rev', 'index_settle_ms'] },
  { title: 'Sensors', steps: [2, 3], fields: ['ir2_min_pulse_ms', 'ir2_max_pulse_ms', 'exit_timeout_ms', 'max_empty_run'] },
  { title: 'Feeler', steps: [4], fields: [] },
  { title: 'Servo (Y-diverter)', steps: [5, 6, 7], fields: ['sort_pass_pulse_us', 'sort_reject_pulse_us', 'sort_safe_pulse_us', 'sort_pwm_hz', 'sort_settle_ms', 'sort_clear_ms'] },
  { title: 'Validate & save', steps: [8, 9, 10], fields: [] },
]

interface Props {
  product: Product | undefined
  pending: string | null
  runAction: (name: string, fn: () => Promise<unknown>) => Promise<void>
  onSaveProfile: (id: number, profile: Record<string, unknown>) => Promise<Product>
  onCommission: (id: number, technician: string, evidence: string, confirmed: boolean) => Promise<Product>
}

const inputCls = 'mt-1 block h-9 w-full rounded-control border border-line-input bg-surface px-2.5 text-body text-ink placeholder:text-ink-3'

/** Minimal Phase 2 commissioning (not the Phase 3 Teach wizard). */
export function Commissioning({ product, pending, runAction, onSaveProfile, onCommission }: Props) {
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

  const field = (f: NumField) => (
    <label key={f} className="block text-helper font-medium text-ink-2">{f}
      <input aria-label={f} type="number" value={values[f] ?? ''}
        onChange={(e) => setValues((v) => ({ ...v, [f]: e.target.value }))}
        placeholder="NOT MEASURED" className={inputCls} />
    </label>
  )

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

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {GROUPS.map((g) => (
            <fieldset key={g.title} className={`rounded-panel border border-line p-4 ${g.title.startsWith('Servo') || g.title.startsWith('Validate') ? 'lg:col-span-2' : ''}`}>
              <legend className="px-1 text-card font-semibold text-ink">{g.title}</legend>
              <ol className="space-y-0.5 text-helper text-ink-2">
                {g.steps.map((i) => <li key={i}><span className="tabular-nums text-ink-3">{i + 1}.</span> {TEACH_STEPS[i].replace(/^\d+\.\s*/, '')}</li>)}
              </ol>
              {g.title.startsWith('Servo') && (
                <label className="mt-3 flex items-start gap-2 text-helper text-ink">
                  <input type="checkbox" className="mt-0.5 size-4" checked={sortEnabled} onChange={(e) => setSortEnabled(e.target.checked)} />
                  Automatic sorting enabled (Y-diverter) — hardware sorting stays blocked until servo PASS/REJECT pulses and settle time are measured
                </label>
              )}
              {g.fields.length > 0 && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{g.fields.map(field)}</div>
              )}
              {g.title.startsWith('Validate') && (
                <>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="block text-helper font-medium text-ink-2">Technician
                      <input aria-label="Technician" value={technician} onChange={(e) => setTechnician(e.target.value)} className={inputCls} />
                    </label>
                    <label className="block text-helper font-medium text-ink-2">Calibration evidence / bench log reference
                      <input aria-label="Calibration evidence" value={evidence} onChange={(e) => setEvidence(e.target.value)} className={inputCls} />
                    </label>
                  </div>
                  <label className="mt-3 flex items-center gap-2 text-helper text-ink">
                    <input type="checkbox" className="size-4" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                    I confirm these values were measured on the actual machine
                  </label>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button variant="dark" disabled={pending !== null}
                      onClick={() => void runAction('save-profile', async () => { await onSaveProfile(product.id, buildProfile()) })}>Save measured values</Button>
                    <Button variant="primary" disabled={pending !== null || !confirmed}
                      onClick={() => void runAction('commission', async () => { await onCommission(product.id, technician, evidence, confirmed) })}>Mark READY (commission)</Button>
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
