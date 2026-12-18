import { useEffect, useState } from 'react'
import { BarChart3, FlaskConical } from 'lucide-react'
import { api } from '../../services/api'
import { faultLabel, reasonLabel } from '../../lib/labels'
import { Panel } from '../../components/ui/Panel'
import { Metric, StatGroup } from '../../components/ui/Metric'
import { Disclosure } from '../../components/ui/Disclosure'

/** `/api/analytics` response (computed by the backend from stored records). Fields may be absent on older backends. */
export interface Analytics {
  batches?: number; completed?: number; inspected?: number; exits?: number
  pass_count?: number; reject_count?: number; unknown_count?: number
  /** PASS + REJECT + UNKNOWN items (U8: the yield / reject-rate denominator). Absent on older backends. */
  classified?: number
  /** null = not evaluated (no classified items / no run time recorded), never 0. */
  reject_rate?: number | null; yield?: number | null; throughput_per_min?: number | null
  fault_count?: number
  /** Records without stored inspected / exit counts (Phase 1), and with inspected items but no classification. */
  records_missing_counts?: number; records_without_classification?: number
  faults_by_code?: Record<string, number>; reject_reasons?: Record<string, number>
  per_pocket?: Record<string, Record<string, number>>; batches_by_source?: Record<string, number>
}

type State = { kind: 'loading' } | { kind: 'error' } | { kind: 'ok'; data: Analytics }

const pct = (v: number | null | undefined) => (typeof v === 'number' ? (v * 100).toFixed(1) : '—')
/** A rate the backend did not evaluate (null) is said so in words, never shown as 0 %. */
const rate = (v: number | null | undefined) =>
  v === null ? { value: 'Not evaluated', unit: undefined } : { value: pct(v), unit: typeof v === 'number' ? '%' : undefined }
const num = (v: number | undefined) => (typeof v === 'number' ? v : '—')
const CLASSES = ['PASS', 'REJECT', 'UNKNOWN'] as const
/** Item cycles with no stored classification (backend key); not UNKNOWN, which the device reports. Shown only when present. */
const NOT_CLASSIFIED = 'NOT_CLASSIFIED'
const CLASS_BAR: Record<string, string> = { PASS: 'bg-ok', REJECT: 'bg-bad', UNKNOWN: 'bg-neutral', [NOT_CLASSIFIED]: 'border border-dashed border-ink-3 bg-surface' }
const CLASS_GLYPH: Record<string, string> = { PASS: '✓', REJECT: '✕', UNKNOWN: '?', [NOT_CLASSIFIED]: '–' }
const CLASS_LABEL: Record<string, string> = { [NOT_CLASSIFIED]: 'Not classified' }
const classLabel = (c: string) => CLASS_LABEL[c] ?? c

/**
 * U6: read-only presentation of `/api/analytics`. No value is calculated here
 * except bar widths; every number is the backend's, from stored records only.
 * `refreshKey` re-reads it when the batch list changes.
 */
export function AnalyticsPanel({ refreshKey }: { refreshKey: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' })
  useEffect(() => {
    let cancelled = false
    api.analytics()
      .then((d) => { if (!cancelled) setState({ kind: 'ok', data: d as Analytics }) })
      .catch(() => { if (!cancelled) setState({ kind: 'error' }) })
    return () => { cancelled = true }
  }, [refreshKey])

  if (state.kind !== 'ok') {
    return (
      <Panel title="Analytics" aria-label="Analytics summary" className="mb-6">
        <p className="text-helper text-ink-2" role="status">{state.kind === 'loading' ? 'Loading analytics…' : 'Analytics unavailable: the backend did not return stored-record analytics.'}</p>
      </Panel>
    )
  }
  const a = state.data
  const sources = a.batches_by_source ?? {}
  const sim = sources.simulator ?? 0
  const hw = sources.hardware ?? 0
  const sourceText = Object.entries(sources).map(([k, v]) => `${v} ${k}`).join(' · ') || 'no records'
  // An older backend without `classified` still divides by inspected items; say what was used.
  const denom = typeof a.classified === 'number' ? `${a.classified} classified items` : 'inspected'
  const yieldRate = rate(a.yield)
  const rejectRate = rate(a.reject_rate)
  const missing = a.records_missing_counts ?? 0
  const unclassified = a.records_without_classification ?? 0

  return (
    <Panel title={<span className="inline-flex items-center gap-2"><BarChart3 size={18} aria-hidden className="text-ink-2" />Analytics</span>}
      aria-label="Analytics summary" className="mb-6"
      description="Computed by the backend from stored batch records only. All sources combined."
      actions={<span className="text-helper text-ink-2 tabular-nums">{num(a.batches)} batch records · {sourceText}</span>}>
      {(a.batches ?? 0) === 0 ? (
        <p className="text-helper text-ink-2">No stored batch records yet. Analytics appear after batches are run.</p>
      ) : (
        <>
          {sim > 0 && (
            <p className="mb-4 flex items-start gap-2 rounded-control border border-sim/40 bg-sim-soft px-3 py-2 text-helper text-ink">
              <FlaskConical size={16} aria-hidden className="mt-0.5 shrink-0 text-sim" />
              {hw > 0 ? `Includes ${sim} simulator and ${hw} hardware batch records.` : `All ${sim} records are from the simulator.`} Simulator results validate the software only; they are not hardware or sorting evidence.
            </p>
          )}
          <StatGroup className="grid-cols-2 sm:grid-cols-4 xl:grid-cols-8">
            <Metric label="Batch records" value={num(a.batches)} hint={`${num(a.completed)} completed`} />
            <Metric label="Inspected" value={num(a.inspected)} />
            <Metric label="Exits (exit detected)" value={num(a.exits)}
              hint={typeof a.throughput_per_min === 'number' ? `${a.throughput_per_min.toFixed(1)}/min of run time` : undefined} />
            <Metric label="PASS (route commanded)" tone="ok" value={num(a.pass_count)} />
            <Metric label="REJECT (route commanded)" tone="bad" value={num(a.reject_count)} />
            <Metric label="Yield" value={yieldRate.value} unit={yieldRate.unit} hint={`PASS ÷ ${denom}`} />
            <Metric label="Reject rate" value={rejectRate.value} unit={rejectRate.unit} hint={`REJECT ÷ ${denom}`} />
            <Metric label="Faults" tone={(a.fault_count ?? 0) > 0 ? 'bad' : undefined} value={num(a.fault_count)} />
          </StatGroup>
          <p className="mt-2 text-meta text-ink-2">Yield and reject rate use route-commanded classifications, not destination-confirmed sorting (no downstream sensor). Faulted and aborted batches are included.</p>
          {(unclassified > 0 || missing > 0) && (
            <p className="mt-1 text-meta text-ink-2" data-testid="analytics-legacy-note">
              {unclassified > 0 && `${unclassified} batch record${unclassified === 1 ? ' has' : 's have'} inspected items but no stored PASS / REJECT classification (older or non-sorting batches); those items are not in yield or reject rate. `}
              {missing > 0 && `${missing} older record${missing === 1 ? ' does' : 's do'} not store inspected / exit counts; they are left out of the totals (not recorded, not zero).`}
            </p>
          )}

          <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <PocketChart perPocket={a.per_pocket ?? {}} />
            <div className="grid content-start gap-6">
              <CountBars title="REJECT reasons" empty="No REJECT classifications recorded." counts={a.reject_reasons ?? {}} label={(c) => reasonLabel(c).label} />
              <CountBars title="Faults by code" empty="No faults recorded." counts={a.faults_by_code ?? {}} label={(c) => faultLabel(c).label} tone="bg-bad" />
            </div>
          </div>
        </>
      )}
    </Panel>
  )
}

/** Item classifications per pocket, as stacked horizontal bars on one shared scale, plus a table view. */
function PocketChart({ perPocket }: { perPocket: Record<string, Record<string, number>> }) {
  const pockets = Array.from({ length: 8 }, (_, i) => `P${i + 1}`)
  const total = (p: string) => Object.values(perPocket[p] ?? {}).reduce((s, n) => s + n, 0)
  const max = Math.max(1, ...pockets.map(total))
  const any = pockets.some((p) => total(p) > 0)
  const classes: string[] = pockets.some((p) => (perPocket[p]?.[NOT_CLASSIFIED] ?? 0) > 0) ? [...CLASSES, NOT_CLASSIFIED] : [...CLASSES]
  return (
    <figure className="min-w-0">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-card font-semibold text-ink">Item classifications by pocket</span>
        <span className="flex flex-wrap gap-3 text-meta text-ink-2" aria-label="Legend">
          {classes.map((c) => <span key={c} className="inline-flex items-center gap-1.5"><span aria-hidden className={`size-2.5 rounded-sm ${CLASS_BAR[c]}`} />{CLASS_GLYPH[c]} {classLabel(c)}</span>)}
        </span>
      </figcaption>
      {!any ? <p className="mt-3 text-helper text-ink-2">No item cycles recorded.</p> : (
        <div className="mt-3 space-y-1.5" role="img" aria-label={`Item classifications per pocket: ${pockets.map((p) => `${p} ${classes.map((c) => `${perPocket[p]?.[c] ?? 0} ${classLabel(c)}`).join(', ')}`).join('; ')}`}>
          {pockets.map((p) => {
            const t = total(p)
            return (
              <div key={p} className="grid grid-cols-[2.25rem_minmax(0,1fr)_2.5rem] items-center gap-2 text-meta">
                <span className="font-semibold text-ink">{p}</span>
                <span className="flex h-4 gap-0.5 rounded bg-sunken" style={{ width: `${Math.max(t > 0 ? 2 : 0, (t / max) * 100)}%` }}>
                  {classes.map((c) => {
                    const n = perPocket[p]?.[c] ?? 0
                    return n > 0 ? <span key={c} title={`${p}: ${n} ${classLabel(c)}`} className={`h-full rounded-[3px] ${CLASS_BAR[c]}`} style={{ flexGrow: n }} /> : null
                  })}
                </span>
                <span className="text-right text-ink-2 tabular-nums">{t}</span>
              </div>
            )
          })}
          <p className="pt-1 text-meta text-ink-2">Bar length = item cycles in that pocket (shared scale; longest = {max}).</p>
        </div>
      )}
      {any && (
        <Disclosure title="Table view" className="mt-3 shadow-none" bodyClassName="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-helper" aria-label="Item classifications by pocket (table)">
              <thead className="border-b border-line bg-sunken text-ink-2">
                <tr><th className="px-4 py-2 font-medium">Pocket</th>{classes.map((c) => <th key={c} className="px-3 py-2 text-right font-medium">{classLabel(c)}</th>)}<th className="px-3 py-2 text-right font-medium">Total</th></tr>
              </thead>
              <tbody className="divide-y divide-line text-ink tabular-nums">
                {pockets.map((p) => (
                  <tr key={p}><td className="px-4 py-1.5 font-semibold">{p}</td>{classes.map((c) => <td key={c} className="px-3 py-1.5 text-right">{perPocket[p]?.[c] ?? 0}</td>)}<td className="px-3 py-1.5 text-right">{total(p)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Disclosure>
      )}
    </figure>
  )
}

function CountBars({ title, counts, label, empty, tone = 'bg-accent' }: {
  title: string; counts: Record<string, number>; label: (code: string) => string; empty: string; tone?: string
}) {
  const rows = Object.entries(counts).sort((x, y) => y[1] - x[1])
  const max = Math.max(1, ...rows.map(([, n]) => n))
  return (
    <section aria-label={title} className="min-w-0">
      <h3 className="text-card font-semibold text-ink">{title}</h3>
      {rows.length === 0 ? <p className="mt-2 text-helper text-ink-2">{empty}</p> : (
        <ul className="mt-2 space-y-2">
          {rows.map(([code, n]) => (
            <li key={code} className="text-meta">
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 text-ink">{label(code)}{label(code) !== code && <span className="ml-1 font-mono text-ink-3">{code}</span>}</span>
                <span className="font-semibold text-ink tabular-nums">{n}</span>
              </div>
              <span aria-hidden className="mt-1 block h-2 rounded-full bg-sunken">
                <span className={`block h-full rounded-full ${tone}`} style={{ width: `${(n / max) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
