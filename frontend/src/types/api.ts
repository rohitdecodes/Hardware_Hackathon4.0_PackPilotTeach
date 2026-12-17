export interface Product {
  id: number; name: string; sku: string; ring_id: string; profile_version: number
  profile: Record<string, unknown>; calibration_status: string; active: boolean
  readiness?: { ready: boolean; missing: string[]; invalid: string[]; status: string }
  sort_readiness?: { ready: boolean; missing: string[]; invalid: string[]; status: string; sort_enabled?: boolean }
}

export interface Batch {
  id: number; lot_number: string; product_id: number; profile_version: number
  profile_snapshot?: Record<string, unknown>; profile_hash?: string | null
  target: number; inspected_count: number; exit_count: number; in_flight: number
  pass_count?: number; reject_count?: number; unknown_count?: number
  execution_status?: string; quality_status?: string
  sort_snapshot?: Record<string, unknown>; sort_hash?: string | null
  result: string; reject_reason: string | null; source: string; scenario: string
  started_at: string | null; ended_at: string | null; duration_ms: number | null
  gate_open_confirmed_at: string | null; gate_closed_confirmed_at: string | null
  final_drain_completed: boolean
}

export interface Snapshot {
  type: string; source: string; connected: boolean; state: string; scenario: string
  pocket: number | null; homed: boolean; inspected: number; exits: number
  pass_count?: number; reject_count?: number; unknown_count?: number
  items?: { item_seq: number; pocket: number; classification?: string | null; classification_reason?: string | null; route?: string | null; servo_state?: string | null; exit_detected?: boolean; destination_confirmed?: boolean }[]
  in_flight: number; batch: Batch | null; protocol_warnings: string[]
  device_id?: string | null; fw?: string | null; board?: string | null
  hardware_revision?: string | null; protocol_version?: number | null
  capabilities?: string[]; port?: string | null; baud?: number
  heartbeat_healthy?: boolean | null
}

export interface SerialPortInfo {
  port: string; description: string; vid: number | null; pid: number | null
  serial_number: string; manufacturer: string
}

export interface BatchEvents {
  batch: Batch
  item_cycles?: { item_seq: number; pocket: number; classification: string | null; classification_reason: string | null; route: string | null; servo_state: string | null; exit_detected: boolean; destination_confirmed: boolean; pulse_ms: number | null; dt_ms: number | null }[]
  item_events: { id: number; device_seq: number; pocket: number | null; item_seq?: number | null; event_type: string; pulse_ms: number | null; received_at: string }[]
  fault_events: { id: number; code: string; pocket: number | null; device_seq: number | null; raised_at: string }[]
  device_events: { id: number; device_seq: number; event_type: string; payload: Record<string, unknown> }[]
}

export const SCENARIOS = [
  'normal', 'empty_pocket', 'feeler_trip', 'no_exit', 'extra_exit',
  'home_timeout', 'home_drift', 'final_drain_timeout',
  'sort_all_pass', 'sort_mixed', 'sort_feeler_reject', 'sort_hard_fault',
  'sort_unknown', 'sort_unconfigured_servo', 'sort_settle_fail',
  'sort_no_exit', 'sort_extra_exit', 'sort_mismatch_exit',
] as const
