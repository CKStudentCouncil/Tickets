import {
  collection,
  doc,
  getDoc,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp
} from 'firebase/firestore'
import { auth, db } from 'src/boot/firebase'
import { TAMPER_KINDS, isToken, randomToken } from 'src/utils/screenWatermark'

// 截圖浮水印 (src/composables/useWatermark.js, firestore.rules):
//   watermarkTokens/{code}  { uid, email, userAgent, issuedAt }
//     the code on one browser tab's pages, registered by that tab
//   watermarkEvents/{id}    { uid, email, userAgent, code, kind, path,
//                             occurredAt, recordedAt }
//     the watermark taken off or hidden on someone's page
// Only super admins read them (/super_admin/trace). Names the page can be
// seen with (addresses, storage keys) don't say what this is.

const codeKey = (uid) => `cksc.sid.${uid}`
// events not yet written, kept across page loads: the page that saw one
// leaves for /error at once
const EVENTS_KEY = 'cksc.pendingReports'
const EVENTS_KEPT = 20

function load(storage, key) {
  try {
    return JSON.parse(storage.getItem(key) || 'null')
  } catch {
    return null
  }
}

function save(storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify(value))
  } catch {
    // private mode or storage full: the code is new on the next load
  }
}

const userAgent = () => String(globalThis.navigator?.userAgent || '').slice(0, 300)
const signedIn = (uid) => auth.currentUser && auth.currentUser.uid === uid
const owner = () => ({ uid: auth.currentUser.uid, email: auth.currentUser.email || '' })

// Registers `code` for the account signed in, or, when someone holds it
// already, a new one. Gives the code that was registered.
async function register(uid, code) {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (!signedIn(uid)) throw new Error('signed out')
    save(sessionStorage, codeKey(uid), { code, registered: false })
    try {
      await setDoc(doc(db, 'watermarkTokens', code), { ...owner(), userAgent: userAgent(), issuedAt: serverTimestamp() })
      save(sessionStorage, codeKey(uid), { code, registered: true })
      return code
    } catch (error) {
      // anything else (offline): this tab tries again on its next page load
      if (error?.code !== 'permission-denied') throw error
      code = randomToken() // taken: create never writes over a code
    }
  }
  throw new Error('no free watermark code')
}

// The code for this browser tab's pages: one per tab and account, kept
// while the tab stays open (sessionStorage), so a reload shows the same one.
// Given back at once, to show before it is registered; `registered` gives
// the code once it is, which differs in the rare case it was taken.
export function watermarkCode(uid) {
  const saved = load(sessionStorage, codeKey(uid))
  const code = saved && isToken(saved.code) ? saved.code : randomToken()
  const registered = saved?.registered && saved.code === code ? Promise.resolve(code) : register(uid, code)
  registered.catch(() => {})
  return { code, registered }
}

// Kept until it can be written: the page is about to leave
export function queueWatermarkEvent({ code, kind, path }) {
  if (!auth.currentUser || !TAMPER_KINDS.includes(kind)) return
  const events = load(localStorage, EVENTS_KEY) || []
  events.push({
    // the document id: writing it twice (two tabs, two pages) keeps one
    id: randomToken() + randomToken(),
    ...owner(),
    userAgent: userAgent(),
    code: isToken(code) ? code : '',
    kind,
    path: String(path || '').slice(0, 300),
    occurredAt: Date.now()
  })
  save(localStorage, EVENTS_KEY, events.slice(-EVENTS_KEPT))
}

// Writes the waiting events of the account signed in; others wait for
// theirs. Gives how many of its own are still waiting (could not be written).
let flushing = null
export function flushWatermarkEvents() {
  flushing ??= flush().finally(() => (flushing = null))
  return flushing
}

async function flush() {
  if (!auth.currentUser) return 0
  const events = load(localStorage, EVENTS_KEY) || []
  const left = []
  for (const event of events) {
    if (event?.uid !== auth.currentUser.uid) {
      left.push(event)
      continue
    }
    try {
      await setDoc(doc(db, 'watermarkEvents', /^[0-9A-F]{20}$/.test(event.id) ? event.id : randomToken() + randomToken()), {
        ...owner(),
        userAgent: String(event.userAgent || '').slice(0, 300),
        code: isToken(event.code) ? event.code : '',
        kind: TAMPER_KINDS.includes(event.kind) ? event.kind : 'hidden',
        path: String(event.path || '').slice(0, 300),
        occurredAt: Timestamp.fromMillis(Math.min(Number(event.occurredAt) || Date.now(), Date.now())),
        recordedAt: serverTimestamp()
      })
    } catch (error) {
      // refused: written already (create only), or never will be
      if (error?.code !== 'permission-denied') left.push(event)
    }
  }
  // events queued meanwhile stay
  const now = load(localStorage, EVENTS_KEY) || []
  const handled = new Set(events.map((event) => event?.id))
  save(localStorage, EVENTS_KEY, [...left, ...now.filter((event) => !handled.has(event?.id))])
  return left.filter((event) => event?.uid === auth.currentUser?.uid).length
}

// --- /super_admin/trace ---

// whom a code was given to, or null
export async function lookupWatermarkCode(code) {
  if (!isToken(code)) return null
  const snapshot = await getDoc(doc(db, 'watermarkTokens', code))
  return snapshot.exists() ? { code, ...snapshot.data() } : null
}

export async function fetchWatermarkEvents(count = 200) {
  const snapshot = await getDocsFromServer(
    query(collection(db, 'watermarkEvents'), orderBy('recordedAt', 'desc'), limit(count))
  )
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
}
