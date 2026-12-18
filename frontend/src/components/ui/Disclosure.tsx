import { useId, useState, type ReactNode } from 'react'
import { ChevronDown, type LucideIcon } from 'lucide-react'

interface Props {
  title: ReactNode
  /** Short one-line status shown next to the title while collapsed or expanded. */
  summary?: ReactNode
  icon?: LucideIcon
  defaultOpen?: boolean
  className?: string
  bodyClassName?: string
  children: ReactNode
}

/**
 * Collapsible panel. The body stays mounted while collapsed (`hidden`), so
 * unsaved form input and component state survive toggling.
 */
export function Disclosure({ title, summary, icon: Icon, defaultOpen = false, className = '', bodyClassName = 'p-5', children }: Props) {
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  return (
    <section aria-labelledby={`${id}-title`} className={`rounded-panel border border-line bg-surface shadow-panel ${className}`}>
      <h2 className="text-section">
        <button type="button" aria-expanded={open} aria-controls={`${id}-body`}
          aria-labelledby={`${id}-title`} aria-describedby={summary ? `${id}-summary` : undefined}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-panel px-5 py-4 text-left hover:bg-sunken">
          {Icon && <Icon size={18} aria-hidden className="shrink-0 text-ink-2" />}
          <span id={`${id}-title`} className="text-ink">{title}</span>
          {summary && <span id={`${id}-summary`} className="text-helper font-normal text-ink-2">{summary}</span>}
          <span className="ml-auto inline-flex items-center gap-1.5 text-helper font-semibold text-ink-2">
            {open ? 'Collapse' : 'Expand'}
            <ChevronDown size={16} aria-hidden className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          </span>
        </button>
      </h2>
      <div id={`${id}-body`} hidden={!open} className={`border-t border-line ${bodyClassName}`}>{children}</div>
    </section>
  )
}
