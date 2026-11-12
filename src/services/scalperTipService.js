import { collection, deleteDoc, doc, getDoc, getDocs, getDocsFromServer, query, serverTimestamp, updateDoc, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from 'src/boot/firebase'
import { RETRYABLE, byCreatedAtDesc } from 'src/services/orderService'
import { PARTY_YEAR } from 'src/services/partySurveyService'

// 檢舉黃牛 (functions/lib/scalperTips.js). Anyone signed in reports a
// scalper with links or screenshots (/report); submitScalperTip puts the
// screenshots in the council's Google Drive and saves the tip. Super admins
// and developers handle them on /super_admin/scalper-tips (黃牛檢舉).
//   scalperTips/{id}  { platform, seller, price, orderId, serials,
//                     description, links, photos: [{ fileId, name,
//                     contentType, size, url }], year, status, reply,
//                     reporterUid, reporterEmail, reporterName, createdAt };
//                     once handled also handledAt, handledByUid, handledByName

const submitCallable = httpsCallable(functions, 'submitScalperTip', { timeout: 120_000 })

const tipsRef = () => collection(db, 'scalperTips')
const tipRef = (id) => doc(db, 'scalperTips', id)

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const toItem = (snapshot) => ({ id: snapshot.id, ...snapshot.data() })

/* ---------- reporters ---------- */

// { requestId, platform, seller, price, orderId, serials, description, links,
// photos: [{ name, contentType, data }] } (data in base64); returns { id }.
// Retries a lost or busy call with the same requestId, so the tip is saved
// and its screenshots uploaded once.
export async function submitScalperTip(input) {
  for (let attempt = 1; ; attempt++) {
    try {
      const { data } = await submitCallable({ ...input, year: PARTY_YEAR })
      return data
    } catch (error) {
      if (!RETRYABLE.includes(error?.code) || attempt >= 3) throw error
      await wait(500 * attempt + Math.random() * 1000)
    }
  }
}

// Every tip this account sent. Must filter on reporterUid: the rules reject
// queries that could return someone else's.
export async function fetchMyScalperTips(uid) {
  const snapshot = await getDocs(query(tipsRef(), where('reporterUid', '==', uid)))
  return snapshot.docs.map(toItem).sort(byCreatedAtDesc)
}

// The reporter only while nobody has handled it; super admins any
// (firestore.rules). trashScalperTipPhotos moves its screenshots to the
// Drive's trash.
export function deleteScalperTip(id) {
  return deleteDoc(tipRef(id))
}

/* ---------- super admins ---------- */

// every tip, newest first
export async function fetchScalperTips() {
  const snapshot = await getDocsFromServer(tipsRef())
  return snapshot.docs.map(toItem).sort(byCreatedAtDesc)
}

export async function fetchScalperTip(id) {
  const snapshot = await getDoc(tipRef(id))
  return snapshot.exists() ? toItem(snapshot) : null
}

// The status and the reply the reporter sees, signed by whoever handled it
export function handleScalperTip(id, { status, reply }, { uid, name }) {
  return updateDoc(tipRef(id), {
    status,
    reply: String(reply || '').trim(),
    handledAt: serverTimestamp(),
    handledByUid: uid,
    handledByName: String(name || '').slice(0, 80)
  })
}
