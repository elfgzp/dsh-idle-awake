// Read-only JavaScript for Automation probe, loaded by /usr/bin/osascript.
ObjC.import('CoreGraphics')
ObjC.import('Foundation')

function run(args) {
  const ref = $.CGSessionCopyCurrentDictionary()
  const session = ObjC.deepUnwrap(ObjC.castRefToObject(ref))
  if (!session || typeof session !== 'object') return '{}'

  // CoreGraphics kCGEventSourceStateHIDSystemState and kCGAnyInputEventType.
  const idleMs = Math.floor($.CGEventSourceSecondsSinceLastEventType(1, 0xffffffff) * 1_000)
  const managedLock = args[0] === 'display' && [
    'idleTime', 'loginWindowIdleTime', 'askForPassword', 'askForPasswordDelay',
  ].some(key => $.NSUserDefaults.standardUserDefaults.objectIsForcedForKeyInDomain(key, 'com.apple.screensaver'))

  // The WindowServer lock marker is omitted on an unlocked console. Treat
  // unexpected values as locked. Refuse sessions that are off-console/logged out.
  const locked = ['CGSSessionScreenIsLocked', 'kCGSSessionScreenIsLocked'].some(key => {
    const value = session[key]
    return value !== undefined && value !== false && value !== 0
  })
  return JSON.stringify({
    idleMs,
    userId: session.kCGSSessionUserIDKey,
    console: session.kCGSSessionOnConsoleKey,
    loggedIn: session.kCGSessionLoginDoneKey,
    locked,
    managedLock,
  })
}
