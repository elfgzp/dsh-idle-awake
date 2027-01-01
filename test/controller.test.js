import assert from 'node:assert/strict'
import test from 'node:test'
import { createController } from '../controller.js'

function fixture(options = {}) {
  const readings = { idleMs: 0, unlocked: true, displayAllowed: true }
  const calls = []
  let timestamp = 0
  const observed = []
  const settings = { mode: 'system', idleSeconds: 45, durationMinutes: 1, ...options }
  const adapter = {
    inspect: async () => ({ ...readings }),
    hold: async (mode, seconds) => {
      const call = { mode, seconds, stops: 0 }
      calls.push(call)
      return { stop() { call.stops++ } }
    },
  }
  const controller = createController({
    adapter, settings, now: () => timestamp, onState: state => observed.push(state),
  })
  return { controller, readings, calls, observed, adapter, time: t => { timestamp = t } }
}

test('checks genuine idle time, applies one finite lease, and stops on input', async () => {
  const f = fixture()
  await f.controller.check()
  f.readings.idleMs = 44_999
  await f.controller.check()
  assert.equal(f.calls.length, 0)
  f.readings.idleMs = 45_000
  await f.controller.check()
  await f.controller.check()
  assert.deepEqual(f.calls, [{ mode: 'system', seconds: 20, stops: 0 }])
  f.readings.idleMs = 8
  await f.controller.check()
  assert.equal(f.calls[0].stops, 1)
  assert.deepEqual(f.observed, ['active', 'holding', 'active'])
})

test('refreshes an idle lease and releases it on session lock', async () => {
  const f = fixture()
  f.readings.idleMs = 90_000
  await f.controller.check()
  f.time(15_000)
  await f.controller.check()
  assert.deepEqual(f.calls.map(c => c.stops), [1, 0])
  f.readings.unlocked = false
  await f.controller.check()
  assert.deepEqual(f.calls.map(c => c.stops), [1, 1])
  assert.equal(f.observed.at(-1), 'no-unlocked-console')
})

test('releases when a fresh check detects input during renewal', async () => {
  const f = fixture()
  f.readings.idleMs = 90_000
  await f.controller.check()
  f.time(15_000)
  f.adapter.hold = async (_mode, _seconds, _signal, minIdleMs) => {
    assert.equal(minIdleMs, 45_000)
    return null
  }
  await f.controller.check()
  assert.equal(f.calls[0].stops, 1)
  assert.equal(f.observed.at(-1), 'active')
})

test('display mode declines without explicit permission, including policy changes', async () => {
  const f = fixture({ mode: 'display' })
  f.readings.idleMs = 90_000
  f.readings.displayAllowed = undefined
  await f.controller.check()
  assert.equal(f.calls.length, 0)
  assert.equal(f.observed.at(-1), 'display-restricted')
  f.readings.displayAllowed = true
  await f.controller.check()
  assert.equal(f.calls[0].mode, 'display')
  f.readings.displayAllowed = false
  await f.controller.check()
  assert.equal(f.calls[0].stops, 1)
})

test('stops on probe failure and can recover on an available console', async () => {
  const f = fixture()
  const inspect = f.adapter.inspect
  f.readings.idleMs = 90_000
  await f.controller.check()
  f.adapter.inspect = async () => { throw new Error('unavailable') }
  await f.controller.check()
  assert.equal(f.calls[0].stops, 1)
  assert.equal(f.observed.at(-1), 'probe-error')
  f.adapter.inspect = inspect
  f.readings.idleMs = null
  await f.controller.check()
  assert.equal(f.calls.length, 1)
  f.readings.idleMs = 90_000
  await f.controller.check()
  assert.equal(f.calls.length, 2)
})

test('clamps the final lease to the session and does not resume it after expiry', async () => {
  const f = fixture()
  f.readings.idleMs = 90_000
  f.time(50_000)
  await f.controller.check()
  assert.equal(f.calls[0].seconds, 10)
  f.time(60_000)
  await f.controller.check()
  assert.equal(f.calls[0].stops, 1)
  assert.equal(f.observed.at(-1), 'expired')
  f.time(40_000)
  await f.controller.check()
  assert.equal(f.calls.length, 1)
})

test('ignores overlapping polls and releases a hold after disposal', async () => {
  const f = fixture()
  f.readings.idleMs = 90_000
  let startHold
  let finishHold
  let stopped = 0
  const started = new Promise(resolve => { startHold = resolve })
  const finished = new Promise(resolve => { finishHold = resolve })
  f.adapter.hold = (_mode, _seconds, signal) => {
    startHold(signal)
    return finished
  }
  const pending = f.controller.check()
  const signal = await started
  await f.controller.check()
  f.controller.stop()
  assert.equal(signal.aborted, true)
  finishHold({ stop() { stopped++ } })
  await pending
  assert.equal(stopped, 1)
  assert.deepEqual(f.observed, ['stopped'])
})
