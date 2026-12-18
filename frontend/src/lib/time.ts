/**
 * F7: backend timestamps are UTC. The API now sends an explicit offset
 * (`+00:00`); records read before that fix may have none, and are UTC by
 * construction, so a value without an offset is read as UTC — never as local.
 * Display is local time with the UTC offset shown, so no time is ambiguous.
 */
const HAS_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/i

/** Parse an API timestamp; a value without an offset is UTC. Invalid → null. */
export function parseApiTime(iso: string | null | undefined): Date | null {
  if (!iso) return null
  const d = new Date(HAS_OFFSET.test(iso) ? iso : `${iso}Z`)
  return Number.isNaN(d.getTime()) ? null : d
}

function parts(d: Date, timeZone?: string) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset',
  })
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]))
  const raw = p.timeZoneName ?? 'GMT'
  const zone = /^GMT([+-]0(:00)?)?$/.test(raw) ? 'UTC' : raw.replace(/^GMT/, 'UTC')
  return { text: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`, zone }
}

/** `2026-12-18 10:49:31 UTC+5:30` in the viewer's (or the given) time zone; null when missing or invalid. */
export function formatTimestamp(iso: string | null | undefined, timeZone?: string): string | null {
  const d = parseApiTime(iso)
  if (!d) return iso ? iso : null // never hide a value we could not parse
  const { text, zone } = parts(d, timeZone)
  return `${text} ${zone}`
}

/** The same instant in UTC, e.g. for a tooltip / export reference. */
export function formatUtc(iso: string | null | undefined): string | null {
  return formatTimestamp(iso, 'UTC')
}

/** ISO string with an explicit offset, for `<time dateTime>`. */
export function isoWithOffset(iso: string | null | undefined): string | undefined {
  return parseApiTime(iso)?.toISOString()
}
