import { useEffect, useState } from 'react'
import { AlertTriangle, Info, Play, Square } from 'lucide-react'
import type { Batch, Product, Snapshot } from '../../types/api'
import { StatusBadge } from '../../components/StatusBadge'
import { Commissioning, type MachineControls } from '../products/Commissioning'
import { InterlockReasons } from '../machine/Interlocks'
import { pocketLabel } from '../../lib/pocket'
import { Button, buttonClass } from '../../components/ui/Button'
import { EmptyState, PageHeader, Panel } from '../../components/ui/Panel'
import { Metric, StatGroup } from '../../components/ui/Metric'
import { ProgressBar } from '../../components/ui/ProgressBar'
import { Stepper, type Step } from '../../components/ui/Stepper'
import { reasonLabel, servoStateLabel } from '../../lib/labels'
import { pocketStates, type ItemCycle } from '../../lib/pocketCycles'
import { itemSourceFor, type ItemSource } from '../../lib/batchItems'
import { breakable, PocketWheel, type WheelMode } from '../machine/PocketWheel'

export interface RunActions {
  create: (productId: number, target: number) => Promise<Batch>
  gateOpen: (id: number) => Promise<Batch>
  begin: (id: number) => Promise<Batch>
  gateClosed: (id: number) => Promise<Batch>
  stop: (id: number) => Promise<Batch>
}

interface Props {
  snapshot: Snapshot | null
  products: Product[]
  batch: Batch | null
  setBatch: (b: Batch | null) => void
  actions: RunActions
  onHome: () => Promise<void>
  pending: string | null
  runAction: (name: string, fn: () => Promise<unknown>) => Promise<void>
  onSaveProfile?: (id: number, profile: Record<string, unknown>) => Promise<Product>
  onCommission?: (id: number, technician: string, evidence: string, confirmed: boolean) => Promise<Product>
  /** F2: explicit operator fault reset (simulator only until firmware supports RESET_FAULT). */
  onReset?: () => Promise<unknown>
  /** U3a: persisted item cycles of one batch (by batch id), for batches the device is no longer running. */
  loadItems?: (batchId: number) => Promise<ItemCycle[]>
  /** Hardware commissioning: apply profile, HOME, bounded JOG. */
  machine?: MachineControls
}

interface WorkflowInput {
  product: Product | undefined
  targetValid: boolean
  targetNum: number
  connected: boolean
  homed: boolean
  faultUnresolved: boolean
  batch: Batch | null
  gateOpened: boolean
  canStart: boolean
}

/**
 * Six-step operating workflow, derived only from existing state. Display-only:
 * it never triggers an action; the real buttons keep their own enable rules.
 */
export function workflowSteps(w: WorkflowInput): Step[] {
  const started = Boolean(w.batch && w.batch.result !== 'CREATED')
  const raw: { key: string; label: string; done: boolean; detail?: string; blocked?: string }[] = [
    { key: 'profile', label: 'Select profile', done: Boolean(w.product),
      detail: w.product ? `${w.product.name} v${w.product.profile_version}` : undefined, blocked: w.product ? undefined : 'No profile loaded' },
    { key: 'target', label: 'Set target', done: w.targetValid,
      detail: w.targetValid ? `${w.targetNum} items` : undefined, blocked: w.targetValid ? undefined : 'Positive integer required' },
    { key: 'home', label: 'Home wheel', done: w.homed, detail: w.homed ? 'Homed' : undefined,
      blocked: !w.connected ? 'Connect a device' : w.faultUnresolved ? 'Reset the fault first' : undefined },
    { key: 'create', label: 'Create batch', done: Boolean(w.batch), detail: w.batch ? w.batch.lot_number : undefined,
      blocked: !w.connected ? 'Connect a device' : undefined },
    { key: 'gate', label: 'Confirm gate open', done: w.gateOpened, detail: w.gateOpened ? 'Operator confirmed' : undefined },
    { key: 'start', label: 'Start batch', done: started, detail: started ? w.batch!.result : w.canStart ? 'Ready to start' : undefined },
  ]
  let currentSet = false
  return raw.map((r): Step => {
    if (r.done) return { key: r.key, label: r.label, status: 'done', detail: r.detail }
    if (!currentSet) {
      currentSet = true
      return r.blocked ? { key: r.key, label: r.label, status: 'blocked', detail: r.blocked }
        : { key: r.key, label: r.label, status: 'current', detail: r.detail }
    }
    return { key: r.key, label: r.label, status: 'pending', detail: r.blocked }
  })
}

export function RunBatch({ snapshot, products, batch, setBatch, actions, onHome, pending, runAction, onSaveProfile, onCommission, onReset, loadItems, machine }: Props) {
  const [draftProductId, setProductId] = useState<number>(1)
  const [draftTarget, setTarget] = useState<string>('5')
  // U8: while a batch is held, its own product and target are shown (fields are disabled).
  // The draft values are local state and reset when the page remounts (e.g. after visiting
  // Live State mid-run), so they must never describe an existing batch.
  const productId = batch ? batch.product_id : draftProductId
  const target = batch ? String(batch.target) : draftTarget
  const targetNum = Number(target)
  const targetValid = Number.isInteger(targetNum) && targetNum > 0 && targetNum <= 10000
  const connected = Boolean(snapshot?.connected)
  const homed = Boolean(snapshot?.homed)
  const gateOpened = Boolean(batch?.gate_open_confirmed_at)
  const canCreate = connected && !batch
  const canGateOpen = connected && batch?.result === 'CREATED' && !gateOpened
  const canStart = connected && homed && gateOpened && targetValid && batch?.result === 'CREATED'
  // F2: an unresolved fault must be reset before homing (the backend enforces this too).
  const deviceState = snapshot?.state ?? ''
  const faultUnresolved = connected && (deviceState === 'FAULT'
    || (deviceState === 'PAUSED' && ['FAULT', 'PAUSED'].includes(snapshot?.batch?.result ?? '')))
  const active = batch ?? snapshot?.batch ?? null
  const displayed = active
  const result = displayed?.result ?? ''
  const product = products.find((p) => p.id === productId)
  const canStop = Boolean(displayed && ['RUNNING', 'GATE_CLOSE_REQUIRED'].includes(result))
  const ended = Boolean(displayed && ['PASS', 'REJECT', 'ABORTED', 'INCONSISTENT', 'CONNECTION_LOST'].includes(result))
  const steps = workflowSteps({ product, targetValid, targetNum, connected, homed, faultUnresolved, batch, gateOpened, canStart })
  const fieldCls = 'mt-1 block h-9 rounded-control border border-line-input bg-surface px-2.5 text-body text-ink disabled:bg-sunken disabled:text-ink-3'

  return (
    <div>
      <PageHeader title="Run Batch"
        description={displayed
          ? <>Batch <span className="font-mono font-semibold text-ink">{displayed.lot_number}</span>{product ? <> · {product.name} — {product.calibration_status} (v{product.profile_version})</> : null}</>
          : 'Set up, start and monitor one batch.'}
        context={
          <div className="flex flex-wrap items-end gap-3">
            <label className="block text-helper font-medium text-ink-2">Product profile
              <select aria-label="Product" value={productId} onChange={(e) => setProductId(Number(e.target.value))}
                className={`${fieldCls} w-72 max-w-full`} disabled={Boolean(batch)}>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.calibration_status} (v{p.profile_version})</option>)}
              </select>
            </label>
            <label className="block text-helper font-medium text-ink-2">Items to process (Inspection target)
              <input aria-label="Items to process" type="number" min={1} value={target}
                onChange={(e) => setTarget(e.target.value)} disabled={Boolean(batch)}
                className={`${fieldCls} w-44 tabular-nums`} />
            </label>
          </div>
        } />
      {!targetValid && <p role="alert" className="-mt-3 mb-4 text-helper font-semibold text-bad">Target must be a positive integer.</p>}

      <section aria-label="Setup">
        <h2 className="mb-2 text-meta font-semibold tracking-wide text-ink-2 uppercase">Operating workflow</h2>
        <Stepper label="Batch workflow" steps={steps} />

        <div className="mt-4 rounded-panel border border-line bg-surface p-4 shadow-panel">
          <h2 className="mb-3 text-meta font-semibold tracking-wide text-ink-2 uppercase">Operator controls</h2>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="dark" disabled={!connected || pending !== null || faultUnresolved}
              onClick={() => void runAction('home', onHome)}>Home</Button>
            <Button variant="dark" disabled={!canCreate || pending !== null}
              onClick={() => void runAction('create', async () => setBatch(await actions.create(productId, targetNum)))}>Create batch</Button>
            <Button variant="warning" disabled={!canGateOpen || pending !== null}
              onClick={() => void runAction('gate-open', async () => batch && setBatch(await actions.gateOpen(batch.id)))}>Gate is open — confirm</Button>
            {ended && <Button variant="secondary" onClick={() => setBatch(null)}>New batch setup</Button>}
            <span className="text-helper text-ink-2">Home the wheel{homed ? ' — done' : ''}, create the batch, then confirm the manual hopper gate is open.</span>
          </div>
          {faultUnresolved && <p className="mt-2 text-helper font-semibold text-bad">Reset the fault before homing.</p>}
          {connected && snapshot?.source === 'hardware' && <InterlockReasons snapshot={snapshot} control="home" label="Home" />}

          <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div>
              <button type="button" disabled={!canStart || pending !== null} aria-describedby="start-requirements"
                onClick={() => void runAction('begin', async () => batch && setBatch(await actions.begin(batch.id)))}
                className={buttonClass('primary', 'md', 'h-14 w-full text-section')}>
                <Play size={18} aria-hidden /> Start batch
              </button>
              <p id="start-requirements" className="mt-1.5 text-helper text-ink-2">Requires connected + homed + gate open + valid target. Nothing starts automatically.</p>
              {connected && snapshot?.source === 'hardware' && <InterlockReasons snapshot={snapshot} control="start" label="Start" />}
            </div>
            <div>
              {canStop && displayed ? (
                <>
                  <button type="button" disabled={pending !== null}
                    onClick={() => void runAction('stop', async () => { setBatch(await actions.stop(displayed.id)) })}
                    className={buttonClass('danger', 'md', 'h-14 w-full text-section')}>
                    <Square size={16} aria-hidden /> Safe stop
                  </button>
                  <p className="mt-1.5 text-helper text-ink-2">Stops at a safe boundary; the batch is recorded ABORTED and never resumed.</p>
                </>
              ) : (
                <div className="flex h-14 items-center justify-center rounded-control border border-dashed border-line-strong px-3 text-center text-helper text-ink-3">
                  Safe stop is available while a batch is running.
                </div>
              )}
            </div>
          </div>
          {pending && <p className="mt-3 text-helper text-ink-2" role="status">Command pending: {pending}…</p>}
        </div>
      </section>

      {displayed && result === 'GATE_CLOSE_REQUIRED' && (
        <div role="alert" className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-panel border-2 border-warn bg-warn-soft px-4 py-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={20} aria-hidden className="mt-0.5 shrink-0 text-warn" />
            <div>
              <p className="font-bold text-ink">Physically close the hopper slide gate, then confirm.</p>
              <p className="text-helper text-ink-2">This is an operator acknowledgement, not a gate sensor reading.</p>
            </div>
          </div>
          <Button variant="warning" disabled={pending !== null}
            onClick={() => void runAction('gate-close', async () => setBatch(await actions.gateClosed(displayed.id)))}>Gate is closed — confirm</Button>
        </div>
      )}

      {displayed && <BatchStatusMessages batch={displayed} snapshot={snapshot} connected={connected} homed={homed}
        pending={pending} runAction={runAction} onReset={onReset} />}

      {displayed && <LiveProgress batch={displayed} snapshot={snapshot} loadItems={loadItems} />}

      {onSaveProfile && onCommission && (
        <Commissioning product={product} pending={pending} source={connected ? snapshot?.source : null}
          runAction={runAction} onSaveProfile={onSaveProfile} onCommission={onCommission}
          snapshot={snapshot} machine={machine} />
      )}
    </div>
  )
}

function BatchStatusMessages({ batch, snapshot, connected, homed, pending, runAction, onReset }: {
  batch: Batch; snapshot: Snapshot | null; connected: boolean; homed: boolean; pending: string | null
  runAction: (name: string, fn: () => Promise<unknown>) => Promise<void>; onReset?: () => Promise<unknown>
}) {
  const result = batch.result
  const box = 'mt-6 rounded-panel border px-4 py-3'
  return (
    <>
      {result === 'DRAINING' && <p role="status" className={`${box} border-warn bg-warn-soft font-semibold text-warn`}>DRAINING — waiting for final pending item exit…</p>}
      {result === 'PASS' && <p role="status" className={`${box} border-ok bg-ok-soft font-bold text-ok`}>{batch.execution_status ?? 'COMPLETED'} — {batch.pass_count ?? 0} PASS / {batch.reject_count ?? 0} REJECT — {batch.exit_count}/{batch.target} items exited (route commanded; exit detected).</p>}
      {result === 'CONNECTION_LOST' && (
        <p role="alert" className={`${box} border-bad bg-bad-soft font-semibold text-bad`}>CONNECTION LOST — batch unresolved. Do not resume automatically; reconcile with the device and operator first.</p>
      )}
      {['FAULT', 'PAUSED'].includes(result) && (
        <FaultRecovery key={batch.id} batch={batch} snapshot={snapshot} pending={pending} runAction={runAction} onReset={onReset} />
      )}
      {['REJECT', 'INCONSISTENT', 'ABORTED'].includes(result) && (
        <p role="alert" className={`${box} border-bad bg-bad-soft font-semibold text-bad`}>{result}: {batch.reject_reason ?? 'batch did not pass'} — no automatic restart.{connected && !homed ? ' Re-home before a new batch.' : ''}</p>
      )}
    </>
  )
}

function LiveProgress({ batch, snapshot, loadItems }: { batch: Batch; snapshot: Snapshot | null; loadItems?: (id: number) => Promise<ItemCycle[]> }) {
  const source = itemSourceFor(batch, snapshot)
  const [stored, setStored] = useState<{ batchId: number; items: ItemCycle[] } | null>(null)
  useEffect(() => {
    if (source !== 'stored' || !loadItems) return
    let cancelled = false
    loadItems(batch.id)
      .then((items) => { if (!cancelled) setStored({ batchId: batch.id, items }) })
      .catch(() => { /* keep showing nothing rather than another batch's items */ })
    return () => { cancelled = true }
  }, [source, batch.id, batch.result, loadItems])
  // Always scoped to this batch id: the device's live items only while it runs this batch,
  // otherwise the records persisted for this batch id; never another batch's items.
  const items: ItemCycle[] = source === 'live' ? (snapshot?.items ?? [])
    : source === 'stored' && stored?.batchId === batch.id ? stored.items : []
  const live = source === 'live'
  const mode: WheelMode = !live ? 'offline' : snapshot?.heartbeat_healthy === false ? 'stale' : 'live'

  return (
    <section aria-label="Live progress" className="mt-6 grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
      <Panel title="Pocket wheel" aria-label="Batch pocket wheel"
        description={live ? 'This batch, as reported. Highlight = reported position.' : 'Recorded results for this batch; no live position.'}>
        <PocketWheel compact states={pocketStates(items)} current={live ? (snapshot?.pocket ?? null) : null} mode={mode}
          centre={<>
            <span className="text-meta text-ink-2">Batch</span>
            <span className="text-[13px] leading-tight font-bold text-ink [overflow-wrap:anywhere]">{breakable(batch.result)}</span>
          </>} />
        <p className="mt-3 text-meta text-ink-2">✓ PASS · ✕ REJECT · ? UNKNOWN · … awaiting classification · solid ring = exit detected, dashed = no exit yet.</p>
      </Panel>

      <div className="grid gap-6">
        <Panel title={<span className="font-mono">{batch.lot_number}</span>} actions={<StatusBadge value={batch.result} size="md" />}>
          <ProgressBar label="Exit progress" value={batch.exit_count} total={batch.target} inFlight={batch.in_flight} />
          <StatGroup className="mt-4 grid-cols-2 sm:grid-cols-4">
            <Metric label="Inspected" value={batch.inspected_count} />
            <Metric label="Exited" value={batch.exit_count} />
            <Metric label="Items to process" value={batch.target} />
            <Metric label="In flight" value={batch.in_flight} tone={batch.in_flight > 0 ? 'warn' : undefined} />
            <Metric label="PASS (route commanded)" tone="ok" value={batch.pass_count ?? snapshot?.pass_count ?? 0} />
            <Metric label="REJECT (route commanded)" tone="bad" value={batch.reject_count ?? snapshot?.reject_count ?? 0} />
            <Metric label="Unknown" tone="neutral" value={batch.unknown_count ?? snapshot?.unknown_count ?? 0} />
            <Metric label="Exit detected" value={batch.exit_count} />
          </StatGroup>
          <p className="mt-3 text-helper text-ink-2">Execution: <strong className="text-ink">{batch.execution_status ?? 'UNRESOLVED'}</strong> · Quality: <strong className="text-ink">{batch.quality_status ?? 'NOT_EVALUATED'}</strong>
            {' '}· Route commanded and exit detected are recorded separately; bin destination is not confirmed without a downstream sensor.</p>
        </Panel>

        <ItemResults items={items} source={source} batch={batch} />
      </div>
    </section>
  )
}

const SOURCE_NOTE: Record<ItemSource, string> = {
  live: 'Live from the device for this batch.',
  stored: 'Recorded for this batch.',
  none: 'Items appear after the batch starts.',
}

function ItemResults({ items, source, batch }: { items: ItemCycle[]; source: ItemSource; batch: Batch }) {
  const rows = [...items].sort((a, b) => a.item_seq - b.item_seq)
  return (
    <Panel title="Item results" aria-label="Item results" description={SOURCE_NOTE[source]} bodyClassName="p-0"
      actions={<span className="text-helper text-ink-2 tabular-nums">{rows.length} item cycle{rows.length === 1 ? '' : 's'} · target {batch.target}</span>}>
      {rows.length === 0 ? (
        <div className="p-5"><EmptyState title="No item cycles">{source === 'none' ? 'This batch has not started.' : 'None reported for this batch yet.'}</EmptyState></div>
      ) : (
        <>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[640px] text-left text-helper" aria-label="Item classifications">
              <thead className="border-b border-line bg-sunken text-ink-2">
                <tr>
                  <th className="px-4 py-2 font-medium">Item</th><th className="px-3 py-2 font-medium">Pocket</th>
                  <th className="px-3 py-2 font-medium">Classification</th><th className="px-3 py-2 font-medium">Reason</th>
                  <th className="px-3 py-2 font-medium">Servo route (commanded)</th><th className="px-3 py-2 font-medium">Exit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-ink">
                {rows.map((it) => (
                  <tr key={it.item_seq}>
                    <td className="px-4 py-2 font-mono tabular-nums">#{it.item_seq}</td>
                    <td className="px-3 py-2 font-semibold">{pocketLabel(it.pocket)}</td>
                    <td className="px-3 py-2">{it.classification ? <StatusBadge value={it.classification} /> : <span className="text-ink-2">Awaiting</span>}</td>
                    <td className="px-3 py-2"><Coded code={it.classification_reason} label={reasonLabel(it.classification_reason).label} /></td>
                    <td className="px-3 py-2">{it.route ?? '—'}{it.servo_state && <> · <Coded code={it.servo_state} label={servoStateLabel(it.servo_state).label} /></>}</td>
                    <td className="px-3 py-2">{it.exit_detected ? 'exit detected' : 'pending'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul aria-label="Item results (cards)" className="divide-y divide-line sm:hidden">
            {rows.map((it) => (
              <li key={it.item_seq} className="px-4 py-3 text-helper">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink"><span className="font-mono">#{it.item_seq}</span> · {pocketLabel(it.pocket)}</span>
                  {it.classification ? <StatusBadge value={it.classification} /> : <span className="text-ink-2">Awaiting</span>}
                </div>
                <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-ink-2">
                  <dt>Reason</dt><dd className="text-ink"><Coded code={it.classification_reason} label={reasonLabel(it.classification_reason).label} /></dd>
                  <dt>Route</dt><dd className="text-ink">{it.route ?? '—'}{it.servo_state && <> · <Coded code={it.servo_state} label={servoStateLabel(it.servo_state).label} /></>}</dd>
                  <dt>Exit</dt><dd className="text-ink">{it.exit_detected ? 'exit detected' : 'pending'}</dd>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  )
}

/** Friendly label with the original protocol code kept visible. */
function Coded({ code, label }: { code: string | null | undefined; label: string }) {
  if (!code) return <span className="text-ink-3">—</span>
  return <span>{label}{label !== code && <span className="ml-1 font-mono text-meta text-ink-3">{code}</span>}</span>
}

/**
 * F2 recovery for a FAULT / PAUSED batch. Reset is an explicit operator action
 * that ends the batch (never restarts or resumes it) and requires re-homing.
 * Hardware reset is not offered: the firmware does not implement RESET_FAULT
 * and no reset contract has been verified on hardware.
 */
function FaultRecovery({ batch, snapshot, pending, runAction, onReset }: {
  batch: Batch; snapshot: Snapshot | null; pending: string | null
  runAction: (name: string, fn: () => Promise<unknown>) => Promise<void>; onReset?: () => Promise<unknown>
}) {
  const [confirmed, setConfirmed] = useState(false)
  const connected = Boolean(snapshot?.connected)
  const state = snapshot?.state ?? ''
  const simulator = (connected ? snapshot?.source : batch.source) === 'simulator'
  const hardFault = state === 'FAULT'
  const resettable = connected && (state === 'FAULT' || state === 'PAUSED')
  const canReset = Boolean(onReset) && simulator && resettable && pending === null && (!hardFault || confirmed)
  return (
    <div role="alert" className="mt-6 rounded-panel border-2 border-bad bg-bad-soft p-4 text-body text-ink">
      <p className="flex items-start gap-2 font-semibold text-bad"><AlertTriangle size={18} aria-hidden className="mt-0.5 shrink-0" />{batch.result}: {batch.reject_reason ?? 'batch did not pass'} — no automatic restart.</p>
      <ol className="mt-2 list-decimal space-y-1 pl-6 text-helper">
        <li>Stop the machine and clear the cause. For feeler or jam faults, isolate power using the hardware team's approved procedure before reaching into the mechanism.</li>
        <li>Reset the fault. This ends the batch; it is never resumed.</li>
        <li>Re-home the wheel, then use New batch setup.</li>
      </ol>
      {simulator ? (
        <div className="mt-3 space-y-2 text-helper">
          {hardFault && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5 size-4" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>I confirm the machine is stopped and the cause is cleared. Operator confirmation only: not a sensor reading and not proof of electrical isolation.</span>
            </label>
          )}
          <Button variant="danger" disabled={!canReset} onClick={() => void runAction('reset', () => onReset!())}>Reset fault</Button>
          {!connected && <p>Device disconnected: disconnecting ended any faulted batch; reconnect and re-home before a new batch.</p>}
        </div>
      ) : (
        <p className="mt-3 flex items-start gap-1.5 text-helper"><Info size={14} aria-hidden className="mt-0.5 shrink-0" />Fault reset is not available on hardware yet: the firmware does not implement RESET_FAULT. Resolve the cause at the machine using the hardware team's procedure. Disconnecting ends this batch as ABORTED with the fault kept; re-home before a new batch.</p>
      )}
    </div>
  )
}
