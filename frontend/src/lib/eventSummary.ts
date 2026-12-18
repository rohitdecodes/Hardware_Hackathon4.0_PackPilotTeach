import { eventLabel, faultLabel, reasonLabel, servoStateLabel } from './labels'
import { pocketLabel } from './pocket'

type Payload = Record<string, unknown>

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const item = (p: Payload) => (num(p.item_seq) != null ? `Item #${p.item_seq}` : 'Item')
const at = (p: Payload, key = 'pocket') => (num(p[key]) != null ? ` at ${pocketLabel(num(p[key]))}` : '')

/**
 * One-line, operator-readable summary of a device event, built only from
 * fields present in the payload. Returns '' when there is nothing to add to
 * the event name. The raw payload remains available separately.
 */
export function eventSummary(type: string, p: Payload): string {
  switch (type) {
    case 'INSPECT_PRESENT': return `${item(p)} present${at(p)}`
    case 'POCKET_EMPTY': return `Empty${at(p)}`
    case 'FEELER_TRIP': return `Feeler tripped${at(p)}${num(p.item_seq) != null ? ` (item #${p.item_seq})` : ''}`
    case 'ITEM_CLASSIFIED': {
      const reason = str(p.reason)
      return `${item(p)}${at(p)}: ${str(p.classification) ?? '—'}${reason ? ` — ${reasonLabel(reason).label}` : ''}`
    }
    case 'SERVO_ROUTE':
      return `${item(p)}${at(p)}: ${str(p.route) ?? '—'} route, ${servoStateLabel(str(p.servo_state)).label.toLowerCase()}`
    case 'EXIT_CONFIRMED': return `${item(p)} exit detected${at(p)}`
    case 'NO_EXIT_TIMEOUT': return `No exit${at(p)}${num(p.waited_ms) != null ? ` after ${p.waited_ms} ms` : ''}`
    case 'EXTRA_EXIT': return 'Exit pulse with no matching item'
    case 'BATCH_PROGRESS':
      return `Inspected ${p.inspected ?? '—'} / ${p.target ?? '—'} · exited ${p.exits ?? '—'} · in flight ${p.in_flight ?? '—'}`
    case 'GATE_CLOSE_REQUIRED': return `Inspected ${p.inspected ?? '—'} / ${p.target ?? '—'} · exited ${p.exits ?? '—'}`
    case 'DRAIN_FINAL_ITEM': return `Pending item${at(p, 'pending_pocket')}`
    case 'BATCH_START': return `Target ${p.target ?? '—'}`
    case 'BATCH_PASS':
    case 'BATCH_REJECT': return `Exited ${p.exits ?? '—'} / ${p.target ?? '—'}${str(p.reason) ? ` · ${p.reason}` : ''}`
    case 'FAULT': return `${faultLabel(str(p.code)).label}${at(p)}`
    case 'STATE':
    case 'HB': return `State ${str(p.state) ?? '—'}${num(p.pocket) != null ? ` · ${pocketLabel(num(p.pocket))}` : ''}`
    case 'DEVICE_READY': return [str(p.fw) && `FW ${p.fw}`, str(p.device_id)].filter(Boolean).join(' · ')
    default: return ''
  }
}

/** Device uptime from the event `t` field (ms since device boot; not wall-clock time). */
export function deviceUptime(t: unknown): string {
  const ms = num(t)
  return ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`
}

export { eventLabel }
