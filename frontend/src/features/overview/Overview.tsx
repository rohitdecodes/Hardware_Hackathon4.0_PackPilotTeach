import type { Batch, Product, Snapshot } from '../../types/api'
import { StatusBadge } from '../../components/StatusBadge'

interface Props {
  snapshot: Snapshot | null
  backendOk: boolean
  products: Product[]
  summary: { total: number; pass: number; reject: number; last_batch: Batch | null } | null
  onGoRun: () => void
}

export function Overview({ snapshot, backendOk, products, summary, onGoRun }: Props) {
  const profile = products[0]
  const batch = snapshot?.batch
  return (
    <div>
      <h1 className="text-2xl font-bold">Overview</h1>
      {(batch?.result === 'FAULT' || batch?.result === 'PAUSED') && (
        <div role="alert" className="mt-4 rounded border border-red-600 bg-red-50 p-4 text-red-900">
          <strong>Operator action required:</strong> {batch.reject_reason ?? 'fault'} — do not auto-resume.
          For feeler/jam faults, stop/power off the machine before clearing (simulated instruction in Phase 1).
        </div>
      )}
      {snapshot?.state === 'GATE_CLOSE_REQUIRED' && (
        <div role="alert" className="mt-4 rounded border border-amber-600 bg-amber-50 p-4 text-amber-900">
          <strong>Gate close required:</strong> physically close the hopper slide gate, then confirm in Run Batch.
        </div>
      )}
      <section className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Summary">
        <Card label="Backend" value={backendOk ? 'Connected' : 'Unavailable'} />
        <Card label="Simulator" value={snapshot?.connected ? 'Connected · SIMULATOR' : 'Disconnected'} />
        <div className="rounded bg-white p-4 shadow-sm">
          <p className="text-xs uppercase text-slate-500">Machine state</p>
          <p className="mt-2"><StatusBadge value={snapshot?.state ?? 'DISCONNECTED'} /></p>
        </div>
        <Card label="Active profile" value={profile ? `${profile.name} — SIMULATION ONLY` : '—'} />
        <Card label="Completed / Pass / Reject" value={summary ? `${summary.total} / ${summary.pass} / ${summary.reject}` : '—'} />
        <Card label="Last batch" value={summary?.last_batch ? `${summary.last_batch.lot_number}: ${summary.last_batch.result} (SIMULATOR)` : 'No batches yet'} />
      </section>
      <button type="button" onClick={onGoRun} className="mt-6 rounded bg-teal-700 px-5 py-2.5 font-semibold text-white hover:bg-teal-800">
        Open Run Batch
      </button>
    </div>
  )
}

function Card({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded bg-white p-4 shadow-sm">
      <p className="text-xs uppercase text-slate-500">{label}</p>
      <p className="mt-1 font-semibold">{value}</p>
    </div>
  )
}
