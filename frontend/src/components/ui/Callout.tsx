import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { Tone } from './tones'
import { TONE_SOFT } from './tones'

interface Props {
  tone: Tone
  icon?: LucideIcon
  role?: 'status' | 'alert'
  className?: string
  children: ReactNode
}

/** Inline banner for mode, warning and error messages. Text is passed through unchanged. */
export function Callout({ tone, icon: Icon, role, className = '', children }: Props) {
  return (
    <div role={role} className={`flex items-start gap-2.5 rounded-panel border px-3.5 py-2.5 text-sm ${TONE_SOFT[tone]} ${className}`}>
      {Icon && <Icon size={16} aria-hidden className="mt-0.5 shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
