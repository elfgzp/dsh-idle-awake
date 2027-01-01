const LEASE_SECONDS = 20
const RENEW_AFTER_MS = 15_000

export function createController({ adapter, settings, now = Date.now, onState = () => {} }) {
  const lifecycle = new AbortController()
  const { signal } = lifecycle
  const start = now()
  const end = start + settings.durationMinutes * 60_000
  let lease
  let nextRenewal = 0
  let pending = false
  let state

  function publish(next) {
    if (state === next) return
    state = next
    onState(next)
  }

  function release(next) {
    const old = lease
    lease = undefined
    old?.stop()
    publish(next)
  }

  function remainingSeconds() {
    const at = now()
    return at < start ? 0 : Math.floor((end - at) / 1000)
  }

  async function check() {
    if (signal.aborted || pending || state === 'expired') return
    if (remainingSeconds() < 1) return release('expired')
    pending = true
    try {
      const reading = await adapter.inspect(settings.mode, signal)
      if (signal.aborted) return
      if (remainingSeconds() < 1) return release('expired')
      if (reading?.unlocked !== true) return release('no-unlocked-console')
      if (settings.mode === 'display' && reading.displayAllowed !== true) return release('display-restricted')
      if (!Number.isFinite(reading.idleMs) || reading.idleMs < 0) return release('idle-unavailable')
      if (reading.idleMs < settings.idleSeconds * 1000) return release('active')
      if (lease && now() < nextRenewal) return

      const seconds = Math.min(LEASE_SECONDS, remainingSeconds())
      const renewal = await adapter.hold(settings.mode, seconds, signal, settings.idleSeconds * 1000)
      if (!renewal) {
        if (!signal.aborted) release('active')
        return
      }
      if (signal.aborted || remainingSeconds() < 1) {
        renewal.stop()
        if (!signal.aborted) release('expired')
        return
      }
      const old = lease
      lease = renewal
      nextRenewal = now() + RENEW_AFTER_MS
      old?.stop()
      publish('holding')
    } catch {
      if (!signal.aborted) release('probe-error')
    } finally {
      pending = false
    }
  }

  return {
    check,
    stop() {
      if (!signal.aborted) {
        lifecycle.abort()
        release('stopped')
      }
    },
  }
}
