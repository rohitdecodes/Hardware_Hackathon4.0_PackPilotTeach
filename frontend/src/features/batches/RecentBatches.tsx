import { useEffect, useState } from 'react'
import type { Batch, BatchEvents } from '../../types/api'
import { api } from '../../services/api'
import { StatusBadge } from '../../components/StatusBadge'
import { pocketLabel } from '../../lib/pocket'

export function RecentBatches({ batches }: { batches: Batch[] }) {
  const [detail, setDetail] = useState<BatchEvents | null>(null)
  const [error, setError] = useState('')
  const [sourceFilter, setSourceFilter] = useState('')
  const [executionFilter, setExecutionFilter] = useState('')
  const [qualityFilter, setQualityFilter] = useState('')
  const [analytics, setAnalytics] = useState<Record<string, unknown> | null>(null)
  useEffect(() => { void api.analytics().then(setAnalytics).catch(() => setAnalytics(null)) }, [])
  const shown = batches.filter((b) => (!sourceFilter || b.source === sourceFilter)
    && (!executionFilter || (b.execution_status ?? '') === executionFilter)
    && (!qualityFilter || (b.quality_status ?? '') === qualityFilter))

  const open = async (id: number) => {
    try { setDetail(await api.batchEvents(id)) } catch (e) { setError(e instanceof Error ? e.message : 'failed') }
  }

  return (
    <div>
      <h1 className="text-2xl font-bold">Recent Batches</h1>
      {analytics && (
        <p className="mt-2 rounded bg-white p-3 text-sm shadow-sm" aria-label="Analytics summary">
          Analytics (persisted records only): inspected {String(analytics.inspected)} · exits {String(analytics.exits)} ·
          PASS {String(analytics.pass_count)} · REJECT {String(analytics.reject_count)} ·
          yield {(Number(analytics.yield) * 100).toFixed(1)}% · reject rate {(Number(analytics.reject_rate) * 100).toFixed(1)}% ·
          faults {String(analytics.fault_count)} · reject reasons {JSON.stringify(analytics.reject_reasons)}
        </p>
      )}
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2 text-sm" aria-label="Batch filters">
        <select aria-label="Source filter" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="rounded border px-2 py-1"><option value="">All sources</option><option value="simulator">SIMULATOR</option><option value="hardware">HARDWARE</option></select>
        <select aria-label="Execution filter" value={executionFilter} onChange={(e) => setExecutionFilter(e.target.value)} className="rounded border px-2 py-1"><option value="">All execution</option>{['COMPLETED', 'FAULTED', 'ABORTED', 'UNRESOLVED'].map((s) => <option key={s} value={s}>{s}</option>)}</select>
        <select aria-label="Quality filter" value={qualityFilter} onChange={(e) => setQualityFilter(e.target.value)} className="rounded border px-2 py-1"><option value="">All quality</option>{['ALL_PASS', 'REJECTS_PRESENT', 'NOT_EVALUATED'].map((s) => <option key={s} value={s}>{s}</option>)}</select>
      </div>
      {shown.length === 0 ? (
        <p className="mt-4 rounded bg-white p-5 text-slate-500 shadow-sm">No batches yet. Batches appear here once created in Run Batch.</p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b bg-slate-50">
              <th className="p-3">Lot</th><th className="p-3">Target</th><th className="p-3">Inspected</th>
              <th className="p-3">Exits</th><th className="p-3">PASS</th><th className="p-3">REJECT</th><th className="p-3">Execution</th><th className="p-3">Quality</th><th className="p-3">Result</th><th className="p-3">Source</th><th className="p-3">Scenario</th>
            </tr></thead>
            <tbody>
              {shown.map((b) => (
                <tr key={b.id} className="border-b hover:bg-slate-50">
                  <td className="p-3"><button type="button" className="font-semibold text-teal-800 underline" onClick={() => void open(b.id)}>{b.lot_number}</button></td>
                  <td className="p-3">{b.target}</td><td className="p-3">{b.inspected_count}</td><td className="p-3">{b.exit_count}</td>
                  <td className="p-3">{b.pass_count ?? 'NOT_RECORDED'}</td><td className="p-3">{b.reject_count ?? 'NOT_RECORDED'}</td>
                  <td className="p-3">{b.execution_status ?? 'NOT_RECORDED'}</td><td className="p-3">{b.quality_status ?? 'NOT_EVALUATED'}</td>
                  <td className="p-3"><StatusBadge value={b.result} /></td>
                  <td className="p-3 font-bold text-amber-700">{b.source.toUpperCase()}</td><td className="p-3">{b.scenario}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {detail && (
        <section aria-label="Batch detail" className="mt-5 rounded bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="font-bold">{detail.batch.lot_number} — timeline ({detail.batch.source.toUpperCase()})</h2>
            <button type="button" onClick={() => setDetail(null)} className="rounded bg-slate-700 px-3 py-1 text-white">Close</button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            {(['batch', 'items', 'faults'] as const).map((kind) => (
              <button key={kind} type="button" className="rounded bg-slate-200 px-3 py-1 font-semibold"
                onClick={() => void (async () => {
                  const text = await api.exportText(detail.batch.id, kind)
                  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
                  const a = document.createElement('a'); a.href = url; a.download = `${kind}.csv`; a.click(); URL.revokeObjectURL(url)
                })()}>CSV {kind}</button>
            ))}
            <button type="button" className="rounded bg-teal-700 px-3 py-1 font-semibold text-white"
              onClick={() => void (async () => {
                const text = await api.certificate(detail.batch.id)
                const w = window.open('', '_blank'); if (w) { w.document.write(text); w.document.close() }
              })()}>Printable certificate</button>
          </div>
          <ul className="mt-3 space-y-1 text-sm">
            {detail.device_events.map((e) => <li key={e.id}>{e.device_seq}. {e.event_type}</li>)}
          </ul>
          {(detail.item_cycles?.length ?? 0) > 0 && (
            <table className="mt-3 w-full text-left text-sm" aria-label="Item timeline">
              <thead><tr><th className="p-2">Item</th><th className="p-2">Pocket</th><th className="p-2">Classification</th><th className="p-2">Reason</th><th className="p-2">Route commanded</th><th className="p-2">Exit</th><th className="p-2">Destination</th></tr></thead>
              <tbody>{detail.item_cycles!.map((c) => <tr key={c.item_seq} className="border-t"><td className="p-2">#{c.item_seq}</td><td className="p-2">{pocketLabel(c.pocket)}</td><td className="p-2">{c.classification ?? 'NOT_RECORDED'}</td><td className="p-2">{c.classification_reason ?? '—'}</td><td className="p-2">{c.route ?? '—'}</td><td className="p-2">{c.exit_detected ? 'exit detected' : 'no exit'}</td><td className="p-2">{c.destination_confirmed ? 'confirmed' : 'not confirmed (no downstream sensor)'}</td></tr>)}</tbody>
            </table>
          )}
          {detail.fault_events.length > 0 && (
            <div className="mt-3 text-red-800"><p><strong>Faults:</strong> {detail.fault_events.map((f) => f.code).join(', ')}</p>
            <p>Safe recovery: isolate power before reaching into the mechanism; reconcile any pending item, re-home/purge as required. No automatic resume after fault or disconnect.</p></div>
          )}
        </section>
      )}
    </div>
  )
}
