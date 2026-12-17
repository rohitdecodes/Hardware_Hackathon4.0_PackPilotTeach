import { useEffect, useState } from 'react'
import type { Product } from '../../types/api'

const NUM_FIELDS = [
  'steps_per_rev', 'index_settle_ms', 'ir2_min_pulse_ms',
  'ir2_max_pulse_ms', 'exit_timeout_ms', 'max_empty_run',
  'sort_pass_pulse_us', 'sort_reject_pulse_us', 'sort_safe_pulse_us',
  'sort_pwm_hz', 'sort_settle_ms', 'sort_clear_ms',
] as const

const TEACH_STEPS = [
  '1. Home / steps per revolution (≥3 measurements, record spread)',
  '2. Index settle time', '3. IR1 empty vs present separation',
  '4. IR2 pulse range and exit timeout', '5. Feeler single vs double (REJECT only if safely divertible, approved)',
  '6. Servo PASS position (measured pulse)', '7. Servo REJECT position (measured pulse)',
  '8. Servo settle / clear timing', '9. Sorting validation with known samples',
  '10. Review evidence', '11. Save new immutable profile version',
]

interface Props {
  product: Product | undefined
  pending: string | null
  runAction: (name: string, fn: () => Promise<unknown>) => Promise<void>
  onSaveProfile: (id: number, profile: Record<string, unknown>) => Promise<Product>
  onCommission: (id: number, technician: string, evidence: string, confirmed: boolean) => Promise<Product>
}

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

  return (
    <section className="mt-5 rounded bg-white p-5 shadow-sm" aria-label="Hardware commissioning">
      <h2 className="font-bold">Teach wizard / commissioning</h2>
      <p className="mt-1 text-sm text-slate-600">
        Enter only values measured on the real machine. Unset fields show NOT MEASURED.
        Simulator measurements cannot mark a physical profile READY.
        Status: <strong>{product.calibration_status}</strong> · Sorting: <strong>{product.sort_readiness?.status ?? 'NOT_MEASURED'}</strong>
        {missing.length > 0 && <> · Missing motion/sensor: {missing.join(', ')}</>}
        {sortMissing.length > 0 && <> · Missing servo: {sortMissing.join(', ')}</>}
      </p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-700">
        {TEACH_STEPS.map((s) => <li key={s}>{s.replace(/^\d+\.\s*/, '')}</li>)}
      </ol>
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={sortEnabled} onChange={(e) => setSortEnabled(e.target.checked)} />
        Automatic sorting enabled (Y-diverter) — hardware sorting stays blocked until servo PASS/REJECT pulses and settle time are measured
      </label>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {NUM_FIELDS.map((f) => (
          <label key={f} className="block text-sm">{f}
            <input aria-label={f} type="number" value={values[f] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [f]: e.target.value }))}
              placeholder="NOT MEASURED"
              className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5" />
          </label>
        ))}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">Technician
          <input aria-label="Technician" value={technician} onChange={(e) => setTechnician(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5" />
        </label>
        <label className="block text-sm">Calibration evidence / bench log reference
          <input aria-label="Calibration evidence" value={evidence} onChange={(e) => setEvidence(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5" />
        </label>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        I confirm these values were measured on the actual machine
      </label>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={pending !== null}
          onClick={() => void runAction('save-profile', async () => { await onSaveProfile(product.id, buildProfile()) })}
          className="rounded bg-slate-800 px-3 py-1.5 font-semibold text-white disabled:opacity-40">Save measured values</button>
        <button type="button" disabled={pending !== null || !confirmed}
          onClick={() => void runAction('commission', async () => { await onCommission(product.id, technician, evidence, confirmed) })}
          className="rounded bg-teal-700 px-3 py-1.5 font-semibold text-white disabled:opacity-40">Mark READY (commission)</button>
      </div>
    </section>
  )
}
