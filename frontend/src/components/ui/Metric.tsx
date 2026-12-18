import type { ReactNode } from 'react'
import type { Tone } from './tones'
import { TONE_DOT } from './tones'

/** Value colour for semantic tones; the label always carries the meaning as text. */
const VALUE_TONE: Partial<Record<Tone, string>> = { ok: 'text-ok', bad: 'text-bad', warn: 'text-warn' }

interface Props {
  label: string
  value: ReactNode
  unit?: string
  hint?: ReactNode
  tone?: Tone
  size?: 'md' | 'lg'
  /** No cell padding, for a single reading placed directly in a padded panel. */
  flush?: boolean
}

/**
 * Labelled numeric reading as a borderless stat cell. Place several inside a
 * `StatGroup` to get hairline dividers instead of nested bordered cards.
 * Values use tabular figures so columns of counters line up.
 */
export function Metric({ label, value, unit, hint, tone, size = 'md', flush = false }: Props) {
  return (
    // Column layout + justify-between: in a StatGroup row, values stay aligned even when one label wraps.
    <div className={`flex min-w-0 flex-col justify-between bg-surface ${flush ? '' : 'px-4 py-3.5'}`}>
      <p className="flex items-start gap-1.5 text-helper font-medium text-ink-2">
        {tone && <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-sm ${TONE_DOT[tone]}`} />}
        {label}
      </p>
      <p className={`mt-1.5 font-semibold tabular-nums ${(tone && VALUE_TONE[tone]) || 'text-ink'} ${size === 'lg' ? 'text-hero' : 'text-stat'}`}>
        {value}{unit && <span className="ml-1 text-helper font-medium text-ink-2">{unit}</span>}
      </p>
      {hint && <p className="mt-1 text-meta text-ink-3">{hint}</p>}
    </div>
  )
}

/** Grid of stat cells separated by 1px hairlines (the gap shows the line colour). Pass grid-cols-* via className. */
export function StatGroup({ className = '', children }: { className?: string; children: ReactNode }) {
  return (
    <div className={`grid gap-px overflow-hidden rounded-panel border border-line bg-line ${className}`}>
      {children}
    </div>
  )
}
