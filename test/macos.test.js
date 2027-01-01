import { EventEmitter } from 'node:events'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMacAdapter } from '../macos.js'

const session = {
  idleMs: 84_250, userId: 501, console: true, loggedIn: true,
  locked: false, managedLock: false,
}
const unmanaged = 'Enrolled via DEP: No\nMDM enrollment: No\n'

function fixture({ probe = session, enrollment = unmanaged, getConsoleUid = async () => 501, spawn, run } = {}) {
  const calls = []
  const adapter = createMacAdapter({
    getUid: () => 501,
    getConsoleUid,
    run: run ?? (async (command, args) => {
      calls.push([command, args])
      if (command === '/usr/bin/osascript') return JSON.stringify(probe)
      if (command === '/usr/bin/profiles') return enrollment
      throw new Error('unexpected probe')
    }),
    spawn,
  })
  return { adapter, calls }
}

test('reads idle time in the logged-in console session without a policy probe in system mode', async () => {
  const { adapter, calls } = fixture()
  assert.deepEqual(await adapter.inspect('system'), {
    idleMs: 84_250, unlocked: true, displayAllowed: false,
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], '/usr/bin/osascript')
  assert.match(calls[0][1].at(-2), /macos-probe\.js$/)
})

function fakeChild() {
  const child = new EventEmitter()
  child.kills = 0
  child.kill = () => {
    child.kills += 1
    queueMicrotask(() => child.emit('exit', null, 'SIGKILL'))
    return true
  }
  return child
}

test('starts a bounded system assertion and can stop it idempotently', async () => {
  const child = fakeChild()
  const commands = []
  const { adapter } = fixture({
    spawn: (command, args) => {
      commands.push([command, args])
      queueMicrotask(() => child.emit('spawn'))
      return child
    },
  })
  const lease = await adapter.hold('system', 23)
  assert.deepEqual(commands, [['/usr/bin/caffeinate', ['-i', '-t', '23']]])
  lease.stop()
  lease.stop()
  assert.equal(child.kills, 1)
})

test('allows a display assertion only for an affirmatively unmanaged console', async () => {
  const child = fakeChild()
  const commands = []
  const { adapter, calls } = fixture({
    spawn: (command, args) => {
      commands.push([command, args])
      queueMicrotask(() => child.emit('spawn'))
      return child
    },
  })
  assert.deepEqual(await adapter.inspect('display'), {
    idleMs: 84_250, unlocked: true, displayAllowed: true,
  })
  assert.deepEqual(calls[0], ['/usr/bin/profiles', ['status', '-type', 'enrollment']])
  const lease = await adapter.hold('display', 18)
  assert.deepEqual(commands, [['/usr/bin/caffeinate', ['-di', '-t', '18']]])
  lease.stop()
})

test('does not start display hold when lock is managed or enrollment is unverified', async () => {
  const cases = [
    { probe: { ...session, managedLock: true } },
    { probe: { ...session, managedLock: null } },
    { enrollment: 'Enrolled via DEP: No\nMDM enrollment: Yes (User Approved)\n' },
    { enrollment: 'Enrolled via DEP: Yes\nMDM enrollment: No\n' },
    { enrollment: 'MDM enrollment: No\n' },
    { enrollment: 'Enrolled via DEP: No\nMDM enrollment: No\nMDM enrollment: Yes\n' },
    { enrollment: '' },
    {
      run: async command => {
        if (command === '/usr/bin/osascript') return JSON.stringify(session)
        throw new Error('profiles unavailable')
      },
    },
  ]
  for (const inputs of cases) {
    const { adapter } = fixture({
      ...inputs, spawn: () => assert.fail('display hold started'),
    })
    assert.deepEqual(await adapter.inspect('display'), {
      idleMs: 84_250, unlocked: true, displayAllowed: false,
    })
    await assert.rejects(adapter.hold('display', 18), /verified unmanaged Mac/)
  }
})

test('does not start when the logged-in foreground session cannot be verified', async () => {
  const cases = [
    { probe: { ...session, locked: true } },
    { probe: { ...session, locked: null } },
    { probe: { ...session, console: false } },
    { probe: { ...session, loggedIn: false } },
    { probe: { ...session, userId: 502 } },
    { getConsoleUid: async () => 502 },
    { probe: { ...session, idleMs: -1 } },
    { probe: { ...session, idleMs: null } },
    { run: async () => '<unparseable>' },
    { run: async () => { throw new Error('no GUI') } },
  ]
  for (const inputs of cases) {
    const { adapter } = fixture({
      ...inputs, spawn: () => assert.fail('hold started outside an unlocked console'),
    })
    assert.deepEqual(await adapter.inspect('system'), {
      idleMs: null, unlocked: false, displayAllowed: false,
    })
    await assert.rejects(adapter.hold('system', 10), /No unlocked foreground/)
  }
})

test('does not probe or spawn after abort, or accept an invalid duration', async () => {
  const controller = new AbortController()
  controller.abort()
  const { adapter, calls } = fixture({ spawn: () => assert.fail('unexpected assertion') })
  await assert.rejects(adapter.inspect('system', controller.signal), { name: 'AbortError' })
  await assert.rejects(adapter.hold('system', 1, controller.signal), { name: 'AbortError' })
  for (const duration of [0, -1, 1.5, Infinity, '20', 0x80000000]) {
    await assert.rejects(adapter.hold('system', duration), RangeError)
  }
  assert.deepEqual(calls, [])
})

test('kills an assertion that spawns after startup was aborted', async () => {
  const controller = new AbortController()
  const child = fakeChild()
  let markSpawnRequested
  const spawnRequested = new Promise(resolve => { markSpawnRequested = resolve })
  const { adapter } = fixture({
    spawn: () => {
      markSpawnRequested()
      return child
    },
  })
  const result = adapter.hold('system', 20, controller.signal)
  await spawnRequested
  controller.abort()
  await assert.rejects(result, { name: 'AbortError' })
  child.emit('spawn')
  assert.equal(child.kills, 1)
})

test('releases an active assertion when aborted and propagates spawn failures', async () => {
  const controller = new AbortController()
  const child = fakeChild()
  const normal = fixture({
    spawn: () => {
      queueMicrotask(() => child.emit('spawn'))
      return child
    },
  })
  const lease = await normal.adapter.hold('system', 20, controller.signal)
  controller.abort()
  lease.stop()
  assert.equal(child.kills, 1)

  const brokenChild = fakeChild()
  const broken = fixture({
    spawn: () => {
      queueMicrotask(() => brokenChild.emit('error', new Error('unavailable')))
      return brokenChild
    },
  })
  await assert.rejects(broken.adapter.hold('system', 20), /unavailable/)
  assert.equal(brokenChild.kills, 0)
})

test('skips the assertion when newer keyboard or mouse activity lowers the idle time', async () => {
  let idleMs = 75_000
  const { adapter } = fixture({
    run: async (command) => {
      if (command === '/usr/bin/profiles') {
        idleMs = 100
        return unmanaged
      }
      return JSON.stringify({ ...session, idleMs })
    },
    spawn: () => assert.fail('assertion started after keyboard or mouse input'),
  })
  assert.equal((await adapter.inspect('system')).idleMs, 75_000)
  assert.equal(await adapter.hold('display', 18, undefined, 60_000), null)
  assert.equal(await adapter.hold('system', 18, undefined, 60_000), null)
})
