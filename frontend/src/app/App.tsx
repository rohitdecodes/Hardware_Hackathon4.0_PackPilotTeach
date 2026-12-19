import { useCallback, useEffect, useRef, useState } from 'react'
import {
  LayoutDashboard, PlayCircle, Activity, History, Wrench, ChevronDown, Menu, X, Disc3,
  FlaskConical, Cpu, Unplug, Plug, RefreshCw, AlertTriangle, ServerOff,
} from 'lucide-react'
import { api, WS_URL } from '../services/api'
import type { Batch, BatchSummary, Product, Snapshot } from '../types/api'
import { SCENARIOS } from '../types/api'
import { needsFinalRecord } from '../lib/batchReconcile'
import { Overview } from '../features/overview/Overview'
import { RunBatch } from '../features/batches/RunBatch'
import { LiveState } from '../features/machine/LiveState'
import { RecentBatches } from '../features/batches/RecentBatches'
import { StatusBadge } from '../components/StatusBadge'
import { Button } from '../components/ui/Button'
import { Callout } from '../components/ui/Callout'
import { TONE_STRIP } from '../components/ui/tones'

type Page = 'overview' | 'run' | 'live' | 'batches'

const NAV: { id: Page; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'run', label: 'Run Batch', icon: PlayCircle },
  { id: 'live', label: 'Live State', icon: Activity },
  { id: 'batches', label: 'Recent Batches', icon: History },
]

/** U3a: persisted item cycles of one batch (scoped by batch id). Module-level so its identity is stable. */
const loadBatchItems = (id: number) => api.batchEvents(id).then((r) => r.item_cycles ?? [])

export function App() {
  const [page, setPage] = useState<Page>('overview')
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [batches, setBatches] = useState<Batch[]>([])
  const [summary, setSummary] = useState<BatchSummary | null>(null)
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
  const lastKey = useRef('')
  // Presentation-only: mobile navigation drawer.
  const [navOpen, setNavOpen] = useState(false)
  const navCloseRef = useRef<HTMLButtonElement | null>(null)
  const navOpenRef = useRef<HTMLButtonElement | null>(null)
  const mainRef = useRef<HTMLElement | null>(null)
  const pageMoved = useRef(false)
  useEffect(() => {
    if (!navOpen) return
    navCloseRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setNavOpen(false) }
    window.addEventListener('keydown', onKey)
    const opener = navOpenRef.current
    return () => {
      window.removeEventListener('keydown', onKey)
      // U7: return focus to the menu button unless navigation moved it to the new page
      if (!pageMoved.current && opener?.isConnected) opener.focus()
    }
  }, [navOpen])

  const loadPorts = useCallback(async () => {
    try {
      const r = await api.ports()
      setPorts(r.ports)
      if (r.ports.length && !selectedPort) setSelectedPort(r.ports[0].port)
    } catch { /* backend may be down; keep empty list */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // F1: reconcile the held batch with the snapshot's active batch. `batchRef` is
  // kept in step synchronously so refresh() / WebSocket handlers see the batch
  // set by the last operator action.
  const batchRef = useRef<Batch | null>(null)
  const finalFetch = useRef<number | null>(null)
  const holdBatch = useCallback((b: Batch | null) => { batchRef.current = b; setBatch(b) }, [])
  const reconcileBatch = useCallback((active: Batch | null) => {
    if (active) { holdBatch(active); return }
    const held = batchRef.current
    // The held batch left the active set: show its persisted final record.
    if (!needsFinalRecord(held, active) || finalFetch.current === held.id) return
    const id = held.id
    finalFetch.current = id
    api.batch(id)
      .then((b) => { if (batchRef.current?.id === id) holdBatch(b) })
      .catch(() => { /* backend unavailable: keep the held batch; the next snapshot retries */ })
      .finally(() => { finalFetch.current = null })
  }, [holdBatch])

  const refresh = useCallback(async () => {
    try {
      const [dev, prods, list, sum] = await Promise.all([api.device(), api.products(), api.batches(), api.summary()])
      setSnapshot(dev)
      setProducts(prods)
      setBatches(list.items)
      setSummary(sum)
      setBackendOk(true)
      reconcileBatch(dev.batch)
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
            reconcileBatch(data.batch)
            // Periodic telemetry snapshots (heartbeat age, sensors) do not reload lists;
            // a change of state, batch or counts does.
            const key = JSON.stringify([data.connected, data.state, data.batch?.id, data.batch?.result,
              data.batch?.inspected_count, data.batch?.exit_count, data.applied_profile?.profile_version])
            if (key !== lastKey.current) { lastKey.current = key; void refresh() }
          } else if (data.type === 'event' && data.event_type) {
            setEvents((prev) => [...prev.slice(-49), { event_type: data.event_type!, payload: data.payload ?? {} }])
          }
        } catch { /* ignore malformed */ }
      }
      ws.onclose = () => { if (!closed) setTimeout(connect, 1500) }
    }
    connect()
    // Fallback while the WebSocket is down: keep the device snapshot (heartbeat age) fresh.
    const poll = setInterval(() => {
      if (wsRef.current?.readyState !== WebSocket.OPEN) {
        api.device().then((d) => { setSnapshot(d); setBackendOk(true) }).catch(() => setBackendOk(false))
      }
    }, 2000)
    return () => { closed = true; clearInterval(poll); wsRef.current?.close() }
  }, [refresh, reconcileBatch])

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
  // Display only (F4): once connected, source labels follow the source the backend reports,
  // not the toggle (which resets to Simulator on reload). Selection state is unchanged.
  const shownMode: 'simulator' | 'hardware' =
    connected && (snapshot?.source === 'hardware' || snapshot?.source === 'simulator') ? snapshot.source : sourceMode

  // U7: after choosing a page, move keyboard / screen-reader focus to the new page content.
  const goTo = (id: Page) => {
    pageMoved.current = true
    setPage(id); setNavOpen(false)
    requestAnimationFrame(() => { mainRef.current?.focus({ preventScroll: true }); pageMoved.current = false })
  }
  const fieldCls = 'h-9 rounded-control border border-line-input bg-surface px-2.5 text-body text-ink'
  const stripCls = 'flex items-start gap-2 border-t px-4 py-2 text-helper font-semibold sm:px-6'

  return (
    <div className="min-h-screen lg:flex">
      <a href="#main-content" className="sr-only z-50 rounded-control bg-accent px-3 py-2 font-semibold text-white focus:not-sr-only focus:fixed focus:top-2 focus:left-2">Skip to main content</a>
      {navOpen && <div aria-hidden className="fixed inset-0 z-30 bg-ink/50 lg:hidden" onClick={() => setNavOpen(false)} />}
      <aside id="primary-nav" aria-label="Primary"
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col overflow-y-auto bg-shell text-shell-ink transition-[transform,visibility] duration-200 lg:sticky lg:top-0 lg:h-screen lg:w-60 lg:shrink-0 ${navOpen ? '' : 'max-lg:invisible max-lg:-translate-x-full'}`}>
        <div className="flex items-center gap-3 border-b border-shell-line px-4 py-5">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-panel bg-accent text-white shadow-raised"><Disc3 size={20} /></span>
          <div className="min-w-0 flex-1">
            <p className="text-section tracking-wide text-white">PackPilot-Teach</p>
            <p className="text-meta text-shell-ink-2">M3 hex nut · 8-pocket wheel</p>
          </div>
          <button ref={navCloseRef} type="button" aria-label="Close navigation" onClick={() => setNavOpen(false)}
            className="grid size-8 place-items-center rounded-control text-shell-ink-2 hover:bg-shell-2 hover:text-white lg:hidden">
            <X size={18} aria-hidden />
          </button>
        </div>
        <nav className="flex flex-col gap-1 px-3 pt-5">
          <p className="px-3 pb-2 text-meta font-semibold uppercase tracking-wider text-shell-ink-2">Operations</p>
          {NAV.map((item) => {
            const active = page === item.id
            return (
              <button key={item.id} type="button" onClick={() => goTo(item.id)} aria-current={active ? 'page' : undefined}
                className={`flex h-10 items-center gap-3 rounded-control px-3 text-left text-body font-medium transition-colors ${active
                  ? 'bg-accent text-white shadow-raised'
                  : 'text-shell-ink-2 hover:bg-shell-2 hover:text-white'}`}>
                <item.icon size={17} aria-hidden /> {item.label}
              </button>
            )
          })}
        </nav>
        {sourceMode === 'simulator' && (
          <div className="mx-3 mt-5 border-t border-shell-line pt-4">
            <button type="button" onClick={() => setToolsOpen((v) => !v)} aria-expanded={toolsOpen}
              className="flex h-9 w-full items-center gap-2.5 rounded-control px-3 text-left text-body font-medium text-shell-ink-2 hover:bg-shell-2 hover:text-white">
              <Wrench size={16} aria-hidden /> Simulator tools
              <ChevronDown size={14} aria-hidden className={`ml-auto transition-transform ${toolsOpen ? 'rotate-180' : ''}`} />
            </button>
            {toolsOpen && (
              <div className="mt-2 rounded-panel border border-sim/60 bg-shell-2 p-3 text-body" role="group" aria-label="Simulator tools">
                <p className="mb-3 flex items-center gap-1.5 text-meta font-bold tracking-wide text-[#bdb4fe]">
                  <span aria-hidden className="size-2 rounded-full bg-[#9e77ed]" /> SIMULATOR ONLY — acts on the simulated device
                </p>
                <label className="block text-meta font-medium text-shell-ink">Fault scenario
                  <select aria-label="Fault scenario" value={scenario} onChange={(e) => setScenario(e.target.value)}
                    className="mt-1.5 h-9 w-full rounded-control border border-shell-input bg-shell px-2 font-mono font-normal text-helper text-white">
                    {SCENARIOS.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
                <p className="mt-1.5 text-meta text-shell-ink-2">Applies on next simulator connect.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="warning" size="sm" disabled={pending !== null} onClick={() => void runAction('reset', api.reset)}>Reset fault</Button>
                  <button type="button" disabled={pending !== null} onClick={() => void runAction('purge', api.purge)}
                    className="inline-flex h-8 items-center rounded-control border border-shell-input bg-shell px-3 text-helper font-semibold text-shell-ink hover:bg-shell-line disabled:cursor-not-allowed disabled:opacity-50">Purge</button>
                </div>
                <p className="mt-2 text-meta text-shell-ink-2">Reset fault ends a faulted simulator batch (re-home required). Purge sends PURGE to the simulator. Neither is available for hardware.</p>
                {(snapshot?.protocol_warnings?.length ?? 0) > 0 && (
                  <p className="mt-2 text-meta text-[#fdb022]">Protocol: {snapshot!.protocol_warnings.join('; ')}</p>
                )}
              </div>
            )}
          </div>
        )}
        <div className="mt-auto border-t border-shell-line px-5 py-4 text-meta">
          {connected && snapshot?.device_id ? (
            <>
              <p className="flex items-center gap-2 font-medium text-shell-ink">
                <span aria-hidden className={`size-2 shrink-0 rounded-full ${snapshot.heartbeat_healthy === false ? 'bg-warn' : 'bg-ok'}`} />
                <span className="min-w-0 truncate font-mono">{snapshot.device_id}</span>
              </p>
              <p className="mt-1 text-shell-ink-2">FW <span className="font-mono text-shell-ink">{snapshot.fw ?? '—'}</span> · Port <span className="font-mono text-shell-ink">{snapshot.port || '—'}</span></p>
            </>
          ) : (
            <p className="flex items-center gap-2 text-shell-ink-2">
              <span aria-hidden className="size-2 shrink-0 rounded-full border border-shell-input" /> No device connected
            </p>
          )}
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="z-20 border-b border-line bg-surface shadow-panel lg:sticky lg:top-0">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-6">
            <button ref={navOpenRef} type="button" aria-label="Open navigation" aria-expanded={navOpen} aria-controls="primary-nav" onClick={() => setNavOpen(true)}
              className="-ml-1 grid size-9 place-items-center rounded-control text-ink-2 hover:bg-neutral-soft lg:hidden">
              <Menu size={20} aria-hidden />
            </button>
            <span aria-hidden className="text-section text-ink lg:hidden">PackPilot-Teach</span>
            <span aria-hidden className="basis-full lg:hidden" />
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <StatusBadge value={snapshot?.state ?? 'DISCONNECTED'} />
              <span className="text-body font-medium text-ink">{connected ? `${shownMode === 'hardware' ? 'Hardware' : 'Simulator'} connected` : 'Not connected'}</span>
              {snapshot?.device_id && (
                <span className="min-w-0 text-meta text-ink-2">
                  Device: <span className="font-mono text-ink">{snapshot.device_id}</span> · FW <span className="font-mono text-ink">{snapshot.fw ?? '—'}</span> · Port <span className="font-mono text-ink">{snapshot.port || selectedPort || '—'}</span>
                  {snapshot.heartbeat_healthy != null && <> · Heartbeat <span className={`font-semibold ${snapshot.heartbeat_healthy ? 'text-ok' : 'text-warn'}`}>{snapshot.heartbeat_healthy ? 'OK' : 'STALE'}</span></>}
                </span>
              )}
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <span role="group" aria-label="Device source"
                className="inline-flex h-9 gap-0.5 rounded-control border border-line-input bg-sunken p-0.5">
                {(['simulator', 'hardware'] as const).map((mode) => (
                  <button key={mode} type="button" disabled={connected || pending !== null} aria-pressed={shownMode === mode}
                    onClick={mode === 'simulator' ? () => setSourceMode('simulator') : () => { setSourceMode('hardware'); void loadPorts() }}
                    className={`inline-flex items-center gap-1.5 rounded-[4px] px-3 text-helper font-semibold transition-colors disabled:cursor-not-allowed ${shownMode === mode
                      ? `${mode === 'simulator' ? 'bg-sim' : 'bg-accent'} text-white shadow-raised`
                      : 'text-ink-2 enabled:hover:bg-surface enabled:hover:text-ink disabled:text-ink-3'}`}>
                    {mode === 'simulator' ? <FlaskConical size={14} aria-hidden /> : <Cpu size={14} aria-hidden />}
                    {mode === 'simulator' ? 'Simulator' : 'Hardware'}
                  </button>
                ))}
              </span>
              {sourceMode === 'hardware' && !connected && (
                <>
                  <select aria-label="Serial port" value={selectedPort} onChange={(e) => setSelectedPort(e.target.value)}
                    className={`${fieldCls} max-w-[16rem] font-mono`}>
                    <option value="">Select serial port…</option>
                    {ports.map((p) => <option key={p.port} value={p.port}>{p.port} — {p.description}</option>)}
                  </select>
                  <Button disabled={pending !== null} onClick={() => void loadPorts()}>
                    <RefreshCw size={14} aria-hidden /> Refresh ports
                  </Button>
                </>
              )}
              {!connected ? (
                sourceMode === 'simulator' ? (
                  <Button variant="primary" disabled={pending !== null}
                    onClick={() => void runAction('connect', () => api.connect(scenario))}>
                    <Plug size={15} aria-hidden /> Connect simulator
                  </Button>
                ) : (
                  <Button variant="primary" disabled={pending !== null || !selectedPort}
                    onClick={() => void runAction('connect-hw', () => api.connectHardware(selectedPort))}>
                    <Plug size={15} aria-hidden /> Connect hardware
                  </Button>
                )
              ) : (
                <Button variant="dark" disabled={pending !== null}
                  onClick={() => void runAction('disconnect', api.disconnect)}>
                  <Unplug size={15} aria-hidden /> Disconnect
                </Button>
              )}
            </div>
          </div>
          {/* Single global source disclosure (wording unchanged). */}
          {shownMode === 'simulator' ? (
            <div role="status" className={`${stripCls} ${TONE_STRIP.sim}`}>
              <FlaskConical size={15} aria-hidden className="mt-0.5 shrink-0" /> SIMULATOR MODE — NOT CONNECTED TO PHYSICAL HARDWARE
            </div>
          ) : connected ? (
            <div role="status" className={`${stripCls} ${TONE_STRIP.hw}`}>
              <Cpu size={15} aria-hidden className="mt-0.5 shrink-0" /> HARDWARE MODE — CONNECTED TO PHYSICAL DEVICE VIA {snapshot?.port ?? selectedPort}
            </div>
          ) : (
            <div role="status" className={`${stripCls} ${TONE_STRIP.neutral}`}>
              <Unplug size={15} aria-hidden className="mt-0.5 shrink-0" /> HARDWARE MODE — NOT CONNECTED (select a serial port and connect; controls stay disabled until DEVICE_READY)
            </div>
          )}
        </header>
        {(error || !backendOk) && (
          <div className="mx-auto max-w-[1440px] space-y-2 px-4 pt-4 sm:px-6">
            {error && <Callout role="alert" tone="bad" icon={AlertTriangle}>{error}</Callout>}
            {!backendOk && <Callout role="alert" tone="bad" icon={ServerOff}>Backend unavailable — start the FastAPI backend, then this page will reconnect.</Callout>}
          </div>
        )}
        <main id="main-content" ref={mainRef} tabIndex={-1} className="mx-auto max-w-[1440px] px-4 py-6 outline-none sm:px-6">
          {page === 'overview' && <Overview snapshot={snapshot} backendOk={backendOk} products={products} summary={summary} onGoRun={() => setPage('run')} />}
          {page === 'run' && (
            <RunBatch snapshot={snapshot} products={products} batch={batch} setBatch={holdBatch}
              actions={{ create: api.createBatch, gateOpen: api.gateOpen, begin: api.begin, gateClosed: api.gateClosed, stop: api.stop }}
              onHome={async () => { await api.home() }} onReset={api.reset} loadItems={loadBatchItems} pending={pending} runAction={runAction}
              onSaveProfile={api.updateProfile} onCommission={api.commission}
              machine={{ apply: api.applyProfile, home: api.home, jog: api.jog }} />
          )}
          {page === 'live' && <LiveState snapshot={snapshot} events={events} pending={pending}
            onDiag={(on) => void runAction('diag', () => api.diag(on))} />}
          {page === 'batches' && <RecentBatches batches={batches} products={products} />}
        </main>
      </div>
    </div>
  )
}
