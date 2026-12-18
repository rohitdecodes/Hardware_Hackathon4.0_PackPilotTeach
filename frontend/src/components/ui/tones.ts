/** Semantic tones shared by badges, callouts and metrics. Colour is never the only signal: callers always render text. */
export type Tone = 'ok' | 'bad' | 'warn' | 'info' | 'neutral' | 'sim' | 'hw' | 'accent'

/** Soft surface + strong text + border, for primary badges and callouts. */
export const TONE_SOFT: Record<Tone, string> = {
  ok: 'bg-ok-soft text-ok border-ok/40',
  bad: 'bg-bad-soft text-bad border-bad/40',
  warn: 'bg-warn-soft text-warn border-warn/40',
  info: 'bg-info-soft text-info border-info/40',
  neutral: 'bg-neutral-soft text-neutral border-line-strong',
  sim: 'bg-sim-soft text-sim border-sim/40',
  hw: 'bg-hw-soft text-hw border-hw/40',
  accent: 'bg-accent-soft text-accent border-accent/40',
}

/** Borderless soft pill (background + text only), for secondary statuses. */
export const TONE_PILL: Record<Tone, string> = {
  ok: 'bg-ok-soft text-ok', bad: 'bg-bad-soft text-bad', warn: 'bg-warn-soft text-warn',
  info: 'bg-info-soft text-info', neutral: 'bg-neutral-soft text-neutral', sim: 'bg-sim-soft text-sim',
  hw: 'bg-hw-soft text-hw', accent: 'bg-accent-soft text-accent',
}

/** Flat full-width strip (no radius), for the global mode strip. */
export const TONE_STRIP: Record<Tone, string> = {
  ok: 'bg-ok-soft text-ok border-ok/30', bad: 'bg-bad-soft text-bad border-bad/30',
  warn: 'bg-warn-soft text-warn border-warn/30', info: 'bg-info-soft text-info border-info/30',
  neutral: 'bg-neutral-soft text-neutral border-line', sim: 'bg-sim-soft text-sim border-sim/30',
  hw: 'bg-hw-soft text-hw border-hw/30', accent: 'bg-accent-soft text-accent border-accent/30',
}

/** Solid dot/marker colour for the same tones. */
export const TONE_DOT: Record<Tone, string> = {
  ok: 'bg-ok', bad: 'bg-bad', warn: 'bg-warn', info: 'bg-info',
  neutral: 'bg-neutral', sim: 'bg-sim', hw: 'bg-hw', accent: 'bg-accent',
}
