import '@testing-library/jest-dom/vitest'

// F7: timestamps render in local time; pin the zone so component tests are deterministic.
;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'UTC'

/*
 * Tests never reach a real backend. Without this, a locally running API on
 * 127.0.0.1:8000 answers <App/>'s requests after the jsdom environment has been
 * torn down ("window is not defined"), making results depend on the machine.
 * Network calls fail immediately, exactly like "backend unavailable".
 */
class OfflineWebSocket {
  onmessage: ((ev: MessageEvent) => void) | null = null
  onclose: ((ev: CloseEvent) => void) | null = null
  close() { /* never connected */ }
  send() { /* never connected */ }
}

vi.stubGlobal('fetch', () => Promise.reject(new TypeError('network disabled in tests')))
vi.stubGlobal('WebSocket', OfflineWebSocket)
