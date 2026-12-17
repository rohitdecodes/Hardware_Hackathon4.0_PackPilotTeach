export interface Product {
  id: number; name: string; sku: string; ring_id: string; profile_version: number
  profile: Record<string, unknown>; calibration_status: string; active: boolean
}

export interface Batch {
  id: number; lot_number: string; product_id: number; profile_version: number
  target: number; inspected_count: number; exit_count: number; in_flight: number
  result: string; reject_reason: string | null; source: string; scenario: string
  started_at: string | null; ended_at: string | null; duration_ms: number | null
  gate_open_confirmed_at: string | null; gate_closed_confirmed_at: string | null
  final_drain_completed: boolean
}

export interface Snapshot {
  type: string; source: string; connected: boolean; state: string; scenario: string
  pocket: number | null; homed: boolean; inspected: number; exits: number
  in_flight: number; batch: Batch | null; protocol_warnings: string[]
}

export interface BatchEvents {
  batch: Batch
  item_events: { id: number; device_seq: number; pocket: number | null; event_type: string; pulse_ms: number | null; received_at: string }[]
  fault_events: { id: number; code: string; pocket: number | null; device_seq: number | null; raised_at: string }[]
  device_events: { id: number; device_seq: number; event_type: string; payload: Record<string, unknown> }[]
}

export const SCENARIOS = [
  'normal', 'empty_pocket', 'feeler_trip', 'no_exit', 'extra_exit',
  'home_timeout', 'home_drift', 'final_drain_timeout',
] as const
