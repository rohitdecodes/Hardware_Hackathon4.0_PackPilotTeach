import type { ReactNode } from 'react'
import { AlertTriangle, Check, Circle, CircleDot } from 'lucide-react'

export type StepStatus = 'done' | 'current' | 'blocked' | 'pending'

export interface Step {
  key: string
  label: string
  status: StepStatus
  /** Optional detail shown under the status, e.g. the chosen value or why the step is blocked. */
  detail?: ReactNode
}

const STATUS_TEXT: Record<StepStatus, string> = { done: 'Done', current: 'Next', blocked: 'Blocked', pending: 'Waiting' }
const STATUS_ICON = { done: Check, current: CircleDot, blocked: AlertTriangle, pending: Circle }

const CELL: Record<StepStatus, string> = {
  done: 'bg-surface text-ink',
  current: 'bg-accent text-white',
  blocked: 'bg-warn-soft text-ink',
  pending: 'bg-surface text-ink-2',
}
const STATUS_CLS: Record<StepStatus, string> = {
  done: 'text-ok', current: 'text-white', blocked: 'text-warn', pending: 'text-ink-3',
}

/**
 * Display-only progress through a fixed sequence. It never triggers actions:
 * callers derive each status from existing state, and the real buttons stay
 * where they are. Status is always spelled out, never colour alone.
 */
export function Stepper({ steps, label, className = '' }: { steps: Step[]; label: string; className?: string }) {
  return (
    <ol aria-label={label}
      className={`grid gap-px overflow-hidden rounded-panel border border-line bg-line shadow-panel sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 ${className}`}>
      {steps.map((s, i) => {
        const Icon = STATUS_ICON[s.status]
        return (
          <li key={s.key} aria-current={s.status === 'current' ? 'step' : undefined} className={`min-w-0 px-4 py-3 ${CELL[s.status]}`}>
            <p className="flex items-baseline gap-2 text-card font-semibold">
              <span className={`tabular-nums ${s.status === 'current' ? 'text-white/80' : 'text-ink-3'}`}>{String(i + 1).padStart(2, '0')}</span>
              <span className="min-w-0">{s.label}</span>
            </p>
            <p className={`mt-1 flex items-start gap-1.5 text-helper font-medium ${STATUS_CLS[s.status]}`}>
              <Icon size={14} aria-hidden className="mt-[3px] shrink-0" />
              <span className="min-w-0">
                {STATUS_TEXT[s.status]}
                {s.detail != null && s.detail !== '' && <span className={s.status === 'current' ? 'text-white' : 'text-ink-2'}> · {s.detail}</span>}
              </span>
            </p>
          </li>
        )
      })}
    </ol>
  )
}
