import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, Check, Download, FileText, History, Minus, Search, X } from 'lucide-react'
import type { Batch, BatchEvents, Product } from '../../types/api'
import { api } from '../../services/api'
import { StatusBadge } from '../../components/StatusBadge'
import { pocketLabel } from '../../lib/pocket'
import { sourceName } from '../../lib/source'
import { faultLabel, reasonLabel, servoStateLabel } from '../../lib/labels'
import { deviceUptime, eventLabel, eventSummary } from '../../lib/eventSummary'
import { Button } from '../../components/ui/Button'
import { EmptyState, PageHeader, Panel } from '../../components/ui/Panel'
import { KeyValueGrid } from '../../components/ui/KeyValueGrid'
import { Disclosure } from '../../components/ui/Disclosure'

/** Legacy records (before Phase 3 sorting) have no counts / execution status: shown verbatim, never as 0. */
const NOT_RECORDED = 'NOT_RECORDED'

/** Stored timestamp shown as stored (UTC without offset, F7): no timezone conversion. */
export const rawTimestamp = (iso: string | null | undefined) => (iso ? iso.replace('T', ' ').slice(0, 19) : null)

export const SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  lot: 'Lot (A–Z)',
  inspected: 'Most inspected',
  rejects: 'Most REJECT',
} as const
export type SortKey = keyof typeof SORTS

export interface BatchFilters { query: string; source: string; execution: string; quality: string; sort: SortKey }
export const NO_FILTERS: BatchFilters = { query: '', source: '', execution: '', quality: '', sort: 'newest' }

/** Client-side filter + sort over the already-loaded records (no API change). */
export function filterBatches(batches: Batch[], f: BatchFilters): Batch[] {
  const q = f.query.trim().toLowerCase()
  const shown = batches.filter((b) => (!f.source || b.source === f.source)
    && (!f.execution || (b.execution_status ?? '') === f.execution)
    && (!f.quality || (b.quality_status ?? '') === f.quality)
    && (!q || b.lot_number.toLowerCase().includes(q)))
  const by: Record<SortKey, (a: Batch, b: Batch) => number> = {
    newest: (a, b) => b.id - a.id,
    oldest: (a, b) => a.id - b.id,
    lot: (a, b) => a.lot_number.localeCompare(b.lot_number),
    inspected: (a, b) => b.inspected_count - a.inspected_count || b.id - a.id,
    rejects: (a, b) => (b.reject_count ?? -1) - (a.reject_count ?? -1) || b.id - a.id,
  }
  return [...shown].sort(by[f.sort])
}

const selectCls = 'mt-1 block h-9 w-full rounded-control border border-line-input bg-surface px-2.5 text-body text-ink'

export function RecentBatches({ batches, products = [] }: { batches: Batch[]; products?: Product[] }) {
  const [detail, setDetail] = useState<BatchEvents | null>(null)
  const [loadingId, setLoadingId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [filters, setFilters] = useState<BatchFilters>(NO_FILTERS)
  const [analytics, setAnalytics] = useState<Record<string, unknown> | null>(null)
  const requested = useRef<number | null>(null)
  const detailRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => { void api.analytics().then(setAnalytics).catch(() => setAnalytics(null)) }, [])
  const shown = useMemo(() => filterBatches(batches, filters), [batches, filters])
  const filtered = filters.query !== '' || filters.source !== '' || filters.execution !== '' || filters.quality !== ''
  const productName = (id: number) => products.find((p) => p.id === id)?.name
  const set = (k: keyof BatchFilters) => (e: { target: { value: string } }) => setFilters((f) => ({ ...f, [k]: e.target.value }))

  const open = async (id: number) => {
    requested.current = id
    setLoadingId(id); setError('')
    try {
      const d = await api.batchEvents(id)
      if (requested.current === id) setDetail(d) // a slower response for another lot is ignored
    } catch (e) {
      if (requested.current === id) setError(e instanceof Error ? e.message : 'failed')
    } finally {
      if (requested.current === id) setLoadingId(null)
    }
  }
  useEffect(() => {
    if (!detail) return
    detailRef.current?.focus({ preventScroll: true })
    detailRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }, [detail])

  return (
    <div>
      <PageHeader title="Recent Batches" description="Stored batch records, newest first. Select a lot for its record, item timeline and exports." />
      {analytics && (
        <p className="mb-4 rounded-panel border border-line bg-surface p-3 text-helper text-ink-2 shadow-panel" aria-label="Analytics summary">
          Analytics (persisted records only): inspected {String(analytics.inspected)} · exits {String(analytics.exits)} ·
          PASS {String(analytics.pass_count)} · REJECT {String(analytics.reject_count)} ·
          yield {(Number(analytics.yield) * 100).toFixed(1)}% · reject rate {(Number(analytics.reject_rate) * 100).toFixed(1)}% ·
          faults {String(analytics.fault_count)} · reject reasons {JSON.stringify(analytics.reject_reasons)}
        </p>
      )}
      {error && <p role="alert" className="mb-4 rounded-panel border border-bad bg-bad-soft px-4 py-3 font-semibold text-bad">{error}</p>}

      <Panel title="Batch records" bodyClassName="p-0"
        actions={<span className="text-helper text-ink-2 tabular-nums" role="status">Showing {shown.length} of {batches.length}</span>}>
        <div className="grid grid-cols-2 gap-3 border-b border-line p-4 lg:grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))_auto] lg:items-end" aria-label="Batch filters" role="group">
          <label className="col-span-2 block text-helper font-medium text-ink-2 lg:col-span-1">Lot
            <span className="relative mt-1 block">
              <Search size={15} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
              <input aria-label="Search lot" type="search" value={filters.query} onChange={set('query')} placeholder="Search lot number"
                className="block h-9 w-full rounded-control border border-line-input bg-surface pr-2.5 pl-8 text-body text-ink placeholder:text-ink-3" />
            </span>
          </label>
          <label className="block text-helper font-medium text-ink-2">Source
            <select aria-label="Source filter" value={filters.source} onChange={set('source')} className={selectCls}>
              <option value="">All sources</option><option value="simulator">SIMULATOR</option><option value="hardware">HARDWARE</option>
            </select>
          </label>
          <label className="block text-helper font-medium text-ink-2">Execution
            <select aria-label="Execution filter" value={filters.execution} onChange={set('execution')} className={selectCls}>
              <option value="">All execution</option>{['COMPLETED', 'FAULTED', 'ABORTED', 'UNRESOLVED'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="block text-helper font-medium text-ink-2">Quality
            <select aria-label="Quality filter" value={filters.quality} onChange={set('quality')} className={selectCls}>
              <option value="">All quality</option>{['ALL_PASS', 'REJECTS_PRESENT', 'NOT_EVALUATED'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="block text-helper font-medium text-ink-2">Sort
            <select aria-label="Sort batches" value={filters.sort} onChange={set('sort')} className={selectCls}>
              {(Object.keys(SORTS) as SortKey[]).map((k) => <option key={k} value={k}>{SORTS[k]}</option>)}
            </select>
          </label>
          <Button variant="ghost" className="col-span-2 lg:col-span-1" disabled={!filtered} onClick={() => setFilters((f) => ({ ...NO_FILTERS, sort: f.sort }))}>Clear filters</Button>
        </div>

        {shown.length === 0 ? (
          <div className="p-5">
            {batches.length === 0
              ? <EmptyState title="No batch records">No batches yet. Batches appear here once created in Run Batch.</EmptyState>
              : <EmptyState title="No matching batches">No batch records match these filters.</EmptyState>}
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full min-w-[1000px] text-left text-helper" aria-label="Batch records">
                <thead className="border-b border-line bg-sunken text-ink-2">
                  <tr>
                    <th className="sticky left-0 z-10 bg-sunken px-4 py-2 font-medium">Lot · started (stored)</th>
                    <th className="px-3 py-2 font-medium">Product · profile</th><th className="px-3 py-2 font-medium">Source</th>
                    <th className="px-3 py-2 text-right font-medium">Target</th><th className="px-3 py-2 text-right font-medium">Inspected</th>
                    <th className="px-3 py-2 text-right font-medium">Exits</th><th className="px-3 py-2 text-right font-medium">PASS</th>
                    <th className="px-3 py-2 text-right font-medium">REJECT</th><th className="px-3 py-2 font-medium">Execution</th>
                    <th className="px-3 py-2 font-medium">Quality</th><th className="px-3 py-2 font-medium">Result</th>
                    <th className="px-3 py-2 font-medium">Scenario</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-ink">
                  {shown.map((b) => {
                    const sel = detail?.batch.id === b.id
                    return (
                      <tr key={b.id} className={sel ? 'bg-accent-soft' : 'hover:bg-sunken'} aria-current={sel ? 'true' : undefined}>
                        <td className={`sticky left-0 z-10 px-4 py-2 ${sel ? 'bg-accent-soft' : 'bg-surface'}`}>
                          <LotButton batch={b} loading={loadingId === b.id} onOpen={open} />
                          <span className="block whitespace-nowrap text-meta text-ink-2 tabular-nums">{rawTimestamp(b.started_at) ?? 'Not started'}</span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">{productName(b.product_id) ?? `Product ${b.product_id}`} <span className="text-ink-2">· v{b.profile_version}</span></td>
                        <td className="whitespace-nowrap px-3 py-2">{sourceName(b.source)}</td>
                        <Num v={b.target} /><Num v={b.inspected_count} /><Num v={b.exit_count} />
                        <Num v={b.pass_count ?? NOT_RECORDED} tone="text-ok" /><Num v={b.reject_count ?? NOT_RECORDED} tone="text-bad" />
                        <td className="px-3 py-2"><StatusOr value={b.execution_status} fallback={NOT_RECORDED} /></td>
                        <td className="px-3 py-2"><StatusOr value={b.quality_status} fallback="NOT_EVALUATED" /></td>
                        <td className="px-3 py-2"><StatusBadge value={b.result} /></td>
                        <td className="px-3 py-2 font-mono text-meta text-ink-2">{b.scenario}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-line lg:hidden" aria-label="Batch records (cards)">
              {shown.map((b) => (
                <li key={b.id} className={`px-4 py-3 ${detail?.batch.id === b.id ? 'bg-accent-soft' : ''}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <LotButton batch={b} loading={loadingId === b.id} onOpen={open} />
                    <StatusBadge value={b.result} />
                  </div>
                  <p className="mt-1 text-meta text-ink-2 tabular-nums">{rawTimestamp(b.started_at) ?? 'Not started'} · {sourceName(b.source)} · {productName(b.product_id) ?? `Product ${b.product_id}`} v{b.profile_version}</p>
                  <dl className="mt-2 grid grid-cols-5 gap-2 text-center text-meta">
                    {([['Target', b.target], ['Insp.', b.inspected_count], ['Exits', b.exit_count], ['PASS', b.pass_count ?? NOT_RECORDED], ['REJECT', b.reject_count ?? NOT_RECORDED]] as const).map(([k, v]) => (
                      <div key={k} className="min-w-0 rounded-control bg-sunken px-1 py-1.5"><dt className="text-ink-2">{k}</dt><dd className="truncate text-body font-semibold text-ink tabular-nums">{v}</dd></div>
                    ))}
                  </dl>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <StatusOr value={b.execution_status} fallback={NOT_RECORDED} />
                    <StatusOr value={b.quality_status} fallback="NOT_EVALUATED" />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>

      {detail && <BatchDetail detail={detail} productName={productName(detail.batch.product_id)} headingRef={detailRef}
        onClose={() => { requested.current = null; setDetail(null) }} onError={setError} />}
    </div>
  )
}

function LotButton({ batch, loading, onOpen }: { batch: Batch; loading: boolean; onOpen: (id: number) => void }) {
  return (
    <button type="button" onClick={() => void onOpen(batch.id)} aria-busy={loading || undefined}
      className="whitespace-nowrap font-mono font-semibold text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent">
      {batch.lot_number}
    </button>
  )
}

/** Stored status as a badge; a missing legacy value is shown verbatim (NOT_RECORDED / NOT_EVALUATED). */
function StatusOr({ value, fallback }: { value: string | undefined; fallback: string }) {
  return value ? <StatusBadge value={value} variant="soft" /> : <span className="font-mono text-meta text-ink-3">{fallback}</span>
}

function Num({ v, tone = '' }: { v: number | string; tone?: string }) {
  const legacy = typeof v === 'string'
  return <td className={`px-3 py-2 text-right tabular-nums ${legacy ? 'text-meta text-ink-3' : tone}`}>{v}</td>
}

type Cycle = NonNullable<BatchEvents['item_cycles']>[number]

function BatchDetail({ detail, productName, headingRef, onClose, onError }: {
  detail: BatchEvents; productName?: string; headingRef: React.RefObject<HTMLHeadingElement | null>
  onClose: () => void; onError: (m: string) => void
}) {
  const b = detail.batch
  const cycles = [...(detail.item_cycles ?? [])].sort((x, y) => x.item_seq - y.item_seq)
  const events = [...detail.device_events].sort((x, y) => x.device_seq - y.device_seq)
  const count = (pred: (c: Cycle) => boolean) => cycles.filter(pred).length
  const legacy = (v: number | string | undefined | null) => (v === undefined || v === null ? NOT_RECORDED : v)
  const duration = b.duration_ms != null ? `${(b.duration_ms / 1000).toFixed(1)} s` : null

  const download = async (kind: 'batch' | 'items' | 'faults') => {
    try {
      const text = await api.exportText(b.id, kind)
      const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
      const a = document.createElement('a'); a.href = url; a.download = `${kind}.csv`; a.click(); URL.revokeObjectURL(url)
    } catch (e) { onError(e instanceof Error ? e.message : 'export failed') }
  }
  const certificate = async () => {
    try {
      const text = await api.certificate(b.id)
      const w = window.open('', '_blank'); if (w) { w.document.write(text); w.document.close() }
    } catch (e) { onError(e instanceof Error ? e.message : 'certificate failed') }
  }

  return (
    <section aria-label="Batch detail" className="mt-6 scroll-mt-4 rounded-panel border border-line bg-surface shadow-panel">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <h2 ref={headingRef} tabIndex={-1} className="flex flex-wrap items-center gap-2 text-section font-semibold text-ink outline-none">
            <History size={18} aria-hidden className="text-ink-2" />
            <span className="font-mono">{b.lot_number}</span> <span className="font-normal text-ink-2">— batch record</span>
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <StatusBadge value={b.result} size="md" />
            <StatusOr value={b.execution_status} fallback={NOT_RECORDED} />
            <StatusOr value={b.quality_status} fallback="NOT_EVALUATED" />
            <span className="text-helper text-ink-2">· {sourceName(b.source)}</span>
          </div>
        </div>
        <Button variant="dark" size="sm" onClick={onClose}><X size={14} aria-hidden /> Close</Button>
      </header>

      <div className="space-y-6 p-5">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Exports">
          {(['batch', 'items', 'faults'] as const).map((kind) => (
            <Button key={kind} size="sm" onClick={() => void download(kind)}><Download size={14} aria-hidden /> CSV {kind}</Button>
          ))}
          <Button size="sm" variant="primary" onClick={() => void certificate()}><FileText size={14} aria-hidden /> Printable certificate</Button>
          <span className="text-meta text-ink-2">Exports are generated from the stored record.</span>
        </div>

        <KeyValueGrid className="grid-cols-2 md:grid-cols-3 xl:grid-cols-4" items={[
          { label: 'Product · profile', value: `${productName ?? `Product ${b.product_id}`} · v${b.profile_version}` },
          { label: 'Profile hash', value: b.profile_hash ? b.profile_hash.slice(0, 12) : null, mono: true },
          { label: 'Source', value: sourceName(b.source) },
          { label: 'Scenario', value: b.scenario, mono: true },
          { label: 'Target', value: b.target },
          { label: 'Inspected', value: b.inspected_count },
          { label: 'Exits (exit detected)', value: b.exit_count },
          { label: 'In flight', value: b.in_flight },
          { label: 'PASS (route commanded)', value: legacy(b.pass_count) },
          { label: 'REJECT (route commanded)', value: legacy(b.reject_count) },
          { label: 'Unknown', value: legacy(b.unknown_count) },
          { label: 'Reason', value: b.reject_reason ?? '—' },
          { label: 'Started (stored)', value: rawTimestamp(b.started_at) },
          { label: 'Ended (stored)', value: rawTimestamp(b.ended_at) },
          { label: 'Duration', value: duration },
          { label: 'Final drain completed', value: b.final_drain_completed ? 'Yes' : 'No' },
          { label: 'Gate open confirmed (operator)', value: rawTimestamp(b.gate_open_confirmed_at) },
          { label: 'Gate closed confirmed (operator)', value: rawTimestamp(b.gate_closed_confirmed_at) },
        ]} />
        <p className="-mt-3 text-meta text-ink-2">Times are shown as stored, without timezone conversion. Gate confirmations are operator acknowledgements, not sensor readings.</p>

        {detail.fault_events.length > 0 && (
          <div role="alert" className="rounded-panel border border-bad bg-bad-soft p-4 text-ink">
            <p className="flex items-center gap-2 font-semibold text-bad"><AlertTriangle size={18} aria-hidden /> Faults: {detail.fault_events.map((f) => f.code).join(', ')}</p>
            <ul className="mt-2 space-y-1 text-helper">
              {detail.fault_events.map((f) => (
                <li key={f.id}>
                  <strong>{faultLabel(f.code).label}</strong> <span className="font-mono text-meta text-ink-2">{f.code}</span>
                  {f.pocket != null && <> · {pocketLabel(f.pocket)}</>}
                  {f.device_seq != null && <> · seq {f.device_seq}</>}
                  <> · raised {rawTimestamp(f.raised_at)} (stored)</>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-helper">Safe recovery: isolate power before reaching into the mechanism; reconcile any pending item, re-home/purge as required. No automatic resume after fault or disconnect.</p>
          </div>
        )}

        <ItemTimeline cycles={cycles} count={count} />

        <Disclosure title="Device event log" icon={History}
          summary={events.length ? `${events.length} events · seq ${events[0].device_seq}–${events[events.length - 1].device_seq}` : 'No events recorded'}
          bodyClassName="p-0">
          {events.length === 0 ? <p className="p-5 text-helper text-ink-2">No device events were stored for this batch.</p> : (
            <div className="max-h-[28rem] overflow-auto">
              <table className="w-full min-w-[560px] text-left text-helper" aria-label="Device events">
                <thead className="sticky top-0 border-b border-line bg-sunken text-ink-2">
                  <tr><th className="px-4 py-2 font-medium">Seq</th><th className="px-3 py-2 font-medium">Device uptime</th><th className="px-3 py-2 font-medium">Event</th><th className="px-3 py-2 font-medium">Details</th></tr>
                </thead>
                <tbody className="divide-y divide-line text-ink">
                  {events.map((e) => {
                    const l = eventLabel(e.event_type)
                    return (
                      <tr key={e.id}>
                        <td className="px-4 py-1.5 font-mono tabular-nums text-ink-2">{e.device_seq}</td>
                        <td className="px-3 py-1.5 tabular-nums text-ink-2">{deviceUptime(e.payload?.t)}</td>
                        <td className="px-3 py-1.5">{l.label}{l.label !== e.event_type && <span className="ml-1 font-mono text-meta text-ink-3">{e.event_type}</span>}</td>
                        <td className="px-3 py-1.5 text-ink-2">{eventSummary(e.event_type, e.payload ?? {}) || '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Disclosure>
      </div>
    </section>
  )
}

function ItemTimeline({ cycles, count }: { cycles: Cycle[]; count: (p: (c: Cycle) => boolean) => number }) {
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-card font-semibold text-ink">Per-item timeline</h3>
        {cycles.length > 0 && (
          <p className="text-helper text-ink-2 tabular-nums">
            {cycles.length} item cycles · {count((c) => c.classification === 'PASS')} PASS · {count((c) => c.classification === 'REJECT')} REJECT ·{' '}
            {count((c) => c.classification === 'UNKNOWN')} UNKNOWN · {count((c) => c.exit_detected)} exit detected · {count((c) => c.destination_confirmed)} destination confirmed
          </p>
        )}
      </div>
      <p className="mt-1 text-meta text-ink-2">Each item: classified → route commanded → exit detected → destination. Destination is not confirmed without a downstream sensor.</p>
      {cycles.length === 0 ? (
        <div className="mt-3"><EmptyState title="No item cycles recorded">This batch has no stored item cycles.</EmptyState></div>
      ) : (
        <>
          <div className="mt-3 hidden overflow-x-auto rounded-panel border border-line md:block">
            <table className="w-full min-w-[760px] text-left text-helper" aria-label="Item timeline">
              <thead className="border-b border-line bg-sunken text-ink-2">
                <tr>
                  <th className="px-4 py-2 font-medium">Item</th><th className="px-3 py-2 font-medium">Pocket</th>
                  <th className="px-3 py-2 font-medium">Classification</th><th className="px-3 py-2 font-medium">Reason</th>
                  <th className="px-3 py-2 font-medium">Route commanded</th><th className="px-3 py-2 font-medium">Exit</th>
                  <th className="px-3 py-2 font-medium">Destination</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-ink">
                {cycles.map((c) => (
                  <tr key={c.item_seq}>
                    <td className="px-4 py-2 font-mono tabular-nums">#{c.item_seq}</td>
                    <td className="px-3 py-2 font-semibold">{pocketLabel(c.pocket)}</td>
                    <td className="px-3 py-2">{c.classification ? <StatusBadge value={c.classification} /> : <span className="text-meta text-ink-3">{NOT_RECORDED}</span>}</td>
                    <td className="px-3 py-2"><Coded code={c.classification_reason} label={reasonLabel(c.classification_reason).label} /></td>
                    <td className="px-3 py-2"><Route c={c} /></td>
                    <td className="px-3 py-2"><Exit c={c} /></td>
                    <td className="px-3 py-2 text-ink-2">{c.destination_confirmed ? 'confirmed' : 'not confirmed (no downstream sensor)'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ol className="mt-3 space-y-2 md:hidden" aria-label="Item timeline (cards)">
            {cycles.map((c) => (
              <li key={c.item_seq} className="rounded-panel border border-line p-3 text-helper">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink"><span className="font-mono">#{c.item_seq}</span> · {pocketLabel(c.pocket)}</span>
                  {c.classification ? <StatusBadge value={c.classification} /> : <span className="text-meta text-ink-3">{NOT_RECORDED}</span>}
                </div>
                <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-ink-2">
                  <dt>Reason</dt><dd className="text-ink"><Coded code={c.classification_reason} label={reasonLabel(c.classification_reason).label} /></dd>
                  <dt>Route</dt><dd className="text-ink"><Route c={c} /></dd>
                  <dt>Exit</dt><dd className="text-ink"><Exit c={c} /></dd>
                  <dt>Destination</dt><dd>{c.destination_confirmed ? 'confirmed' : 'not confirmed (no downstream sensor)'}</dd>
                </dl>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  )
}

function Route({ c }: { c: Cycle }) {
  if (!c.route) return <span className="text-ink-3">—</span>
  return (
    <span className="block">
      <span className="inline-flex items-center gap-1 font-semibold"><ArrowRight size={13} aria-hidden className="text-ink-3" />{c.route}</span>
      {c.servo_state && <span className="block text-meta text-ink-2"><Coded code={c.servo_state} label={servoStateLabel(c.servo_state).label} /></span>}
    </span>
  )
}

function Exit({ c }: { c: Cycle }) {
  return c.exit_detected
    ? <span className="inline-flex items-center gap-1 whitespace-nowrap text-ok"><Check size={13} aria-hidden />exit detected{c.pulse_ms != null && <span className="text-meta text-ink-2">({c.pulse_ms} ms pulse)</span>}</span>
    : <span className="inline-flex items-center gap-1 whitespace-nowrap text-warn"><Minus size={13} aria-hidden />no exit</span>
}

function Coded({ code, label }: { code: string | null | undefined; label: string }) {
  if (!code) return <span className="text-ink-3">—</span>
  return <span>{label}{label !== code && <span className="ml-1 font-mono text-meta text-ink-3">{code}</span>}</span>
}
