import { useState } from 'react'
import type { Batch, BatchEvents } from '../../types/api'
import { api } from '../../services/api'
import { StatusBadge } from '../../components/StatusBadge'

export function RecentBatches({ batches }: { batches: Batch[] }) {
  const [detail, setDetail] = useState<BatchEvents | null>(null)
  const [error, setError] = useState('')

  const open = async (id: number) => {
    try { setDetail(await api.batchEvents(id)) } catch (e) { setError(e instanceof Error ? e.message : 'failed') }
  }

  return (
    <div>
      <h1 className="text-2xl font-bold">Recent Batches</h1>
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
      {batches.length === 0 ? (
        <p className="mt-4 rounded bg-white p-5 text-slate-500 shadow-sm">No batches yet. Run a simulated batch to see it here.</p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b bg-slate-50">
              <th className="p-3">Lot</th><th className="p-3">Target</th><th className="p-3">Inspected</th>
              <th className="p-3">Exits</th><th className="p-3">Result</th><th className="p-3">Source</th><th className="p-3">Scenario</th>
            </tr></thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id} className="border-b hover:bg-slate-50">
                  <td className="p-3"><button type="button" className="font-semibold text-teal-800 underline" onClick={() => void open(b.id)}>{b.lot_number}</button></td>
                  <td className="p-3">{b.target}</td><td className="p-3">{b.inspected_count}</td><td className="p-3">{b.exit_count}</td>
                  <td className="p-3"><StatusBadge value={b.result} /></td>
                  <td className="p-3 font-bold text-amber-700">SIMULATOR</td><td className="p-3">{b.scenario}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {detail && (
        <section aria-label="Batch detail" className="mt-5 rounded bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="font-bold">{detail.batch.lot_number} — timeline (SIMULATOR)</h2>
            <button type="button" onClick={() => setDetail(null)} className="rounded bg-slate-700 px-3 py-1 text-white">Close</button>
          </div>
          <ul className="mt-3 space-y-1 text-sm">
            {detail.device_events.map((e) => <li key={e.id}>{e.device_seq}. {e.event_type}</li>)}
          </ul>
          {detail.fault_events.length > 0 && (
            <p className="mt-3 text-red-800"><strong>Faults:</strong> {detail.fault_events.map((f) => f.code).join(', ')}</p>
          )}
        </section>
      )}
    </div>
  )
}
