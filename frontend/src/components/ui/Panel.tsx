import type { ReactNode } from 'react'

interface PanelProps {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  'aria-label'?: string
  className?: string
  bodyClassName?: string
  children: ReactNode
}

/** Bordered working surface with an optional header row. */
export function Panel({ title, description, actions, className = '', bodyClassName = 'p-4', children, ...rest }: PanelProps) {
  return (
    <section aria-label={rest['aria-label']} className={`rounded-panel border border-line bg-surface ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3">
          <div className="min-w-0">
            {title && <h2 className="text-[15px] font-semibold text-ink">{title}</h2>}
            {description && <p className="mt-0.5 text-[13px] text-ink-2">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  )
}

/** Page title row: one h1, optional supporting line and actions. */
export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
        {description && <div className="mt-1 text-sm text-ink-2">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** Neutral placeholder for empty lists and unavailable data. */
export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-panel border border-dashed border-line-strong bg-sunken px-5 py-8 text-center">
      <p className="text-sm font-semibold text-ink">{title}</p>
      {children && <div className="mt-1 text-[13px] text-ink-2">{children}</div>}
    </div>
  )
}
