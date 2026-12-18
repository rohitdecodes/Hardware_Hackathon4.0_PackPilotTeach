import type { Snapshot } from '../../types/api'
import { StatusBadge } from '../../components/StatusBadge'
import { POCKET_COUNT, pocketLabel } from '../../lib/pocket'

interface Props {
  snapshot: Snapshot | null
  events: { event_type: string; payload: Record<string, unknown> }[]
}

export function LiveState({ snapshot, events }: Props) {
  const pockets = Array.from({ length: POCKET_COUNT }, (_, i) => i)
  return (
    <div>
      <h1 className="text-2xl font-bold">Live State</h1>
      <p className="mt-1 text-sm text-slate-600">{snapshot?.source === 'hardware' ? 'Device-reported telemetry — raw diagnostics are non-authoritative for counts.' : 'Simulated telemetry — labels are simulated, not physical sensor readings.'}</p>
      <div className="mt-4 flex items-center gap-3">
        <StatusBadge value={snapshot?.state ?? 'DISCONNECTED'} />
        <span className="text-sm">Current pocket: {pocketLabel(snapshot?.pocket)} · In flight: {snapshot?.in_flight ?? 0}</span>
      </div>
      <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-3">
        <div>Device ID: <strong>{snapshot?.device_id ?? 'unknown'}</strong></div>
        <div>Firmware: <strong>{snapshot?.fw ?? '—'}</strong></div>
        <div>Protocol: <strong>{snapshot?.protocol_version ?? '—'}</strong> · Heartbeat: <strong>{snapshot?.heartbeat_healthy == null ? 'n/a' : snapshot.heartbeat_healthy ? 'OK' : 'STALE'}</strong></div>
        <div>Port: <strong>{snapshot?.port ?? '—'}</strong></div>
        <div>Source: <strong>{(snapshot?.source ?? 'simulator').toUpperCase()}</strong></div>
        <div>State age: <strong>{snapshot?.connected ? 'live' : 'stale / disconnected'}</strong></div>
      </dl>
      <section aria-label="Pocket wheel" className="mt-5 flex flex-wrap gap-2">
        {pockets.map((p) => {
          const item = [...(snapshot?.items ?? [])].reverse().find((i) => i.pocket === p)
          return (
            <div key={p} className={`flex h-20 w-20 flex-col items-center justify-center rounded-full border-2 text-center font-bold ${snapshot?.pocket === p ? 'border-teal-700 bg-teal-100' : 'border-slate-300 bg-white'}`}>
              <span>{pocketLabel(p)}</span>
              {item && <span className="text-[10px] font-semibold">{item.classification ?? 'inspected'} · {item.route ?? 'no route'} · {item.exit_detected ? 'exited' : 'pending'}</span>}
            </div>
          )
        })}
      </section>
      <section aria-label="Sorting diagnostics" className="mt-5 rounded bg-white p-4 shadow-sm text-sm">
        <h2 className="font-bold">Sorting / diagnostics ({(snapshot?.source ?? 'simulator').toUpperCase()})</h2>
        <p className="mt-2">PASS routes: <strong>{snapshot?.pass_count ?? 0}</strong> · REJECT routes: <strong>{snapshot?.reject_count ?? 0}</strong> · Unknown: <strong>{snapshot?.unknown_count ?? 0}</strong> · Capabilities: <strong>{(snapshot?.capabilities ?? []).join(', ') || '—'}</strong></p>
        <p>Servo route commanded/settled is device-reported state, not physical position feedback. Destination is confirmed only with a downstream sensor.</p>
        <p>IR1, IR2, home and feeler states are reported via the event feed / SENSOR_RAW events below; stale telemetry is shown when disconnected.</p>
      </section>
      <section aria-label="Simulated sensors" className="mt-5 grid gap-3 sm:grid-cols-4">
        {['IR1 (inspect, simulated)', 'IR2 (exit, simulated)', 'Home switch (simulated)', 'Feeler (simulated)'].map((s) => (
          <div key={s} className="rounded bg-white p-3 text-sm shadow-sm">{s}: <strong>{snapshot?.connected ? 'see event feed' : 'unknown'}</strong></div>
        ))}
      </section>
      <section aria-label="Event feed" className="mt-5 rounded bg-white p-4 shadow-sm">
        <h2 className="font-bold">Recent events ({(snapshot?.source ?? 'simulator').toUpperCase()})</h2>
        {events.length === 0 ? <p className="mt-2 text-sm text-slate-500">No events yet. Connect a device to begin.</p> : (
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
