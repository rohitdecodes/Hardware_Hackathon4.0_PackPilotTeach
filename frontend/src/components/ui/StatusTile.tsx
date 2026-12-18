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
}

/** Compact labelled status reading for status strips. The tone dot is decorative; the value text carries the meaning. */
export function StatusTile({ label, icon: Icon, tone, children, hint }: Props) {
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-panel border border-line bg-surface px-4 py-3">
      {Icon && (
        <span aria-hidden className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-control bg-sunken text-ink-2">
          <Icon size={16} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium uppercase tracking-wide text-ink-2">{label}</p>
        <div className="mt-1 flex min-w-0 items-center gap-2 text-[15px] font-semibold text-ink">
          {tone && <span aria-hidden className={`size-2 shrink-0 rounded-full ${TONE_DOT[tone]}`} />}
          <span className="min-w-0 break-words">{children}</span>
        </div>
        {hint && <div className="mt-0.5 text-xs text-ink-3">{hint}</div>}
      </div>
    </div>
  )
}
