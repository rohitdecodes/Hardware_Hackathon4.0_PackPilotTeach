import { useState } from 'react'
import type { Batch, Product, Snapshot } from '../../types/api'
import { StatusBadge } from '../../components/StatusBadge'
import { Commissioning } from '../products/Commissioning'
import { pocketLabel } from '../../lib/pocket'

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
}

export function RunBatch({ snapshot, products, batch, setBatch, actions, onHome, pending, runAction, onSaveProfile, onCommission }: Props) {
  const sourceLabel = (snapshot?.source ?? 'simulator').toUpperCase()
  const [productId, setProductId] = useState<number>(1)
  const [target, setTarget] = useState<string>('5')
  const targetNum = Number(target)
  const targetValid = Number.isInteger(targetNum) && targetNum > 0 && targetNum <= 10000
  const connected = Boolean(snapshot?.connected)
  const homed = Boolean(snapshot?.homed)
  const gateOpened = Boolean(batch?.gate_open_confirmed_at)
  const canCreate = connected && !batch
  const canGateOpen = connected && batch?.result === 'CREATED' && !gateOpened
  const canStart = connected && homed && gateOpened && targetValid && batch?.result === 'CREATED'
  const active = batch ?? snapshot?.batch ?? null
  const displayed = active
  const result = displayed?.result ?? ''

  return (
    <div>
      <h1 className="text-2xl font-bold">Run Batch</h1>
      <p className="mt-1 text-sm text-slate-600">Source: <strong>{sourceLabel}</strong>{snapshot?.source === 'hardware' && !snapshot.connected ? ' · NOT CONNECTED — controls disabled until DEVICE_READY' : ''}</p>

      <section className="mt-5 rounded bg-white p-5 shadow-sm" aria-label="Setup">
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block text-sm font-medium">Product profile
            <select aria-label="Product" value={productId} onChange={(e) => setProductId(Number(e.target.value))}
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2" disabled={Boolean(batch)}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.calibration_status} (v{p.profile_version})</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium">Items to process (Inspection target)
            <input aria-label="Items to process" type="number" min={1} value={target}
              onChange={(e) => setTarget(e.target.value)} disabled={Boolean(batch)}
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
          </label>
          {!targetValid && <p role="alert" className="text-sm text-red-700 self-end">Target must be a positive integer.</p>}
        </div>

        <ol className="mt-5 space-y-3 text-sm">
          <li className="flex flex-wrap items-center gap-3">
            <span>1. Home the wheel {homed ? '— done' : ''}</span>
            <button type="button" disabled={!connected || pending !== null}
              onClick={() => void runAction('home', onHome)}
              className="rounded bg-slate-800 px-3 py-1.5 font-semibold text-white disabled:opacity-40">Home</button>
          </li>
          <li className="flex flex-wrap items-center gap-3">
            <span>2. Create batch, then confirm the manual hopper gate is open</span>
            <button type="button" disabled={!canCreate || pending !== null}
              onClick={() => void runAction('create', async () => setBatch(await actions.create(productId, targetNum)))}
              className="rounded bg-slate-800 px-3 py-1.5 font-semibold text-white disabled:opacity-40">Create batch</button>
            <button type="button" disabled={!canGateOpen || pending !== null}
              onClick={() => void runAction('gate-open', async () => batch && setBatch(await actions.gateOpen(batch.id)))}
              className="rounded bg-amber-600 px-3 py-1.5 font-semibold text-white disabled:opacity-40">Gate is open — confirm</button>
          </li>
          <li className="flex flex-wrap items-center gap-3">
            <span>3. Start batch (requires connected + homed + gate open + valid target)</span>
            <button type="button" disabled={!canStart || pending !== null}
              onClick={() => void runAction('begin', async () => batch && setBatch(await actions.begin(batch.id)))}
              className="rounded bg-teal-700 px-4 py-1.5 font-semibold text-white disabled:opacity-40">Start batch</button>
            {displayed && ['RUNNING', 'GATE_CLOSE_REQUIRED'].includes(result) && (
              <button type="button" disabled={pending !== null}
                onClick={() => void runAction('stop', async () => { setBatch(await actions.stop(displayed.id)) })}
                className="rounded bg-red-700 px-3 py-1.5 font-semibold text-white disabled:opacity-40">Safe stop</button>
            )}
            {displayed && ['PASS', 'REJECT', 'ABORTED', 'INCONSISTENT', 'FAULT', 'CONNECTION_LOST'].includes(result) && (
              <button type="button" onClick={() => setBatch(null)}
                className="rounded bg-slate-600 px-3 py-1.5 font-semibold text-white">New batch setup</button>
            )}
          </li>
        </ol>
        {pending && <p className="mt-3 text-sm text-slate-600" role="status">Command pending: {pending}…</p>}
      </section>
      {onSaveProfile && onCommission && (
        <Commissioning product={products.find((p) => p.id === productId)} pending={pending}
          runAction={runAction} onSaveProfile={onSaveProfile} onCommission={onCommission} />
      )}

      {displayed && (
        <section className="mt-5 rounded bg-white p-5 shadow-sm" aria-label="Live progress">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-bold">{displayed.lot_number}</h2>
            <StatusBadge value={result} />
            <span className="text-xs font-bold text-amber-700">{displayed.source.toUpperCase()}</span>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4 text-center">
            <Counter label="Inspected" value={displayed.inspected_count} />
            <Counter label="Exited" value={displayed.exit_count} />
            <Counter label="Items to process" value={displayed.target} />
            <Counter label="In flight" value={displayed.in_flight} />
            <Counter label="PASS (route commanded)" value={displayed.pass_count ?? snapshot?.pass_count ?? 0} />
            <Counter label="REJECT (route commanded)" value={displayed.reject_count ?? snapshot?.reject_count ?? 0} />
            <Counter label="Unknown" value={displayed.unknown_count ?? snapshot?.unknown_count ?? 0} />
            <Counter label="Exit detected" value={displayed.exit_count} />
          </div>
          <p className="mt-3 text-sm">Execution: <strong>{displayed.execution_status ?? 'UNRESOLVED'}</strong> · Quality: <strong>{displayed.quality_status ?? 'NOT_EVALUATED'}</strong>
            {' '}· Route commanded and exit detected are recorded separately; bin destination is not confirmed without a downstream sensor.</p>
          {(snapshot?.items?.length ?? 0) > 0 && (
            <table className="mt-3 w-full text-left text-sm" aria-label="Item classifications">
              <thead><tr><th className="p-2">Item</th><th className="p-2">Pocket</th><th className="p-2">Classification</th><th className="p-2">Reason</th><th className="p-2">Servo route (commanded)</th><th className="p-2">Exit</th></tr></thead>
              <tbody>{snapshot!.items!.map((it) => (
                <tr key={it.item_seq} className="border-t"><td className="p-2">#{it.item_seq}</td><td className="p-2">{pocketLabel(it.pocket)}</td>
                  <td className="p-2">{it.classification ?? '—'}</td><td className="p-2">{it.classification_reason ?? '—'}</td>
                  <td className="p-2">{it.route ?? '—'} {it.servo_state ? `(${it.servo_state})` : ''}</td>
                  <td className="p-2">{it.exit_detected ? 'exit detected' : 'pending'}</td></tr>))}
              </tbody>
            </table>
          )}
          {result === 'GATE_CLOSE_REQUIRED' && (
            <div role="alert" className="mt-5 rounded border-2 border-amber-600 bg-amber-50 p-4">
              <p className="font-bold text-amber-900">Physically close the hopper slide gate, then confirm.</p>
              <p className="text-sm text-amber-800">This is an operator acknowledgement, not a gate sensor reading.</p>
              <button type="button" disabled={pending !== null}
                onClick={() => void runAction('gate-close', async () => setBatch(await actions.gateClosed(displayed.id)))}
                className="mt-3 rounded bg-amber-600 px-4 py-2 font-semibold text-white disabled:opacity-40">Gate is closed — confirm</button>
            </div>
          )}
          {result === 'DRAINING' && <p role="status" className="mt-4 font-semibold text-amber-800">DRAINING — waiting for final pending item exit…</p>}
          {result === 'PASS' && <p role="status" className="mt-4 font-bold text-green-800">{displayed.execution_status ?? 'COMPLETED'} — {displayed.pass_count ?? 0} PASS / {displayed.reject_count ?? 0} REJECT — {displayed.exit_count}/{displayed.target} items exited (route commanded; exit detected).</p>}
          {result === 'CONNECTION_LOST' && (
            <p role="alert" className="mt-4 font-semibold text-red-800">CONNECTION LOST — batch unresolved. Do not resume automatically; reconcile with the device and operator first.</p>
          )}
          {['REJECT', 'INCONSISTENT', 'FAULT', 'PAUSED', 'ABORTED'].includes(result) && (
            <p role="alert" className="mt-4 font-semibold text-red-800">{result}: {displayed.reject_reason ?? 'batch did not pass'} — no automatic restart. Use Reset in Simulator Tools if eligible, then re-home.</p>
          )}
        </section>
      )}
    </div>
  )
}

function Counter({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded border border-slate-200 p-3">
      <p className="text-xs uppercase text-slate-500">{label}</p>
      <p className="text-3xl font-bold">{value}</p>
    </div>
  )
}
