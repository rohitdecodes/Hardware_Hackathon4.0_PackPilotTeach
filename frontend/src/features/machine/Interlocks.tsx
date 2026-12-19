import type { InterlockKey, Snapshot } from '../../types/api'

/** Plain-language text for interlock reason codes; the code itself is always shown too. */
const REASON_TEXT: Record<string, string> = {
  not_connected: 'No device connected',
  motor_outputs_disabled_by_safety_gate: 'Motor outputs are disabled in this firmware build (H6 safety gate)',
  jog_not_supported_by_firmware: 'This firmware has no JOG command',
  jog_hardware_only: 'JOG is a hardware commissioning tool',
  apply_profile_hardware_only: 'Profiles are applied to hardware only',
  fault_reset_required: 'Clear the cause and reset the fault first',
  profile_not_applied: 'Apply a complete profile to the device first',
  not_homed: 'Home the wheel first',
  hardware_fault_reset_unsupported: 'This firmware cannot verify a fault reset',
  diag_stream_not_supported: 'This firmware has no diagnostic stream',
}

export function reasonText(code: string): string {
  const base = code.split(':')[0]
  if (base === 'device_busy') return `Device busy (${code.split(':')[1] ?? ''})`
  if (base === 'nothing_to_reset') return 'No fault to reset'
  return REASON_TEXT[base] ?? code
}

/** Why a machine control is unavailable, as the backend reports it (the firmware re-checks every command). */
export function InterlockReasons({ snapshot, control, label }: { snapshot: Snapshot | null; control: InterlockKey; label: string }) {
  const lock = snapshot?.interlocks?.[control]
  if (!lock || lock.allowed) return null
  return (
    <p className="mt-1 text-meta text-ink-2" aria-label={`${label} unavailable`}>
      {label} unavailable: {lock.reasons.map((r, i) => (
        <span key={r}>{i > 0 && '; '}{reasonText(r)} <code className="text-[11px] text-ink-3">{r}</code></span>
      ))}
    </p>
  )
}
