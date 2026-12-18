import type { KeyboardEvent, ReactNode } from 'react'
import { pocketLabel } from '../../lib/pocket'
import { KIND_LABEL, type PocketKind, type PocketState } from '../../lib/pocketCycles'

/*
 * Schematic 8-pocket wheel. P1 at 12 o'clock, P1–P8 clockwise.
 * Draws ONLY reported data: pocket results from item cycles and the
 * device-reported current pocket. No rotation direction, speed, angle,
 * next-pocket prediction or sensor position is drawn or implied.
 */

/** live: connected + heartbeat ok. stale: heartbeat lost. offline: not connected (no position shown). */
export type WheelMode = 'live' | 'stale' | 'offline'

interface Props {
  states: PocketState[]
  /** Device-reported pocket index (0–7), or null when not reported / not connected. */
  current: number | null
  mode: WheelMode
  /** Play the 200 ms highlight transition when `current` changes (callers pass true only while RUNNING). */
  animate?: boolean
  /** Compact: smaller, display-only (no selection), glyphs instead of status words. */
  compact?: boolean
  selected?: number | null
  onSelect?: (pocket: number) => void
  /** Content for the centre of the wheel (HTML). */
  centre?: ReactNode
  className?: string
}

const VB = 360
const C = VB / 2
const RING = 130
const NODE = 36
const HUB = 70

export function nodePosition(pocket: number) {
  const rad = ((pocket * 45 - 90) * Math.PI) / 180
  return { x: C + RING * Math.cos(rad), y: C + RING * Math.sin(rad) }
}

const KIND_STYLE: Record<PocketKind, { stroke: string; soft: string; text: string }> = {
  PASS: { stroke: 'var(--color-ok)', soft: 'var(--color-ok-soft)', text: 'var(--color-ok)' },
  REJECT: { stroke: 'var(--color-bad)', soft: 'var(--color-bad-soft)', text: 'var(--color-bad)' },
  UNKNOWN: { stroke: 'var(--color-neutral)', soft: 'var(--color-neutral-soft)', text: 'var(--color-neutral)' },
  awaiting: { stroke: 'var(--color-ink-2)', soft: 'var(--color-surface)', text: 'var(--color-ink-2)' },
  empty: { stroke: 'var(--color-line-strong)', soft: 'var(--color-sunken)', text: 'var(--color-ink-3)' },
}
const SHORT: Record<PocketKind, string> = { PASS: 'PASS', REJECT: 'REJECT', UNKNOWN: 'UNKNOWN', awaiting: 'Awaiting', empty: '—' }
const GLYPH: Record<PocketKind, string> = { PASS: '✓', REJECT: '✕', UNKNOWN: '?', awaiting: '…', empty: '' }

export function nodeDescription(s: PocketState, isCurrent: boolean) {
  const parts = [`${pocketLabel(s.pocket)}: ${KIND_LABEL[s.kind]}`]
  if (s.latest) parts.push(`item #${s.latest.item_seq}`)
  if (s.kind !== 'empty' && s.kind !== 'awaiting') parts.push(s.exitDetected ? 'exit detected' : 'no exit yet')
  if (s.cycles.length > 1) parts.push(`${s.cycles.length} cycles`)
  if (isCurrent) parts.push('reported position')
  return parts.join(', ')
}

/** Machine-state words stay verbatim; allow line breaks only after underscores so long states fit the hub (never mid-word). */
export function breakable(state: string) {
  return state.split('_').flatMap((part, i, all) => (i < all.length - 1 ? [part, '_', <wbr key={i} />] : [part]))
}

export function PocketWheel({ states, current, mode, animate = false, compact = false, selected = null, onSelect, centre, className = '' }: Props) {
  const interactive = Boolean(onSelect) && !compact
  const showPosition = mode !== 'offline' && current != null && current >= 0 && current < 8
  const haloColour = mode === 'stale' ? 'var(--color-warn)' : 'var(--color-accent)'
  const onKey = (e: KeyboardEvent, p: number) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect?.(p) }
  }
  return (
    <div className={`relative mx-auto aspect-square w-full ${compact ? 'max-w-[300px]' : 'max-w-[480px]'} ${className}`}>
      <svg viewBox={`0 0 ${VB} ${VB}`} className={`block size-full ${mode === 'offline' ? 'opacity-60 grayscale' : ''}`}
        role="group" aria-label={`Pocket wheel (schematic)${showPosition ? `, reported position ${pocketLabel(current)}` : ', no reported position'}`}>
        {/* Decorative frame */}
        <circle cx={C} cy={C} r={RING} fill="none" stroke="var(--color-line)" strokeWidth={2} />
        {states.map((s) => {
          const { x, y } = nodePosition(s.pocket)
          return <line key={`spoke-${s.pocket}`} x1={C} y1={C} x2={x} y2={y} stroke="var(--color-line)" strokeWidth={1.5} />
        })}
        <circle cx={C} cy={C} r={HUB} fill="var(--color-surface)" stroke="var(--color-line-strong)" strokeWidth={2} />

        {/* Pointer from the hub toward the reported pocket (not a direction-of-travel indicator) */}
        {showPosition && (
          <g key={`ptr-${current}`} transform={`rotate(${current! * 45} ${C} ${C})`} className={animate ? 'halo-in' : undefined}>
            <polygon points={`${C},${C - HUB - 20} ${C - 9},${C - HUB - 3} ${C + 9},${C - HUB - 3}`} fill={haloColour} />
          </g>
        )}

        {states.map((s) => {
          const { x, y } = nodePosition(s.pocket)
          const st = KIND_STYLE[s.kind]
          const isCurrent = showPosition && s.pocket === current
          const filled = s.exitDetected && s.kind !== 'empty'
          const outlined = !filled && s.kind !== 'empty'
          const isSelected = interactive && selected === s.pocket
          return (
            <g key={s.pocket} data-pocket={s.pocket}
              {...(interactive
                ? { role: 'button', tabIndex: 0, 'aria-pressed': isSelected, 'aria-label': nodeDescription(s, isCurrent),
                    onClick: () => onSelect?.(s.pocket), onKeyDown: (e: KeyboardEvent) => onKey(e, s.pocket),
                    className: 'cursor-pointer outline-none [&:focus-visible>.focus-ring]:opacity-100' }
                : { role: 'img', 'aria-label': nodeDescription(s, isCurrent) })}
              aria-current={isCurrent ? 'location' : undefined}>
              {isCurrent && (
                <circle key={`halo-${current}`} className={animate ? 'halo-in' : undefined} cx={x} cy={y} r={NODE + 8}
                  fill="none" stroke={haloColour} strokeWidth={4} />
              )}
              {interactive && <circle className="focus-ring opacity-0" cx={x} cy={y} r={NODE + 14} fill="none" stroke="var(--color-accent)" strokeWidth={2} strokeDasharray="4 3" />}
              <circle cx={x} cy={y} r={NODE}
                fill={filled ? st.soft : s.kind === 'empty' ? st.soft : 'var(--color-surface)'}
                stroke={isSelected ? 'var(--color-ink)' : st.stroke}
                strokeWidth={isSelected ? 3.5 : filled ? 3 : 2}
                strokeDasharray={outlined ? '5 3' : undefined} />
              <text x={x} y={compact ? y - 2 : y - 8} textAnchor="middle" fontSize={compact ? 16 : 15} fontWeight={700} fill="var(--color-ink)">
                {pocketLabel(s.pocket)}
              </text>
              {compact ? (
                GLYPH[s.kind] && <text x={x} y={y + 17} textAnchor="middle" fontSize={15} fontWeight={700} fill={st.text}>{GLYPH[s.kind]}</text>
              ) : (
                <>
                  <text x={x} y={y + 7} textAnchor="middle" fontSize={10.5} fontWeight={700} fill={st.text}>{SHORT[s.kind]}</text>
                  {s.kind !== 'empty' && s.kind !== 'awaiting' && (
                    <text x={x} y={y + 20} textAnchor="middle" fontSize={9.5} fill="var(--color-ink-2)">{s.exitDetected ? 'Exited' : 'No exit yet'}</text>
                  )}
                </>
              )}
            </g>
          )
        })}
      </svg>
      {centre && (
        <div className="pointer-events-none absolute top-1/2 left-1/2 flex w-[40%] -translate-x-1/2 -translate-y-1/2 flex-col items-center text-center">
          {centre}
        </div>
      )}
    </div>
  )
}

/** Legend for the wheel and list. Every state is named in text; colour is never the only signal. */
export function WheelLegend({ compact = false }: { compact?: boolean }) {
  const swatch = (k: PocketKind, label: string) => (
    <li key={k} className="inline-flex items-center gap-1.5">
      <span aria-hidden className="size-3 rounded-full border-2" style={{ borderColor: KIND_STYLE[k].stroke, background: KIND_STYLE[k].soft }} />
      {compact && GLYPH[k] ? `${GLYPH[k]} ${label}` : label}
    </li>
  )
  return (
    <div className="text-meta text-ink-2">
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
        {swatch('PASS', 'PASS')}{swatch('REJECT', 'REJECT')}{swatch('UNKNOWN', 'UNKNOWN')}
        {swatch('awaiting', 'Awaiting classification')}{swatch('empty', 'No item')}
      </ul>
      <p className="mt-1.5">Solid ring = exit detected · dashed ring = no exit yet · highlighted ring and pointer = reported position.</p>
    </div>
  )
}

/** Below 640 px: P1–P8 as a list instead of the wheel. Same data, same selection. */
export function PocketList({ states, current, mode, selected = null, onSelect }: Omit<Props, 'compact' | 'centre' | 'animate' | 'className'>) {
  const showPosition = mode !== 'offline' && current != null
  return (
    <ol aria-label="Pockets P1–P8" className="divide-y divide-line overflow-hidden rounded-panel border border-line">
      {states.map((s) => {
        const isCurrent = showPosition && s.pocket === current
        const st = KIND_STYLE[s.kind]
        const body = (
          <>
            <span className="w-8 font-semibold text-ink">{pocketLabel(s.pocket)}</span>
            <span aria-hidden className="size-3 shrink-0 rounded-full border-2" style={{ borderColor: st.stroke, background: s.exitDetected ? st.soft : 'transparent', borderStyle: s.kind !== 'empty' && !s.exitDetected ? 'dashed' : 'solid' }} />
            <span className="min-w-0 flex-1">
              <span className="font-medium" style={{ color: st.text }}>{KIND_LABEL[s.kind]}</span>
              {s.latest && <span className="text-ink-2"> · #{s.latest.item_seq}{s.kind !== 'awaiting' ? ` · ${s.exitDetected ? 'exited' : 'no exit yet'}` : ''}</span>}
            </span>
            {isCurrent && <span className={`rounded-full px-2 py-0.5 text-meta font-semibold text-white ${mode === 'stale' ? 'bg-warn' : 'bg-accent'}`}>Reported position</span>}
          </>
        )
        return (
          <li key={s.pocket} aria-current={isCurrent ? 'location' : undefined}>
            {onSelect ? (
              <button type="button" aria-pressed={selected === s.pocket} onClick={() => onSelect(s.pocket)}
                className={`flex w-full items-center gap-3 px-3 py-2.5 text-left text-body ${selected === s.pocket ? 'bg-accent-soft' : 'bg-surface hover:bg-sunken'}`}>
                {body}
              </button>
            ) : <div className="flex items-center gap-3 bg-surface px-3 py-2.5 text-body">{body}</div>}
          </li>
        )
      })}
    </ol>
  )
}
