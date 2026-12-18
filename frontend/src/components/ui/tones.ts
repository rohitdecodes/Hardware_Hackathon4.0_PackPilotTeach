/** Semantic tones shared by badges, callouts and metrics. Colour is never the only signal: callers always render text. */
export type Tone = 'ok' | 'bad' | 'warn' | 'info' | 'neutral' | 'sim' | 'hw' | 'accent'

/** Soft surface + strong text + border, for badges and callouts. */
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

/** Solid dot/marker colour for the same tones. */
export const TONE_DOT: Record<Tone, string> = {
  ok: 'bg-ok', bad: 'bg-bad', warn: 'bg-warn', info: 'bg-info',
  neutral: 'bg-neutral', sim: 'bg-sim', hw: 'bg-hw', accent: 'bg-accent',
}
