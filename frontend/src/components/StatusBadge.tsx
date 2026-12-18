import type { Tone } from './ui/tones'
import { TONE_DOT, TONE_PILL, TONE_SOFT } from './ui/tones'

/**
 * Maps existing machine states, batch results and outcome values to a tone.
 * Presentation only: the displayed text is always the original value.
 */
const TONES: Record<string, Tone> = {
  // machine states
  READY: 'ok', BATCH_COMPLETE: 'ok', RUNNING: 'info', HOMING: 'info', BOOT: 'neutral', TEACH: 'info', PURGING: 'warn',
  GATE_CLOSE_REQUIRED: 'warn', DRAIN_FINAL_ITEM: 'warn', DRAINING: 'warn', PAUSED: 'warn',
  FAULT: 'bad', DISCONNECTED: 'neutral',
  // batch results
  CREATED: 'neutral', PASS: 'ok', REJECT: 'bad', INCONSISTENT: 'bad', ABORTED: 'bad', CONNECTION_LOST: 'bad',
  // execution / quality outcomes
  COMPLETED: 'ok', FAULTED: 'bad', UNRESOLVED: 'warn',
  ALL_PASS: 'ok', REJECTS_PRESENT: 'warn', NOT_EVALUATED: 'neutral', NOT_RECORDED: 'neutral',
  // per-item classification
  UNKNOWN: 'neutral',
}

export function statusTone(value: string): Tone {
  return TONES[value] ?? 'neutral'
}

/**
 * `outlined` (default) is the primary weight, for machine state and batch result.
 * `soft` is a lighter pill for secondary statuses (execution, quality, classification).
 */
export function StatusBadge({ value, variant = 'outlined' }: { value: string; variant?: 'outlined' | 'soft' }) {
  const tone = statusTone(value)
  const look = variant === 'soft' ? `border-transparent ${TONE_PILL[tone]}` : TONE_SOFT[tone]
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-control border px-2 py-0.5 text-meta font-semibold tracking-wide ${look}`}>
      <span aria-hidden className={`size-1.5 rounded-full ${TONE_DOT[tone]}`} /> {value.replaceAll('_', ' ')}
    </span>
  )
}
