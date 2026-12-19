import type { Batch, BatchEvents, BatchSummary, Product, SerialPortInfo, Snapshot } from '../types/api'

const BASE: string = import.meta.env.VITE_API_BASE ?? 'http://127.0.0.1:8000'
export const WS_URL = BASE.replace(/^http/, 'ws') + '/ws'

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body: unknown = await res.json()
      detail = JSON.stringify((body as { detail?: unknown }).detail ?? body)
    } catch { /* keep statusText */ }
    throw new Error(detail)
  }
  return (await res.json()) as T
}

const post = <T>(path: string, body?: unknown) =>
  req<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined })

const put = <T>(path: string, body?: unknown) =>
  req<T>(path, { method: 'PUT', body: body ? JSON.stringify(body) : undefined })

export const api = {
  health: () => req<{ status: string; database: string }>('/api/health'),
  device: () => req<Snapshot>('/api/device'),
  ports: () => req<{ ports: SerialPortInfo[] }>('/api/device/ports'),
  diagnostics: () => req<Snapshot & { diagnostics: Record<string, unknown> }>('/api/device/diagnostics'),
  connect: (scenario: string) => post<Snapshot>('/api/device/connect', { mode: 'simulator', scenario }),
  connectHardware: (port: string, baud?: number) =>
    post<Snapshot>('/api/device/connect', { mode: 'hardware', port, ...(baud ? { baud } : {}) }),
  disconnect: () => post<Snapshot>('/api/device/disconnect'),
  home: () => post<Snapshot>('/api/device/home'),
  jog: (pockets: number) => post<Snapshot>('/api/device/jog', { pockets }),
  diag: (on: boolean) => post<Snapshot>('/api/device/diag', { on }),
  applyProfile: (id: number) => post<Snapshot>(`/api/products/${id}/apply`),
  reset: () => post<Snapshot>('/api/device/reset'),
  purge: () => post<Snapshot>('/api/device/purge'),
  products: () => req<Product[]>('/api/products'),
  updateProfile: (id: number, profile: Record<string, unknown>) => put<Product>(`/api/products/${id}`, { profile }),
  commission: (id: number, technician: string, evidence_note: string, confirmed: boolean) =>
    post<Product>(`/api/products/${id}/commission`, { technician, evidence_note, confirmed }),
  batches: () => req<{ items: Batch[]; total: number }>('/api/batches?limit=50'),
  summary: () => req<BatchSummary>('/api/batches/summary'),
  createBatch: (product_id: number, target: number) =>
    post<Batch>('/api/batches/start', { product_id, target }),
  gateOpen: (id: number) => post<Batch>(`/api/batches/${id}/gate-open-confirm`),
  begin: (id: number) => post<Batch>(`/api/batches/${id}/begin`),
  gateClosed: (id: number) => post<Batch>(`/api/batches/${id}/gate-closed-confirm`),
  stop: (id: number) => post<Batch>(`/api/batches/${id}/stop`),
  batch: (id: number) => req<Batch>(`/api/batches/${id}`),
  batchEvents: (id: number) => req<BatchEvents>(`/api/batches/${id}/events`),
  analytics: () => req<Record<string, unknown>>('/api/analytics'),
  exportText: async (id: number, kind: string) => {
    const res = await fetch(`${BASE}/api/batches/${id}/export?kind=${kind}`)
    if (!res.ok) throw new Error(res.statusText)
    return res.text()
  },
  certificate: async (id: number) => {
    const res = await fetch(`${BASE}/api/batches/${id}/certificate`)
    if (!res.ok) throw new Error(res.statusText)
    return res.text()
  },
}
