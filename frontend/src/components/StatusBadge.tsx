const STYLES: Record<string, string> = {
  READY: 'bg-teal-100 text-teal-900 border-teal-600',
  RUNNING: 'bg-blue-100 text-blue-900 border-blue-600',
  GATE_CLOSE_REQUIRED: 'bg-amber-100 text-amber-900 border-amber-600',
  DRAIN_FINAL_ITEM: 'bg-amber-100 text-amber-900 border-amber-600',
  DRAINING: 'bg-amber-100 text-amber-900 border-amber-600',
  FAULT: 'bg-red-100 text-red-900 border-red-600',
  PAUSED: 'bg-orange-100 text-orange-900 border-orange-600',
  PASS: 'bg-green-100 text-green-900 border-green-600',
  BATCH_COMPLETE: 'bg-green-100 text-green-900 border-green-600',
  REJECT: 'bg-red-100 text-red-900 border-red-600',
  INCONSISTENT: 'bg-red-100 text-red-900 border-red-600',
  DISCONNECTED: 'bg-slate-200 text-slate-800 border-slate-500',
}

export function StatusBadge({ value }: { value: string }) {
  const cls = STYLES[value] ?? 'bg-slate-100 text-slate-800 border-slate-400'
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold ${cls}`}>
      <span aria-hidden>●</span> {value.replaceAll('_', ' ')}
    </span>
  )
}
