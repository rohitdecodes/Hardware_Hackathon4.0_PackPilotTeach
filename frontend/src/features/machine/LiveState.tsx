import type { Snapshot } from '../../types/api'
import { StatusBadge } from '../../components/StatusBadge'

interface Props {
  snapshot: Snapshot | null
  events: { event_type: string; payload: Record<string, unknown> }[]
}

export function LiveState({ snapshot, events }: Props) {
  const pockets = Array.from({ length: 8 }, (_, i) => i)
  return (
    <div>
      <h1 className="text-2xl font-bold">Live State</h1>
      <p className="mt-1 text-sm text-slate-600">Simulated telemetry — labels are simulated, not physical sensor readings.</p>
      <div className="mt-4 flex items-center gap-3">
        <StatusBadge value={snapshot?.state ?? 'DISCONNECTED'} />
        <span className="text-sm">Current pocket: {snapshot?.pocket ?? '—'} · In flight: {snapshot?.in_flight ?? 0}</span>
      </div>
      <section aria-label="Pocket wheel (simulated)" className="mt-5 flex flex-wrap gap-2">
        {pockets.map((p) => (
          <div key={p} className={`flex h-16 w-16 items-center justify-center rounded-full border-2 font-bold ${snapshot?.pocket === p ? 'border-teal-700 bg-teal-100' : 'border-slate-300 bg-white'}`}>
            P{p}
          </div>
        ))}
      </section>
      <section aria-label="Simulated sensors" className="mt-5 grid gap-3 sm:grid-cols-4">
        {['IR1 (inspect, simulated)', 'IR2 (exit, simulated)', 'Home switch (simulated)', 'Feeler (simulated)'].map((s) => (
          <div key={s} className="rounded bg-white p-3 text-sm shadow-sm">{s}: <strong>{snapshot?.connected ? 'see event feed' : 'unknown'}</strong></div>
        ))}
      </section>
      <section aria-label="Event feed" className="mt-5 rounded bg-white p-4 shadow-sm">
        <h2 className="font-bold">Recent events (SIMULATOR)</h2>
        {events.length === 0 ? <p className="mt-2 text-sm text-slate-500">No events yet. Connect the simulator to begin.</p> : (
          <ul className="mt-2 space-y-1 text-sm">
            {events.slice(-20).reverse().map((e, i) => (
              <li key={i} className="border-b border-slate-100 py-1"><strong>{e.event_type}</strong> <span className="text-slate-500">{JSON.stringify(e.payload)}</span></li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
