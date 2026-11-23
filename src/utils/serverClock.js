// The server's clock, as seen from this browser. Sale windows and countdowns
// must not follow the device's own clock: a phone set an hour ahead would
// otherwise show the order form an hour early (createOrder refuses the order
// anyway, by the server's time; this only keeps the page honest).
//
// The time comes from the Date header of a request to our own site (Cloudflare
// keeps it right). It has whole seconds only, so the server's time was
// somewhere in [Date, Date + 1 s) while the request was out; the middle of
// both ranges is taken. That is good to about half a second plus half the
// round trip, plenty for a page that ticks once a second.
//
// What is kept is the offset from the device's clock (Date.now()), not a
// monotonic reading: performance.now() stops while a phone sleeps, Date.now()
// does not. The offset goes stale only when the device's clock is changed
// while the page is open, which `tick` notices (Date.now() and
// performance.now() part ways) and which also means leaving the browser
// (visibilitychange); either one syncs again.

const RESYNC_MS = 5 * 60 * 1000
const RETRY_MS = [2000, 5000, 15000, 30000]
// a fresh sample closer than this to the current offset is noise
// (the header's whole seconds), not a change
const KEEP_WITHIN_MS = 1000
// Date.now() and performance.now() drifting this far apart between two looks
// means the device's clock was changed (or the device slept)
const JUMP_MS = 2000

// pure: the offset (server − device, ms) one sample gives. `sentAt` and
// `receivedAt` are Date.now() around the request, `dateHeader` its Date header.
export function offsetFromSample({ sentAt, receivedAt, dateHeader }) {
  const serverSecond = Date.parse(dateHeader)
  if (!Number.isFinite(serverSecond) || !(receivedAt >= sentAt)) return null
  return serverSecond + 500 - (sentAt + receivedAt) / 2
}

// pure: the offset to use after a new sample, given the one in use (null
// before the first sample)
export function nextOffset(current, sample) {
  if (sample === null) return current
  if (current !== null && Math.abs(sample - current) < KEEP_WITHIN_MS) return current
  return sample
}

let offset = null
let syncing = null
let retry = 0
let retryTimer = null
let started = false
let lastLook = null
const listeners = new Set()

// ms since the epoch by the server's clock (the device's until the first sync)
export function serverNowMs() {
  return Date.now() + (offset ?? 0)
}

export function serverNow() {
  return new Date(serverNowMs())
}

export function isServerClockSynced() {
  return offset !== null
}

// `listener()` runs whenever the offset changes; returns an unsubscribe
export function onServerClockChange(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

async function sample() {
  const sentAt = Date.now()
  const response = await fetch(`/?clock=${sentAt.toString(36)}${Math.random().toString(36).slice(2, 8)}`, {
    method: 'HEAD',
    cache: 'no-store',
    credentials: 'omit'
  })
  const receivedAt = Date.now()
  return offsetFromSample({ sentAt, receivedAt, dateHeader: response.headers.get('date') })
}

// Syncs with the server; resolves once done (also when it failed, keeping
// the offset there was). Calls made while one runs share it.
export function syncServerClock() {
  if (syncing) return syncing
  syncing = (async () => {
    try {
      const value = await sample()
      if (value === null) throw new Error('no Date header')
      const next = nextOffset(offset, value)
      retry = 0
      if (next !== offset) {
        offset = next
        for (const listener of listeners) listener()
      }
    } catch (error) {
      console.warn('Server clock sync failed:', error)
      clearTimeout(retryTimer)
      retryTimer = setTimeout(syncServerClock, RETRY_MS[Math.min(retry++, RETRY_MS.length - 1)])
    } finally {
      lastLook = look()
      syncing = null
    }
  })()
  return syncing
}

function look() {
  return { wall: Date.now(), mono: performance.now() }
}

// Syncs again when the device's clock jumped since the last look
function tick() {
  const before = lastLook
  lastLook = look()
  if (!before) return
  const drift = lastLook.wall - before.wall - (lastLook.mono - before.mono)
  if (Math.abs(drift) > JUMP_MS) syncServerClock()
}

// Starts syncing (once per page): now, every few minutes, when the page comes
// back into view and when the device's clock jumps. Resolves after the first
// sync, or after `waitMs` at most, whichever comes first.
export function startServerClock({ waitMs = 1500 } = {}) {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return Promise.resolve()
  if (!started) {
    started = true
    lastLook = look()
    setInterval(syncServerClock, RESYNC_MS)
    setInterval(tick, 1000)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') syncServerClock()
    })
    window.addEventListener('pageshow', () => syncServerClock())
  }
  const first = offset === null ? syncServerClock() : Promise.resolve()
  return Promise.race([first, new Promise((resolve) => setTimeout(resolve, waitMs))])
}
