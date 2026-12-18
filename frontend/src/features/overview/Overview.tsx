import { AlertOctagon, Cpu, DoorClosed, PlayCircle, Server, FlaskConical, Gauge, Package } from 'lucide-react'
import type { Batch, BatchOutcomes, BatchSummary, Product, Snapshot } from '../../types/api'
import { StatusBadge } from '../../components/StatusBadge'
import { Button } from '../../components/ui/Button'
import { Callout } from '../../components/ui/Callout'
import { EmptyState, PageHeader, Panel } from '../../components/ui/Panel'
import { Metric, StatGroup } from '../../components/ui/Metric'
import { ProgressBar } from '../../components/ui/ProgressBar'
import { SourceTag } from '../../components/ui/SourceTag'
import { StatusTile } from '../../components/ui/StatusTile'
import { pocketLabel } from '../../lib/pocket'
import { sourceName } from '../../lib/source'

interface Props {
  snapshot: Snapshot | null
  backendOk: boolean
  products: Product[]
  summary: BatchSummary | null
  onGoRun: () => void
}

export function Overview({ snapshot, backendOk, products, summary, onGoRun }: Props) {
  const profile = products[0]
  const batch = snapshot?.batch
  const last = summary?.last_batch ?? null
  const connected = Boolean(snapshot?.connected)
  return (
    <div>
      <PageHeader title="Overview"
        description="Machine status, current activity and stored batch records."
        actions={<Button variant="primary" onClick={onGoRun}><PlayCircle size={16} aria-hidden /> Open Run Batch</Button>} />

      {/* Required operator actions come first. Conditions and wording unchanged. */}
      {(batch?.result === 'FAULT' || batch?.result === 'PAUSED') && (
        <Callout role="alert" tone="bad" icon={AlertOctagon} className="mb-6">
          <strong>Operator action required:</strong> {batch.reject_reason ?? 'fault'} — do not auto-resume.
          For feeler or jam faults, stop the machine and isolate power using the hardware team's approved procedure before reaching into the mechanism. Recovery steps are on Run Batch.
        </Callout>
      )}
      {snapshot?.state === 'GATE_CLOSE_REQUIRED' && (
        <Callout role="alert" tone="warn" icon={DoorClosed} className="mb-6">
          <strong>Gate close required:</strong> physically close the hopper slide gate, then confirm in Run Batch.
        </Callout>
      )}

      <section aria-label="Summary" className="space-y-6">
        {/* One framed system strip: machine state first, then device, backend and profile. */}
        <div className="grid gap-px overflow-hidden rounded-panel border border-line bg-line shadow-panel sm:grid-cols-2 xl:grid-cols-4">
          <StatusTile variant="cell" label="Machine state" icon={Gauge}
            hint={connected ? `Current pocket ${pocketLabel(snapshot?.pocket)} · ${snapshot?.homed ? 'Homed' : 'Not homed'}` : undefined}>
            <StatusBadge size="md" value={snapshot?.state ?? 'DISCONNECTED'} />
          </StatusTile>
          <StatusTile variant="cell" label="Device" icon={connected && snapshot?.source === 'hardware' ? Cpu : FlaskConical} tone={connected ? 'ok' : 'neutral'}>
            {connected ? `Connected · ${sourceName(snapshot?.source)}` : 'Disconnected'}
          </StatusTile>
          <StatusTile variant="cell" label="Backend" icon={Server} tone={backendOk ? 'ok' : 'bad'}>{backendOk ? 'Connected' : 'Unavailable'}</StatusTile>
          <StatusTile variant="cell" label="Active profile" icon={Package}
            hint={profile && <>v{profile.profile_version} · {profile.calibration_status}</>}>
            {profile ? profile.name : '—'}
          </StatusTile>
        </div>

        <div className="grid items-start gap-6 xl:grid-cols-3">
          <Panel title="Current activity" className="xl:col-span-2"
            actions={batch && <span className="text-helper text-ink-2">Target <span className="font-semibold tabular-nums text-ink">{batch.target}</span></span>}>
            {batch ? <ActiveBatch batch={batch} snapshot={snapshot} /> : !backendOk ? (
              <EmptyState title="Activity unavailable">The backend is not reachable, so the current batch cannot be shown.</EmptyState>
            ) : (
              <EmptyState title="No active batch">Create and start a batch from Run Batch.</EmptyState>
            )}
          </Panel>

          <Panel title="Batch records" description="Stored in the local database.">
            {summary?.outcomes ? <BatchOutcomeCounts total={summary.total} o={summary.outcomes} /> : (
              <Metric flush label="Completed batches" value="—" hint={summary ? 'Outcome counts not reported by the backend.' : undefined} />
            )}
            <div className="mt-5 border-t border-line pt-5">
              <h3 className="text-helper font-medium text-ink-2">Last batch</h3>
              {last ? <LastBatch batch={last} /> : <p className="mt-1.5 text-card font-semibold text-ink">No batches yet</p>}
            </div>
          </Panel>
        </div>
      </section>
    </div>
  )
}

/**
 * F6: counts come from the persisted execution / quality outcome. Only
 * COMPLETED batches count as completed; in-progress, faulted, aborted and
 * unresolved records are listed separately and never folded into it.
 */
function BatchOutcomeCounts({ total, o }: { total: number; o: BatchOutcomes }) {
  const open: [string, number][] = [
    ['In progress', o.in_progress], ['Not started', o.not_started],
    ['FAULTED', o.faulted], ['ABORTED', o.aborted], ['UNRESOLVED', o.unresolved],
  ]
  return (
    <div>
      <Metric flush label="Completed batches" value={o.completed} hint={`of ${total} batch record${total === 1 ? '' : 's'}`} />
      <StatGroup className={`mt-4 ${o.completed_not_evaluated > 0 ? 'grid-cols-3' : 'grid-cols-2'}`}>
        <Metric label="ALL PASS" tone="ok" value={o.completed_all_pass} />
        <Metric label="REJECTS PRESENT" tone="warn" value={o.completed_with_rejects} />
        {o.completed_not_evaluated > 0 && <Metric label="NOT EVALUATED" tone="neutral" value={o.completed_not_evaluated} />}
      </StatGroup>
      <h3 className="mt-5 text-helper font-medium text-ink-2">Not completed</h3>
      <dl aria-label="Not completed" className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-helper">
        {open.map(([label, n]) => (
          <div key={label} className="flex items-baseline justify-between gap-2">
            <dt className="text-ink-2">{label}</dt>
            <dd className={`tabular-nums ${n > 0 ? 'font-semibold text-ink' : 'text-ink-3'}`}>{n}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function ActiveBatch({ batch, snapshot }: { batch: Batch; snapshot: Snapshot | null }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono text-section text-ink">{batch.lot_number}</span>
        <StatusBadge value={batch.result} />
      </div>
      <div className="mt-5 grid gap-4 md:grid-cols-2 md:gap-6">
        <ProgressBar label="Inspected" value={batch.inspected_count} total={batch.target} />
        <ProgressBar label="Exited" value={batch.exit_count} total={batch.target} inFlight={batch.in_flight} />
      </div>
      <StatGroup className="mt-5 grid-cols-2 md:grid-cols-4">
        <Metric label="In flight" value={batch.in_flight} />
        <Metric label="PASS (route commanded)" tone="ok" value={batch.pass_count ?? snapshot?.pass_count ?? 0} />
        <Metric label="REJECT (route commanded)" tone="bad" value={batch.reject_count ?? snapshot?.reject_count ?? 0} />
        <Metric label="Unknown" tone="neutral" value={batch.unknown_count ?? snapshot?.unknown_count ?? 0} />
      </StatGroup>
      <dl className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-helper text-ink-2">
        <div className="inline-flex items-center gap-2"><dt>Execution</dt><dd><StatusBadge value={batch.execution_status ?? 'UNRESOLVED'} /></dd></div>
        <div className="inline-flex items-center gap-2"><dt>Quality</dt><dd><StatusBadge value={batch.quality_status ?? 'NOT_EVALUATED'} /></dd></div>
      </dl>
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
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-card font-semibold text-ink">{batch.lot_number}</span>
        <StatusBadge value={batch.result} />
        <SourceTag source={batch.source} />
      </div>
      <dl className="mt-3 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-helper">
        <dt className="text-ink-2">Execution</dt><dd><StatusBadge variant="soft" value={batch.execution_status ?? 'NOT_RECORDED'} /></dd>
        <dt className="text-ink-2">Quality</dt><dd><StatusBadge variant="soft" value={batch.quality_status ?? 'NOT_EVALUATED'} /></dd>
        <dt className="text-ink-2">Items</dt><dd className="tabular-nums text-ink"><span className="font-semibold">{batch.exit_count}</span> exited / {batch.target} target</dd>
        {when && <><dt className="text-ink-2">{batch.ended_at ? 'Ended' : 'Started'}</dt><dd className="tabular-nums text-ink">{rawTimestamp(when)}</dd></>}
      </dl>
    </div>
  )
}
