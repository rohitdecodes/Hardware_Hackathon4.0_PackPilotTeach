import type { ReactNode } from 'react'
import type { Tone } from './tones'
import { TONE_DOT } from './tones'

interface Props {
  label: string
  value: ReactNode
  unit?: string
  hint?: ReactNode
  tone?: Tone
  size?: 'md' | 'lg'
}

/** Labelled numeric reading. Values use tabular figures so columns of counters line up. */
export function Metric({ label, value, unit, hint, tone, size = 'md' }: Props) {
  return (
    <div className="rounded-panel border border-line bg-surface px-3.5 py-3">
      <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-ink-2">
        {tone && <span aria-hidden className={`size-2 rounded-sm ${TONE_DOT[tone]}`} />}
        {label}
      </p>
      <p className={`mt-1 font-semibold tabular-nums text-ink ${size === 'lg' ? 'text-3xl' : 'text-2xl'}`}>
        {value}{unit && <span className="ml-1 text-sm font-medium text-ink-2">{unit}</span>}
      </p>
      {hint && <p className="mt-0.5 text-xs text-ink-3">{hint}</p>}
    </div>
  )
}
