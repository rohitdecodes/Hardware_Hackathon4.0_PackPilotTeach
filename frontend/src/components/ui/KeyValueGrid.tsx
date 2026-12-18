import type { ReactNode } from 'react'

export interface KeyValue {
  label: string
  value: ReactNode
  /** Identifiers (device ID, firmware, port) only. */
  mono?: boolean
}

/** Shown for any value the device or backend did not report. Never substitute an invented value. */
export const NOT_REPORTED = 'Not reported'

const missing = (v: ReactNode) => v === null || v === undefined || v === ''

/** Compact label/value list for device and batch details. */
export function KeyValueGrid({ items, className = 'sm:grid-cols-2' }: { items: KeyValue[]; className?: string }) {
  return (
    <dl className={`grid gap-x-6 gap-y-3 ${className}`}>
      {items.map((it) => (
        <div key={it.label} className="min-w-0">
          <dt className="text-helper text-ink-2">{it.label}</dt>
          <dd className={`mt-0.5 break-words text-body font-medium ${missing(it.value) ? 'text-ink-3' : 'text-ink'} ${it.mono && !missing(it.value) ? 'font-mono' : ''}`}>
            {missing(it.value) ? NOT_REPORTED : it.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}
