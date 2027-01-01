import { execFile, spawn as spawnChild } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const probePath = fileURLToPath(new URL('./macos-probe.js', import.meta.url))
const unavailable = Object.freeze({ idleMs: null, unlocked: false, displayAllowed: false })

async function runCommand(command, args, signal) {
  const { stdout } = await execFileAsync(command, args, {
    signal,
    timeout: 4_000,
    maxBuffer: 64 * 1024,
    env: { ...process.env, LANG: 'C', LC_ALL: 'C' },
  })
  return stdout
}

function assertMode(mode) {
  if (mode !== 'system' && mode !== 'display') throw new TypeError('Unknown keep-awake mode')
}

function isUnmanaged(output) {
  const lines = output.split(/\r?\n/).map(line => line.trim())
  return ['Enrolled via DEP:', 'MDM enrollment:'].every(prefix => {
    const entries = lines.filter(line => line.startsWith(prefix))
    return entries.length === 1 && entries[0] === `${prefix} No`
  })
}

function spawnAssertion(spawn, args, signal) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/caffeinate', args, { stdio: 'ignore' })
    let started = false
    let finished = false
    let stopped = false

    function stop() {
      if (stopped || finished) return
      stopped = true
      if (started) child.kill('SIGKILL')
    }

    function abort() {
      stop()
      reject(signal.reason)
    }

    function cleanup() {
      finished = true
      signal?.removeEventListener('abort', abort)
    }

    child.once('spawn', () => {
      started = true
      if (stopped) {
        if (!finished) child.kill('SIGKILL')
        return
      }
      resolve({ stop })
    })
    child.on('error', (error) => {
      if (!started) cleanup()
      reject(error)
    })
    child.once('exit', cleanup)
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
  })
}

export function createMacAdapter({
  run = runCommand,
  spawn = spawnChild,
  getUid = () => process.getuid?.(),
  getConsoleUid = async () => (await stat('/dev/console')).uid,
} = {}) {
  async function verifiedUnmanaged(signal) {
    try {
      return isUnmanaged(await run('/usr/bin/profiles', ['status', '-type', 'enrollment'], signal))
    } catch {
      signal?.throwIfAborted()
      return false
    }
  }

  async function inspect(mode, signal) {
    assertMode(mode)
    signal?.throwIfAborted()
    try {
      const uid = getUid()
      if (!Number.isInteger(uid) || uid < 1) return unavailable
      // Take the session and idle sample after the policy command, which can
      // take longer and would otherwise make the idle sample stale.
      const unmanaged = mode === 'display' && await verifiedUnmanaged(signal)
      signal?.throwIfAborted()
      const [consoleUid, output] = await Promise.all([
        getConsoleUid(),
        run('/usr/bin/osascript', ['-l', 'JavaScript', probePath, mode], signal),
      ])
      signal?.throwIfAborted()
      const session = JSON.parse(output)
      if (consoleUid !== uid || session?.userId !== uid || session.console !== true ||
          session.loggedIn !== true || session.locked !== false ||
          !Number.isSafeInteger(session.idleMs) || session.idleMs < 0) return unavailable

      return {
        idleMs: session.idleMs,
        unlocked: true,
        displayAllowed: unmanaged && session.managedLock === false,
      }
    } catch (error) {
      signal?.throwIfAborted()
      return unavailable
    }
  }
  async function hold(mode, durationSeconds, signal, minIdleMs = 0) {
    assertMode(mode)
    if (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 0x7fffffff) {
      throw new RangeError('Keep-awake duration must be a positive integer in seconds')
    }
    if (!Number.isFinite(minIdleMs) || minIdleMs < 0) {
      throw new RangeError('Minimum idle time must be a finite nonnegative number in milliseconds')
    }
    const state = await inspect(mode, signal)
    signal?.throwIfAborted()
    if (!state.unlocked) throw new Error('No unlocked foreground macOS session')
    if (mode === 'display' && !state.displayAllowed) {
      throw new Error('Display hold requires a verified unmanaged Mac without a managed lock policy')
    }
    if (state.idleMs < minIdleMs) return null
    const flags = mode === 'display' ? '-di' : '-i'
    const lease = await spawnAssertion(spawn, [flags, '-t', String(durationSeconds)], signal)
    signal?.throwIfAborted()
    return lease
  }

  return { inspect, hold }
}
