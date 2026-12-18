/*
 * Display-only labels for protocol / backend codes.
 *
 * Scope (approved decision 2): only classification reasons, servo states,
 * fault codes and event types are humanised. Machine states, PASS / REJECT /
 * UNKNOWN and execution / quality statuses keep their original wording and are
 * NOT translated here.
 *
 * Every lookup returns the original code too, so the UI can keep it visible in
 * technical details. Unknown codes are never guessed at: the label is the raw
 * code itself. Nothing here changes stored, sent or compared values.
 */

export interface CodeLabel {
  /** Human-readable label for operators. */
  label: string
  /** The original code exactly as received ('' when none was reported). */
  code: string
  /** True when the code is listed below; false means the label is the raw code. */
  known: boolean
}

/** ITEM_CLASSIFIED `reason` (classification_reason). */
export const REASON_LABELS: Readonly<Record<string, string>> = {
  FEELER_TRIP: 'Feeler tripped',
  CLASSIFICATION_UNKNOWN: 'Classification could not be determined',
  SERVO_UNCONFIGURED: 'Servo not configured',
}

/** SERVO_ROUTE `servo_state`. "Ready" = route commanded and settled in firmware, not a confirmed destination. */
export const SERVO_STATE_LABELS: Readonly<Record<string, string>> = {
  UNCONFIGURED: 'Not configured',
  IDLE: 'Idle',
  MOVING_TO_PASS: 'Moving to PASS route',
  MOVING_TO_REJECT: 'Moving to REJECT route',
  PASS_ROUTE_READY: 'PASS route ready',
  REJECT_ROUTE_READY: 'REJECT route ready',
  FAULT: 'Servo fault',
  UNKNOWN: 'State unknown',
}

/** FAULT `code` and backend fault / reject reasons. */
export const FAULT_LABELS: Readonly<Record<string, string>> = {
  HOME_TIMEOUT: 'Homing timed out',
  HOME_DRIFT: 'Home position drifted',
  EMPTY_POCKET: 'Empty pocket at inspection',
  FEELER_TRIP: 'Feeler tripped',
  FEELER_UNSAFE: 'Unsafe feeler condition',
  NO_EXIT_TIMEOUT: 'No exit detected in time',
  EXIT_ITEM_MISMATCH: 'Exit did not match the inspected item',
  EXTRA_EXIT: 'Unexpected extra exit',
  FINAL_DRAIN_TIMEOUT: 'Final drain timed out',
  SERVO_SETTLE_TIMEOUT: 'Servo did not settle in time',
  CONNECTION_LOST: 'Connection lost',
  UNRESOLVED_CONNECTION_LOST: 'Connection lost before the batch was resolved',
}

/** Device event `type` (protocol v1). */
export const EVENT_LABELS: Readonly<Record<string, string>> = {
  DEVICE_READY: 'Device ready',
  STATE: 'State changed',
  HOME_STARTED: 'Homing started',
  HOME_DONE: 'Homing complete',
  HOME_TIMEOUT: 'Homing timed out',
  FAULT_RESET: 'Fault reset',
  BATCH_START: 'Batch started',
  INSPECT_PRESENT: 'Item present at inspection',
  POCKET_EMPTY: 'Pocket empty at inspection',
  FEELER_TRIP: 'Feeler tripped',
  ITEM_CLASSIFIED: 'Item classified',
  SERVO_ROUTE: 'Servo route commanded',
  EXIT_CONFIRMED: 'Exit detected',
  NO_EXIT_TIMEOUT: 'No exit detected in time',
  EXTRA_EXIT: 'Unexpected extra exit',
  GATE_CLOSE_REQUIRED: 'Gate close required',
  DRAIN_FINAL_ITEM: 'Draining final item',
  FAULT: 'Fault raised',
  BATCH_PROGRESS: 'Batch progress',
  BATCH_PASS: 'Batch ended: PASS',
  BATCH_REJECT: 'Batch ended: REJECT',
  HB: 'Heartbeat',
  CAL_RESULT: 'Calibration result',
  SENSOR_RAW: 'Raw sensor reading',
}

function lookup(table: Readonly<Record<string, string>>, code: string | null | undefined): CodeLabel {
  const raw = code ?? ''
  if (raw === '') return { label: '—', code: '', known: false }
  const hit = Object.prototype.hasOwnProperty.call(table, raw) ? table[raw] : undefined
  return hit ? { label: hit, code: raw, known: true } : { label: raw, code: raw, known: false }
}

export const reasonLabel = (code: string | null | undefined) => lookup(REASON_LABELS, code)
export const servoStateLabel = (code: string | null | undefined) => lookup(SERVO_STATE_LABELS, code)
export const faultLabel = (code: string | null | undefined) => lookup(FAULT_LABELS, code)
export const eventLabel = (code: string | null | undefined) => lookup(EVENT_LABELS, code)
