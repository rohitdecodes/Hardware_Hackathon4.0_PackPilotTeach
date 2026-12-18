import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { Tone } from './tones'
import { TONE_DOT } from './tones'

interface Props {
  label: string
  icon?: LucideIcon
  tone?: Tone
  children: ReactNode
  hint?: ReactNode
  /** `card`: standalone bordered tile. `cell`: borderless, for a divided strip (parent draws the frame). */
  variant?: 'card' | 'cell'
}

/** Compact labelled status reading for status strips. The tone dot is decorative; the value text carries the meaning. */
export function StatusTile({ label, icon: Icon, tone, children, hint, variant = 'card' }: Props) {
  return (
    <div className={`flex min-w-0 items-start gap-3 bg-surface px-4 py-3.5 ${variant === 'card' ? 'rounded-panel border border-line shadow-panel' : ''}`}>
      {Icon && (
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-control bg-sunken text-ink-2">
          <Icon size={16} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-helper font-medium text-ink-2">{label}</p>
        <div className="mt-1.5 flex min-w-0 items-center gap-2 text-section text-ink">
          {tone && <span aria-hidden className={`size-2 shrink-0 rounded-full ${TONE_DOT[tone]}`} />}
          <span className="min-w-0 break-words">{children}</span>
        </div>
        {hint && <div className="mt-1 text-meta text-ink-3">{hint}</div>}
      </div>
    </div>
  )
}
