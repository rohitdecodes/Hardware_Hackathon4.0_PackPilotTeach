import type { ReactNode } from 'react'

/** Small "Label: value" chip for page-header context (batch, profile, state). */
export function ContextChip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-helper text-ink-2 shadow-panel">
      {label}: <span className="font-semibold text-ink">{children}</span>
    </span>
  )
}
