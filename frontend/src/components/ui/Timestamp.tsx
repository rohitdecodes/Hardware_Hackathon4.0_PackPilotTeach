import { formatTimestamp, formatUtc, isoWithOffset } from '../../lib/time'

/** F7: a backend (UTC) timestamp in local time with its UTC offset; the UTC value is the tooltip. */
export function Timestamp({ iso, fallback = null }: { iso: string | null | undefined; fallback?: string | null }) {
  const text = formatTimestamp(iso)
  if (!text) return fallback === null ? null : <>{fallback}</>
  return <time dateTime={isoWithOffset(iso)} title={formatUtc(iso) ?? undefined} className="tabular-nums">{text}</time>
}
