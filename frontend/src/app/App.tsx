import { useCallback, useEffect, useRef, useState } from 'react'
import { LayoutDashboard, PlayCircle, Activity, History, Wrench } from 'lucide-react'
import { api, WS_URL } from '../services/api'
import type { Batch, Product, Snapshot } from '../types/api'
import { SCENARIOS } from '../types/api'
import { Overview } from '../features/overview/Overview'
import { RunBatch } from '../features/batches/RunBatch'
import { LiveState } from '../features/machine/LiveState'
import { RecentBatches } from '../features/batches/RecentBatches'
import { StatusBadge } from '../components/StatusBadge'

type Page = 'overview' | 'run' | 'live' | 'batches'

const NAV: { id: Page; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'run', label: 'Run Batch', icon: PlayCircle },
  { id: 'live', label: 'Live State', icon: Activity },
  { id: 'batches', label: 'Recent Batches', icon: History },
]

export function App() {
  const [page, setPage] = useState<Page>('overview')
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [batches, setBatches] = useState<Batch[]>([])
  const [summary, setSummary] = useState<{ total: number; pass: number; reject: number; last_batch: Batch | null } | null>(null)
  const [batch, setBatch] = useState<Batch | null>(null)
  const [events, setEvents] = useState<{ event_type: string; payload: Record<string, unknown> }[]>([])
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [backendOk, setBackendOk] = useState(false)
  const [scenario, setScenario] = useState<string>('normal')
  const [toolsOpen, setToolsOpen] = useState(false)
  const [sourceMode, setSourceMode] = useState<'simulator' | 'hardware'>('simulator')
  const [ports, setPorts] = useState<{ port: string; description: string }[]>([])
  const [selectedPort, setSelectedPort] = useState('')
  const wsRef = useRef<WebSocket | null>(null)

  const loadPorts = useCallback(async () => {
    try {
      const r = await api.ports()
      setPorts(r.ports)
      if (r.ports.length && !selectedPort) setSelectedPort(r.ports[0].port)
    } catch { /* backend may be down; keep empty list */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const refresh = useCallback(async () => {
    try {
      const [dev, prods, list, sum] = await Promise.all([api.device(), api.products(), api.batches(), api.summary()])
      setSnapshot(dev)
      setProducts(prods)
      setBatches(list.items)
      setSummary(sum)
      setBackendOk(true)
      if (dev.batch && (!batch || batch.id === dev.batch.id)) setBatch(dev.batch)
    } catch {
      setBackendOk(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  useEffect(() => {
    let closed = false
    const connect = () => {
      const ws = new WebSocket(WS_URL)
      wsRef.current = ws
      ws.onmessage = (msg) => {
        try {
          const data = JSON.parse(String(msg.data)) as Snapshot & { event_type?: string; payload?: Record<string, unknown> }
          if (data.type === 'snapshot') {
            setSnapshot(data)
            if (data.batch) setBatch(data.batch)
            void refresh()
          } else if (data.type === 'event' && data.event_type) {
            setEvents((prev) => [...prev.slice(-49), { event_type: data.event_type!, payload: data.payload ?? {} }])
          }
        } catch { /* ignore malformed */ }
      }
      ws.onclose = () => { if (!closed) setTimeout(connect, 1500) }
    }
    connect()
    return () => { closed = true; wsRef.current?.close() }
  }, [refresh])

  const runAction = useCallback(async (name: string, fn: () => Promise<unknown>) => {
    if (pending) return
    setPending(name)
    setError('')
    try {
      await fn()
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'command failed')
    } finally {
      setPending(null)
    }
  }, [pending, refresh])

  const connected = Boolean(snapshot?.connected)

  return (
    <div className="min-h-screen flex">
      <aside className="w-60 shrink-0 bg-[#17202b] text-white p-5 flex flex-col gap-1" aria-label="Primary">
        <div className="mb-6">
          <p className="text-lg font-bold tracking-wide">PackPilot-Teach</p>
          <p className="text-xs text-slate-300">M3 hex nut · 8-pocket wheel</p>
        </div>
        <nav className="flex flex-col gap-1">
          {NAV.map((item) => (
            <button key={item.id} type="button" onClick={() => setPage(item.id)} aria-current={page === item.id ? 'page' : undefined}
              className={`flex items-center gap-2 rounded px-3 py-2 text-left text-sm ${page === item.id ? 'bg-teal-700' : 'hover:bg-slate-700'}`}>
              <item.icon size={16} aria-hidden /> {item.label}
            </button>
          ))}
        </nav>
        {sourceMode === 'simulator' && (<>
        <button type="button" onClick={() => setToolsOpen((v) => !v)} aria-expanded={toolsOpen}
          className="mt-4 flex items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-slate-700">
          <Wrench size={16} aria-hidden /> Simulator tools
        </button>
        </>)}
        {toolsOpen && sourceMode === 'simulator' && (
          <div className="mt-2 rounded bg-slate-800 p-3 text-sm" aria-label="Simulator tools">
            <label className="block">Fault scenario
              <select aria-label="Fault scenario" value={scenario} onChange={(e) => setScenario(e.target.value)}
                className="mt-1 w-full rounded bg-slate-900 px-2 py-1.5 text-white">
                {SCENARIOS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <p className="mt-1 text-[11px] text-slate-400">Applies on next simulator connect.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={pending !== null} onClick={() => void runAction('reset', api.reset)}
                className="rounded bg-amber-600 px-2.5 py-1 font-semibold disabled:opacity-40">Reset fault</button>
              <button type="button" disabled={pending !== null} onClick={() => void runAction('purge', api.purge)}
                className="rounded bg-slate-600 px-2.5 py-1 font-semibold disabled:opacity-40">Purge</button>
            </div>
            {(snapshot?.protocol_warnings?.length ?? 0) > 0 && (
              <p className="mt-2 text-[11px] text-amber-300">Protocol: {snapshot!.protocol_warnings.join('; ')}</p>
            )}
          </div>
        )}
        <p className="mt-auto text-[11px] text-slate-400">Phase 2: simulator or USB hardware (explicit selection, never auto-switches)</p>
      </aside>

      <div className="flex-1 min-w-0">
        <header className="flex flex-wrap items-center gap-3 border-b bg-white px-6 py-3">
          <StatusBadge value={snapshot?.state ?? 'DISCONNECTED'} />
          <span className="text-sm">{connected ? `${sourceMode === 'hardware' ? 'Hardware' : 'Simulator'} connected` : 'Not connected'}</span>
          {snapshot?.device_id && <span className="text-xs text-slate-600">Device: {snapshot.device_id} · FW {snapshot.fw ?? '—'} · Port {snapshot.port ?? selectedPort ?? '—'}{snapshot.heartbeat_healthy != null ? ` · Heartbeat ${snapshot.heartbeat_healthy ? 'OK' : 'STALE'}` : ''}</span>}
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <span role="group" aria-label="Device source">
              <button type="button" disabled={connected || pending !== null} onClick={() => setSourceMode('simulator')}
                className={`rounded-l px-3 py-1.5 text-sm font-semibold disabled:opacity-40 ${sourceMode === 'simulator' ? 'bg-teal-700 text-white' : 'bg-slate-200'}`}>Simulator</button>
              <button type="button" disabled={connected || pending !== null}
                onClick={() => { setSourceMode('hardware'); void loadPorts() }}
                className={`rounded-r px-3 py-1.5 text-sm font-semibold disabled:opacity-40 ${sourceMode === 'hardware' ? 'bg-teal-700 text-white' : 'bg-slate-200'}`}>Hardware</button>
            </span>
            {sourceMode === 'hardware' && !connected && (
              <>
                <select aria-label="Serial port" value={selectedPort} onChange={(e) => setSelectedPort(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1.5 text-sm">
                  <option value="">Select serial port…</option>
                  {ports.map((p) => <option key={p.port} value={p.port}>{p.port} — {p.description}</option>)}
                </select>
                <button type="button" disabled={pending !== null} onClick={() => void loadPorts()}
                  className="rounded bg-slate-200 px-2 py-1.5 text-sm font-semibold disabled:opacity-40">Refresh ports</button>
              </>
            )}
            {!connected ? (
              sourceMode === 'simulator' ? (
                <button type="button" disabled={pending !== null}
                  onClick={() => void runAction('connect', () => api.connect(scenario))}
                  className="rounded bg-teal-700 px-4 py-1.5 font-semibold text-white disabled:opacity-40">Connect simulator</button>
              ) : (
                <button type="button" disabled={pending !== null || !selectedPort}
                  onClick={() => void runAction('connect-hw', () => api.connectHardware(selectedPort))}
                  className="rounded bg-teal-700 px-4 py-1.5 font-semibold text-white disabled:opacity-40">Connect hardware</button>
              )
            ) : (
              <button type="button" disabled={pending !== null}
                onClick={() => void runAction('disconnect', api.disconnect)}
                className="rounded bg-slate-700 px-4 py-1.5 font-semibold text-white disabled:opacity-40">Disconnect</button>
            )}
          </span>
        </header>
        {sourceMode === 'simulator' ? (
          <div role="status" className="mx-6 mt-4 rounded border border-amber-500 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900">
            SIMULATOR MODE — NOT CONNECTED TO PHYSICAL HARDWARE
          </div>
        ) : connected ? (
          <div role="status" className="mx-6 mt-4 rounded border border-teal-600 bg-teal-50 px-4 py-2 text-sm font-semibold text-teal-900">
            HARDWARE MODE — CONNECTED TO PHYSICAL DEVICE VIA {snapshot?.port ?? selectedPort}
          </div>
        ) : (
          <div role="status" className="mx-6 mt-4 rounded border border-slate-400 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-800">
            HARDWARE MODE — NOT CONNECTED (select a serial port and connect; controls stay disabled until DEVICE_READY)
          </div>
        )}
        {error && <p role="alert" className="mx-6 mt-3 rounded border border-red-500 bg-red-50 px-4 py-2 text-sm text-red-900">{error}</p>}
        {!backendOk && <p role="alert" className="mx-6 mt-3 rounded border border-red-500 bg-red-50 px-4 py-2 text-sm text-red-900">Backend unavailable — start the FastAPI backend, then this page will reconnect.</p>}
        <main className="p-6">
          {page === 'overview' && <Overview snapshot={snapshot} backendOk={backendOk} products={products} summary={summary} onGoRun={() => setPage('run')} />}
          {page === 'run' && (
            <RunBatch snapshot={snapshot} products={products} batch={batch} setBatch={setBatch}
              actions={{ create: api.createBatch, gateOpen: api.gateOpen, begin: api.begin, gateClosed: api.gateClosed, stop: api.stop }}
              onHome={async () => { await api.home() }} pending={pending} runAction={runAction}
              onSaveProfile={api.updateProfile} onCommission={api.commission} />
          )}
          {page === 'live' && <LiveState snapshot={snapshot} events={events} />}
          {page === 'batches' && <RecentBatches batches={batches} />}
        </main>
      </div>
    </div>
  )
}
