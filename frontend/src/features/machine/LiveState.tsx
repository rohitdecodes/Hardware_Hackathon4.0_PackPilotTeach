import { useMemo, useState } from 'react'
import { Activity, Info, WifiOff } from 'lucide-react'
import type { Snapshot } from '../../types/api'
import { StatusBadge } from '../../components/StatusBadge'
import { EmptyState, PageHeader, Panel } from '../../components/ui/Panel'
import { ContextChip } from '../../components/ui/ContextChip'
import { Callout } from '../../components/ui/Callout'
import { Disclosure } from '../../components/ui/Disclosure'
import { KeyValueGrid, NOT_REPORTED } from '../../components/ui/KeyValueGrid'
import { Metric, StatGroup } from '../../components/ui/Metric'
import { ProgressBar } from '../../components/ui/ProgressBar'
import { pocketLabel } from '../../lib/pocket'
import { KIND_LABEL, pocketStates, type PocketState } from '../../lib/pocketCycles'
import { reasonLabel, servoStateLabel } from '../../lib/labels'
import { deviceUptime, eventLabel, eventSummary } from '../../lib/eventSummary'
import { breakable, PocketList, PocketWheel, WheelLegend, type WheelMode } from './PocketWheel'
import { liveDeviceItems } from '../../lib/batchItems'

type DeviceEvent = { event_type: string; payload: Record<string, unknown> }

interface Props {
  snapshot: Snapshot | null
  events: DeviceEvent[]
  /** Turn the device's diagnostic sensor stream on/off (hardware). */
  onDiag?: (on: boolean) => void
  pending?: string | null
}

/** SENSOR_RAW fields: `<key>_level` is the raw pin (HIGH/LOW); `<key>` is "active" under the applied profile. */
const SENSORS = [['ir1', 'IR1 (inspect)'], ['ir2', 'IR2 (exit)'], ['home', 'Home switch'], ['feeler', 'Feeler']] as const

const latest = (events: DeviceEvent[], type: string) => [...events].reverse().find((e) => e.event_type === type)

export function LiveState({ snapshot, events, onDiag, pending = null }: Props) {
  const connected = Boolean(snapshot?.connected)
  const mode: WheelMode = !connected ? 'offline' : snapshot?.heartbeat_healthy === false ? 'stale' : 'live'
  // U3a: a CREATED batch has not started; the device's items still belong to the previous batch.
  const items = useMemo(() => liveDeviceItems(snapshot), [snapshot])
  const states = useMemo(() => pocketStates(items), [items])
  const [selected, setSelected] = useState<number | null>(null)
  const current = connected ? (snapshot?.pocket ?? null) : null
  const state = snapshot?.state ?? 'DISCONNECTED'
  const batch = snapshot?.batch ?? null
  // Sensor values are shown only when the device actually sent SENSOR_RAW; never inferred.
  // Hardware: the latest sample with its age comes in the snapshot; simulator: the event stream.
  const sample = snapshot?.sensors ?? null
  const lastRaw = sample ? { event_type: 'SENSOR_RAW', payload: sample as unknown as Record<string, unknown> } : latest(events, 'SENSOR_RAW')
  const lastHb = snapshot?.heartbeat ? { event_type: 'HB', payload: snapshot.heartbeat as Record<string, unknown> } : latest(events, 'HB')
  const diagAllowed = snapshot?.interlocks?.diag?.allowed ?? false
  const hasItems = states.some((s) => s.latest)

  const centre = (
    <>
      <span className="text-meta text-ink-2">Machine state</span>
      <span className="mt-0.5 text-[13px] leading-tight font-bold text-ink [overflow-wrap:anywhere]">{breakable(state)}</span>
      {batch && connected && (
        <span className="mt-1 text-meta text-ink-2 tabular-nums">Inspected {snapshot!.inspected} / {batch.target}</span>
      )}
    </>
  )

  return (
    <div>
      <PageHeader title="Live State"
        description="Device-reported machine state. Diagnostics are non-authoritative for batch counts."
        context={<>
          <ContextChip label="State"><StatusBadge value={state} /></ContextChip>
          {connected && <ContextChip label="Current pocket">{pocketLabel(snapshot?.pocket)}</ContextChip>}
          {batch && <ContextChip label="Batch"><span className="font-mono">{batch.lot_number}</span></ContextChip>}
        </>} />

      {!connected && (
        <Callout tone="neutral" icon={WifiOff} className="mb-6">
          No device connected. {hasItems ? 'Pocket results below are the last reported before disconnect; no position is shown.' : 'Connect a device to see live state.'}
        </Callout>
      )}
      {mode === 'stale' && (
        <Callout tone="warn" icon={Activity} role="status" className="mb-6">
          Heartbeat STALE — the reported position may be out of date.
        </Callout>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Panel aria-label="Pocket wheel" title="Pocket wheel"
          description="Schematic, P1 at the top, numbered clockwise. Shows reported results only."
          actions={<span className="text-helper text-ink-2">
            Current pocket: <strong className="text-ink">{connected ? pocketLabel(snapshot?.pocket) : '—'}</strong> · In flight: <strong className="text-ink tabular-nums">{snapshot?.in_flight ?? 0}</strong>
          </span>}>
          <div className="hidden sm:block">
            <PocketWheel states={states} current={current} mode={mode} selected={selected} onSelect={setSelected}
              animate={connected && state === 'RUNNING'} centre={centre} />
          </div>
          <div className="sm:hidden">
            <PocketList states={states} current={current} mode={mode} selected={selected} onSelect={setSelected} />
          </div>
          <div className="mt-5 border-t border-line pt-4">
            <WheelLegend />
            <p className="mt-2 flex items-start gap-1.5 text-meta text-ink-2">
              <Info size={14} aria-hidden className="mt-px shrink-0" />
              Servo route commanded/settled is device-reported state, not physical position feedback. Exit detected is not destination confirmed; destination is confirmed only with a downstream sensor.
            </p>
          </div>
          <PocketDetail state={selected == null ? null : states[selected]} onClear={() => setSelected(null)} />
        </Panel>

        <div className="grid gap-6">
          <Panel title="Batch progress" aria-label="Batch progress">
            {batch ? (
              <div className="space-y-4">
                <p className="flex flex-wrap items-center gap-2 text-body">
                  <span className="font-mono font-semibold text-ink">{batch.lot_number}</span>
                  <span className="text-ink-2">Target <strong className="text-ink tabular-nums">{batch.target}</strong></span>
                </p>
                <ProgressBar label="Inspected" value={snapshot?.inspected ?? 0} total={batch.target} />
                <ProgressBar label="Exited" value={snapshot?.exits ?? 0} total={batch.target} inFlight={snapshot?.in_flight ?? 0} />
              </div>
            ) : (
              <EmptyState title="No active batch">Start a batch in Run Batch to see progress here.</EmptyState>
            )}
            <section aria-label="Sorting diagnostics" className="mt-4">
              <StatGroup className="grid-cols-3">
                <Metric label="PASS routes" tone="ok" value={snapshot?.pass_count ?? 0} />
                <Metric label="REJECT routes" tone="bad" value={snapshot?.reject_count ?? 0} />
                <Metric label="Unknown" tone="neutral" value={snapshot?.unknown_count ?? 0} />
              </StatGroup>
            </section>
          </Panel>

          <Panel title="Device health" aria-label="Device health">
            <KeyValueGrid items={[
              { label: 'Connection', value: connected ? 'Connected' : 'Disconnected' },
              { label: 'Heartbeat', value: snapshot?.heartbeat_healthy == null ? NOT_REPORTED
                : `${snapshot.heartbeat_healthy ? 'OK' : 'STALE'}${snapshot.heartbeat_age_s != null ? ` · ${snapshot.heartbeat_age_s.toFixed(1)} s ago` : ''}` },
              { label: 'Device ID', value: snapshot?.device_id, mono: true },
              { label: 'Firmware', value: snapshot?.fw, mono: true },
              { label: 'Protocol', value: snapshot?.protocol_version },
              { label: 'Port', value: snapshot?.port, mono: true },
              { label: 'Homed', value: snapshot ? (snapshot.homed ? 'Yes' : 'No') : null },
              { label: 'State age', value: connected ? 'live' : 'stale / disconnected' },
              { label: 'Gate (last heartbeat)', value: typeof lastHb?.payload.gate_state === 'string' ? lastHb.payload.gate_state : null },
              { label: 'Home drift (last heartbeat)', value: typeof lastHb?.payload.home_drift === 'boolean' ? (lastHb.payload.home_drift ? 'Yes' : 'No') : null },
            ]} className="grid-cols-2" />
            <div className="mt-3 text-helper text-ink-2">
              Capabilities: <span className="text-ink">{(snapshot?.capabilities ?? []).join(', ') || '—'}</span>
            </div>
            {(snapshot?.protocol_warnings?.length ?? 0) > 0 && (
              <ul aria-label="Protocol warnings" className="mt-3 list-disc pl-5 text-helper text-warn">
                {snapshot!.protocol_warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            )}
          </Panel>

          <Panel title="Sensors" aria-label="Sensors"
            actions={onDiag && connected && snapshot?.source === 'hardware' ? (
              <label className="flex items-center gap-2 text-helper text-ink">
                <input type="checkbox" className="size-4" checked={Boolean(snapshot?.diag_on)}
                  disabled={pending !== null || !diagAllowed} onChange={(e) => onDiag(e.target.checked)} />
                Live sensor stream (DIAG)
              </label>
            ) : undefined}>
            {lastRaw ? (
              <>
                <p className="text-helper text-ink-2" role="status">
                  {!connected ? 'Last raw reading (SENSOR_RAW) before disconnect — stale.'
                    : sample ? (sample.stale ? `STALE — last sample ${sample.age_s.toFixed(1)} s ago.` : `Live — sample ${Math.round(sample.age_s * 1000)} ms old (10 Hz stream).`)
                      : 'Latest raw reading (SENSOR_RAW) from the device.'}
                </p>
                <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {SENSORS.map(([key, label]) => {
                    const active = lastRaw.payload[key]
                    const level = lastRaw.payload[`${key}_level`]
                    return (
                      <div key={key} aria-label={label}>
                        <dt className="text-helper text-ink-2">{label}</dt>
                        <dd className="font-mono font-semibold text-ink">
                          {typeof active === 'boolean' ? (active ? 'ACTIVE' : 'inactive') : typeof level === 'string' ? '—' : NOT_REPORTED}
                        </dd>
                        {typeof level === 'string' && <dd className="font-mono text-meta text-ink-2">pin {level}</dd>}
                      </div>
                    )
                  })}
                </dl>
                {sample && typeof lastRaw.payload.ir1 !== 'boolean' && (
                  <p className="mt-2 text-meta text-ink-2">Pin levels only: no profile with sensor active levels is applied, so ACTIVE/inactive is not interpreted.</p>
                )}
              </>
            ) : (
              <p className="text-helper text-ink-2">
                {connected && snapshot?.source === 'hardware' && !snapshot?.diag_on
                  ? 'Not reported — sensor stream off. Turn on Live sensor stream (DIAG) to read the sensors.'
                  : 'Not reported — the device has not sent raw sensor readings (SENSOR_RAW).'}
              </p>
            )}
          </Panel>
        </div>
      </div>

      <EventTimeline events={events} />
    </div>
  )
}

function PocketDetail({ state, onClear }: { state: PocketState | null; onClear: () => void }) {
  if (!state) return <p className="mt-4 text-helper text-ink-3">Select a pocket to see its item cycles.</p>
  return (
    <section aria-label={`${pocketLabel(state.pocket)} item cycles`} className="mt-4 rounded-panel border border-line bg-sunken p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-card font-semibold text-ink">{pocketLabel(state.pocket)} · {KIND_LABEL[state.kind]}</h3>
        <button type="button" onClick={onClear} className="text-helper font-semibold text-accent hover:underline">Clear selection</button>
      </div>
      {state.cycles.length === 0 ? (
        <p className="mt-2 text-helper text-ink-2">No item cycle reported in this pocket.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-helper">
            <thead className="text-ink-2">
              <tr><th className="py-1.5 pr-3 font-medium">Item</th><th className="pr-3 font-medium">Classification</th><th className="pr-3 font-medium">Reason</th>
                <th className="pr-3 font-medium">Route · servo</th><th className="pr-3 font-medium">Exit detected</th><th className="font-medium">Destination confirmed</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {[...state.cycles].reverse().map((c) => {
                const reason = reasonLabel(c.classification_reason)
                const servo = servoStateLabel(c.servo_state)
                return (
                  <tr key={c.item_seq} className="text-ink">
                    <td className="py-1.5 pr-3 tabular-nums">#{c.item_seq}</td>
                    <td className="pr-3">{c.classification ? <StatusBadge value={c.classification} /> : 'Awaiting classification'}</td>
                    <td className="pr-3" title={c.classification_reason ?? undefined}>{c.classification_reason ? reason.label : '—'}</td>
                    <td className="pr-3">{c.route ?? '—'}{c.servo_state ? <span className="text-ink-2" title={c.servo_state}> · {servo.label}</span> : ''}</td>
                    <td className="pr-3">{c.exit_detected ? 'Yes' : 'No'}</td>
                    <td>{c.destination_confirmed ? 'Yes' : 'No'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

const TIMELINE_ROWS = 15

function EventTimeline({ events }: { events: DeviceEvent[] }) {
  const [all, setAll] = useState(false)
  const newestFirst = [...events].reverse()
  const shown = all ? newestFirst : newestFirst.slice(0, TIMELINE_ROWS)
  return (
    <Disclosure className="mt-6" title="Event timeline" icon={Activity}
      summary={events.length ? `${events.length} most recent device events · seq and device uptime` : 'No events yet'}>
      {events.length === 0 ? <p className="text-helper text-ink-2">No events yet. Connect a device to begin.</p> : (
        <ol aria-label="Device events, newest first" className="divide-y divide-line">
          {shown.map((e, i) => {
            const label = eventLabel(e.event_type)
            const summary = eventSummary(e.event_type, e.payload)
            const seq = typeof e.payload.seq === 'number' ? `#${e.payload.seq}` : '—'
            return (
              <li key={`${String(e.payload.seq ?? '')}-${i}`} className="grid gap-x-4 gap-y-1 py-2.5 text-helper sm:grid-cols-[4.5rem_5.5rem_minmax(0,1fr)]">
                <span className="font-mono text-ink-2 tabular-nums" title="Device sequence number">{seq}</span>
                <span className="text-ink-2 tabular-nums" title="Device uptime (not wall-clock time)">{deviceUptime(e.payload.t)}</span>
                <div className="min-w-0">
                  <p className="text-ink">
                    <strong className="font-semibold">{label.label}</strong>
                    {label.known && <span className="ml-1.5 font-mono text-meta text-ink-3">{e.event_type}</span>}
                    {summary && <span className="text-ink-2"> — {summary}</span>}
                  </p>
                  <details className="mt-1">
                    <summary className="cursor-pointer text-meta font-semibold text-accent">Raw JSON</summary>
                    <pre className="mt-1 overflow-x-auto rounded bg-sunken p-2 font-mono text-meta text-ink">{JSON.stringify(e.payload, null, 2)}</pre>
                  </details>
                </div>
              </li>
            )
          })}
        </ol>
      )}
      {events.length > TIMELINE_ROWS && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-3 text-helper font-semibold text-accent hover:underline">
          {all ? `Show latest ${TIMELINE_ROWS}` : `Show all ${events.length} events`}
        </button>
      )}
    </Disclosure>
  )
}
