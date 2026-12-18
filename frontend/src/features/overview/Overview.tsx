import { AlertOctagon, DoorClosed, PlayCircle, Server, FlaskConical, Gauge, Package } from 'lucide-react'
import type { Batch, Product, Snapshot } from '../../types/api'
import { StatusBadge } from '../../components/StatusBadge'
import { Button } from '../../components/ui/Button'
import { Callout } from '../../components/ui/Callout'
import { EmptyState, PageHeader, Panel } from '../../components/ui/Panel'
import { Metric, StatGroup } from '../../components/ui/Metric'
import { SourceTag } from '../../components/ui/SourceTag'
import { StatusTile } from '../../components/ui/StatusTile'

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
  const last = summary?.last_batch ?? null
  return (
    <div>
      <PageHeader title="Overview"
        description="Status from the connected device and persisted batch records."
        actions={<Button variant="primary" onClick={onGoRun}><PlayCircle size={16} aria-hidden /> Open Run Batch</Button>} />

      {(batch?.result === 'FAULT' || batch?.result === 'PAUSED') && (
        <Callout role="alert" tone="bad" icon={AlertOctagon} className="mb-4">
          <strong>Operator action required:</strong> {batch.reject_reason ?? 'fault'} — do not auto-resume.
          For feeler/jam faults, stop/power off the machine before clearing (simulated instruction in Phase 1).
        </Callout>
      )}
      {snapshot?.state === 'GATE_CLOSE_REQUIRED' && (
        <Callout role="alert" tone="warn" icon={DoorClosed} className="mb-4">
          <strong>Gate close required:</strong> physically close the hopper slide gate, then confirm in Run Batch.
        </Callout>
      )}

      <section aria-label="Summary" className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatusTile label="Backend" icon={Server} tone={backendOk ? 'ok' : 'bad'}>{backendOk ? 'Connected' : 'Unavailable'}</StatusTile>
          <StatusTile label="Simulator" icon={FlaskConical} tone={snapshot?.connected ? 'ok' : 'neutral'}>
            {snapshot?.connected ? 'Connected · SIMULATOR' : 'Disconnected'}
          </StatusTile>
          <StatusTile label="Machine state" icon={Gauge}><StatusBadge value={snapshot?.state ?? 'DISCONNECTED'} /></StatusTile>
          <StatusTile label="Active profile" icon={Package}
            hint={profile && <span className="font-mono">v{profile.profile_version} · {profile.calibration_status}</span>}>
            {profile ? `${profile.name} — SIMULATION ONLY` : '—'}
          </StatusTile>
        </div>

        <div className="grid gap-4 xl:grid-cols-3">
          <Panel title="Current activity" description="Active batch as reported in the latest device snapshot." className="xl:col-span-2">
            {batch ? <ActiveBatch batch={batch} snapshot={snapshot} /> : !backendOk ? (
              <EmptyState title="Activity unavailable">The backend is not reachable, so the current batch cannot be shown.</EmptyState>
            ) : (
              <EmptyState title="No active batch">Create and start a batch from Run Batch.</EmptyState>
            )}
          </Panel>

          <Panel title="Batch records" description="Persisted in the local database.">
            <Metric label="Completed / Pass / Reject" value={summary ? `${summary.total} / ${summary.pass} / ${summary.reject}` : '—'} />
            <div className="mt-4 border-t border-line pt-4">
              <p className="text-xs font-medium uppercase tracking-wide text-ink-2">Last batch</p>
              {last ? <LastBatch batch={last} /> : <p className="mt-1 text-[15px] font-semibold text-ink">No batches yet</p>}
            </div>
          </Panel>
        </div>
      </section>
    </div>
  )
}

function ActiveBatch({ batch, snapshot }: { batch: Batch; snapshot: Snapshot | null }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[15px] font-semibold text-ink">{batch.lot_number}</span>
        <StatusBadge value={batch.result} />
        <SourceTag source={batch.source} />
      </div>
      <div className="mt-4 space-y-3">
        <CountBar label="Inspected" value={batch.inspected_count} target={batch.target} />
        <CountBar label="Exited" value={batch.exit_count} target={batch.target} />
      </div>
      <StatGroup className="mt-4 grid-cols-2 md:grid-cols-4">
        <Metric label="In flight" value={batch.in_flight} />
        <Metric label="PASS (route commanded)" tone="ok" value={batch.pass_count ?? snapshot?.pass_count ?? 0} />
        <Metric label="REJECT (route commanded)" tone="bad" value={batch.reject_count ?? snapshot?.reject_count ?? 0} />
        <Metric label="Unknown" tone="neutral" value={batch.unknown_count ?? snapshot?.unknown_count ?? 0} />
      </StatGroup>
      <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-ink-2">
        <span className="inline-flex items-center gap-1.5">Execution <StatusBadge value={batch.execution_status ?? 'UNRESOLVED'} /></span>
        <span className="inline-flex items-center gap-1.5">Quality <StatusBadge value={batch.quality_status ?? 'NOT_EVALUATED'} /></span>
      </p>
    </div>
  )
}

/** Count against the inspection target. Purely a visual of the two received numbers; never implies a result. */
function CountBar({ label, value, target }: { label: string; value: number; target: number }) {
  const pct = target > 0 ? Math.min(100, Math.round((value / target) * 100)) : 0
  return (
    <div>
      <div className="flex items-baseline justify-between text-[13px]">
        <span className="font-medium text-ink-2">{label}</span>
        <span className="font-mono tabular-nums text-ink"><strong className="font-semibold">{value}</strong> / {target}</span>
      </div>
      <div aria-hidden className="mt-1 h-1.5 overflow-hidden rounded-full bg-neutral-soft">
        <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

/**
 * Shows the stored timestamp as-is (seconds precision). Not converted with Date():
 * the API currently omits the UTC offset (backlog F7), so conversion would shift it.
 */
function rawTimestamp(iso: string) {
  return iso.replace('T', ' ').slice(0, 19)
}

function LastBatch({ batch }: { batch: Batch }) {
  const when = batch.ended_at ?? batch.started_at
  return (
    <div className="mt-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[15px] font-semibold text-ink">{batch.lot_number}</span>
        <StatusBadge value={batch.result} />
        <span className="text-xs font-semibold text-ink-2">(SIMULATOR)</span>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-[13px]">
        <dt className="text-ink-2">Execution</dt><dd><StatusBadge value={batch.execution_status ?? 'NOT_RECORDED'} /></dd>
        <dt className="text-ink-2">Quality</dt><dd><StatusBadge value={batch.quality_status ?? 'NOT_EVALUATED'} /></dd>
        <dt className="text-ink-2">Items</dt><dd className="font-mono tabular-nums text-ink">{batch.exit_count} exited / {batch.target} target</dd>
        {when && <><dt className="text-ink-2">{batch.ended_at ? 'Ended' : 'Started'}</dt><dd className="font-mono text-ink">{rawTimestamp(when)}</dd></>}
      </dl>
    </div>
  )
}
