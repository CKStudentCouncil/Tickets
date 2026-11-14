// The staff pages' code is served only to staff (cloudflare/_worker.js): the
// browser has to hold a cookie with the account's Firebase ID token before it
// loads them. ensureStaffSession() sets or renews it; the router waits for it
// before opening a staff page (src/router/index.js).
//
// Off in `quasar dev` and the emulator test site, which have no worker and
// serve every chunk.
import { auth } from 'src/boot/firebase'

const ENABLED = !process.env.DEV && process.env.FIREBASE_EMULATORS !== 'true'

// renewed this long before the token in the cookie runs out
const RENEW_BEFORE_MS = 5 * 60 * 1000

let session = { uid: null, expiresAt: 0 }
let pending = null

// whether the cookie is there for the signed-in account and stays good a while
export function hasStaffSession() {
  if (!ENABLED) return true
  return !!auth.currentUser && session.uid === auth.currentUser.uid && session.expiresAt - Date.now() > RENEW_BEFORE_MS
}

// Sets the cookie for the signed-in account unless it is already good; with
// `force`, also when it is (a new token). Never throws: the staff page's own
// load then fails, and the router reloads it (src/router/index.js).
export function ensureStaffSession({ force = false } = {}) {
  if (!ENABLED || !auth.currentUser) return Promise.resolve(false)
  if (!force && hasStaffSession()) return Promise.resolve(true)
  if (pending) return pending

  const user = auth.currentUser
  pending = (async () => {
    try {
      // a fresh token if this one runs out within five minutes
      const { token, expirationTime } = await user.getIdTokenResult()
      const response = await fetch('/__session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        credentials: 'same-origin'
      })
      const body = response.ok ? await response.json() : null
      if (!body?.rank) {
        session = { uid: null, expiresAt: 0 }
        return false
      }
      session = { uid: user.uid, expiresAt: body.expiresAt || Date.parse(expirationTime) }
      return true
    } catch (error) {
      console.warn('Staff session:', error)
      return false
    } finally {
      pending = null
    }
  })()
  return pending
}

// drops the cookie, e.g. on sign-out
export async function endStaffSession() {
  if (!ENABLED) return
  session = { uid: null, expiresAt: 0 }
  try {
    await fetch('/__session', { method: 'DELETE', credentials: 'same-origin' })
  } catch {
    // the cookie runs out with its token within the hour anyway
  }
}
