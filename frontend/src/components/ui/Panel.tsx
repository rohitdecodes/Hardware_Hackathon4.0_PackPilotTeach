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

/** Bordered working surface with an optional header row. Padding 20px; title at the section size. */
export function Panel({ title, description, actions, className = '', bodyClassName = 'p-5', children, ...rest }: PanelProps) {
  return (
    <section aria-label={rest['aria-label']} className={`rounded-panel border border-line bg-surface shadow-panel ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            {title && <h2 className="text-section text-ink">{title}</h2>}
            {description && <p className="mt-1 text-helper text-ink-2">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  )
}

/** Page title row: one h1, optional supporting line, context chips (batch / profile / state) and actions. */
export function PageHeader({ title, description, context, actions }: { title: string; description?: ReactNode; context?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-page tracking-tight text-ink">{title}</h1>
        {description && <div className="mt-1.5 text-body text-ink-2">{description}</div>}
      </div>
      {(context || actions) && (
        <div className="flex flex-wrap items-center gap-2">
          {context}
          {actions}
        </div>
      )}
    </div>
  )
}

/** Neutral placeholder for empty lists and unavailable data. */
export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-panel border border-dashed border-line-strong bg-sunken px-5 py-8 text-center">
      <p className="text-card font-semibold text-ink">{title}</p>
      {children && <div className="mt-1.5 text-helper text-ink-2">{children}</div>}
    </div>
  )
}
