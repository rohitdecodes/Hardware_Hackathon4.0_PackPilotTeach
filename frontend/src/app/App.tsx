import { LayoutDashboard, PlayCircle, Activity, History } from 'lucide-react'

const nav = [
  { label: 'Overview', icon: LayoutDashboard },
  { label: 'Run Batch', icon: PlayCircle },
  { label: 'Live State', icon: Activity },
  { label: 'Recent Batches', icon: History },
]

export function App() {
  return (
    <div className="min-h-screen flex">
      <aside className="w-60 bg-[#17202b] text-white p-5 flex flex-col gap-1" aria-label="Primary">
        <div className="mb-6">
          <p className="text-lg font-bold tracking-wide">PackPilot-Teach</p>
          <p className="text-xs text-slate-300">M3 hex nut · 8-pocket wheel</p>
        </div>
        <nav className="flex flex-col gap-1">
          {nav.map((item, i) => (
            <a key={item.label} href="#" aria-current={i === 0 ? 'page' : undefined}
               className={`flex items-center gap-2 rounded px-3 py-2 text-sm ${i === 0 ? 'bg-teal-700' : 'hover:bg-slate-700'}`}>
              <item.icon size={16} aria-hidden /> {item.label}
            </a>
          ))}
        </nav>
        <p className="mt-auto text-[11px] text-slate-400">Hardware: Coming in Phase 2</p>
      </aside>
      <main className="flex-1 p-6">
        <div role="status" className="mb-4 rounded border border-amber-500 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900">
          SIMULATOR MODE — NOT CONNECTED TO PHYSICAL HARDWARE
        </div>
        <h1 className="text-2xl font-bold">Overview</h1>
        <p className="mt-2 text-slate-600">Scaffold milestone — device, batch and live features arrive in later milestones.</p>
        <section aria-label="Status" className="mt-6 grid gap-4 sm:grid-cols-3">
          <div className="rounded bg-white p-4 shadow-sm"><p className="text-xs uppercase text-slate-500">Device</p><p className="mt-1 font-semibold">Disconnected</p></div>
          <div className="rounded bg-white p-4 shadow-sm"><p className="text-xs uppercase text-slate-500">Machine state</p><p className="mt-1 font-semibold">DISCONNECTED</p></div>
          <div className="rounded bg-white p-4 shadow-sm"><p className="text-xs uppercase text-slate-500">Profile</p><p className="mt-1 font-semibold">M3 hex nut — SIMULATION ONLY</p></div>
        </section>
      </main>
    </div>
  )
}
