import { Cpu, FlaskConical } from 'lucide-react'
import { TONE_SOFT } from './tones'

/** Device source label. Always spelled out; simulator and hardware never share a colour. */
export function SourceTag({ source, className = '' }: { source: string; className?: string }) {
  const s = source.toLowerCase()
  const tone = s === 'hardware' ? 'hw' : s === 'simulator' ? 'sim' : 'neutral'
  const Icon = s === 'hardware' ? Cpu : FlaskConical
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-control border px-1.5 py-0.5 text-meta font-semibold uppercase tracking-wide ${TONE_SOFT[tone]} ${className}`}>
      <Icon size={12} aria-hidden /> {source.toUpperCase()}
    </span>
  )
}
