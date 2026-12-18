interface Props {
  label: string
  /** Completed count (e.g. exited items). */
  value: number
  total: number
  /** Optional items in progress, drawn as a lighter segment after `value`. */
  inFlight?: number
  className?: string
}

/**
 * Count-based progress bar. Counts are always printed as text; the bar is a
 * supplement. With no target (total <= 0) no bar is drawn.
 */
export function ProgressBar({ label, value, total, inFlight = 0, className = '' }: Props) {
  const hasTotal = total > 0
  const pct = hasTotal ? Math.min(100, (value / total) * 100) : 0
  const flightPct = hasTotal ? Math.min(100 - pct, (inFlight / total) * 100) : 0
  const text = hasTotal ? `${value} of ${total}${inFlight > 0 ? `, ${inFlight} in flight` : ''}` : 'No target'
  return (
    <div className={className}>
      <div className="flex items-baseline justify-between gap-3 text-helper">
        <span className="font-medium text-ink-2">{label}</span>
        <span className="tabular-nums text-ink-2">
          <span className="font-semibold text-ink">{value}</span>{hasTotal && <> / {total}</>}
          {inFlight > 0 && <span className="text-ink-2"> · {inFlight} in flight</span>}
        </span>
      </div>
      {hasTotal && (
        <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(value, total)} aria-valuetext={text}
          className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-neutral-soft">
          <span className="h-full bg-accent transition-[width] duration-200" style={{ width: `${pct}%` }} />
          {flightPct > 0 && <span className="h-full bg-accent/35 transition-[width] duration-200" style={{ width: `${flightPct}%` }} />}
        </div>
      )}
    </div>
  )
}
