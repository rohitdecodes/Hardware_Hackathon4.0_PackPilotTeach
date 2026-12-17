import { useEffect, useState } from 'react'
import type { Product } from '../../types/api'

const NUM_FIELDS = [
  'steps_per_rev', 'index_settle_ms', 'ir2_min_pulse_ms',
  'ir2_max_pulse_ms', 'exit_timeout_ms', 'max_empty_run',
] as const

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
  const buildProfile = (): Record<string, unknown> => {
    const profile: Record<string, unknown> = { ...product.profile }
    for (const f of NUM_FIELDS) profile[f] = values[f] === '' ? null : Number(values[f])
    profile.ir1_active_level = true
    profile.feeler_active_level = true
    return profile
  }

  return (
    <section className="mt-5 rounded bg-white p-5 shadow-sm" aria-label="Hardware commissioning">
      <h2 className="font-bold">Hardware commissioning (minimal, Phase 2)</h2>
      <p className="mt-1 text-sm text-slate-600">
        Enter only values measured on the real machine. Unset fields show NOT MEASURED.
        Status: <strong>{product.calibration_status}</strong>
        {missing.length > 0 && <> · Missing: {missing.join(', ')}</>}
      </p>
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
