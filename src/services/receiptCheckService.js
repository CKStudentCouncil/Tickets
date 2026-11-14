import { collection, deleteField, doc, getDocs, getDocsFromServer, serverTimestamp, updateDoc } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from 'src/boot/firebase'
import { RETRYABLE } from 'src/services/orderService'

// 領票確認 (functions/lib/receiptChecks.js).
//   receiptChecks/{orderId}  what was sent to an order's buyer and what they
//                            answered; super admins read them and mark one
//                            as dealt with (firestore.rules)

const prepareCallable = httpsCallable(functions, 'prepareReceiptCheck', { timeout: 120_000 })
const sendCallable = httpsCallable(functions, 'sendReceiptCheck', { timeout: 540_000 })
const statusCallable = httpsCallable(functions, 'getReceiptCheckStatus')
const getCallable = httpsCallable(functions, 'getReceiptCheck')
const submitCallable = httpsCallable(functions, 'submitReceiptCheck', { timeout: 120_000 })

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function withRetry(call) {
  for (let attempt = 1; ; attempt++) {
    try {
      return (await call()).data
    } catch (error) {
      if (!RETRYABLE.includes(error?.code) || attempt >= 3) throw error
      await wait(500 * attempt + Math.random() * 1000)
    }
  }
}

/* ---------- buyers, without signing in ---------- */

// what /receipt/:key shows; throws functions/not-found for a link that is
// not (or no longer) one
export const fetchReceiptCheck = (key) => withRetry(() => getCallable({ key }))

// { key, requestId, answer, serials, note, photos, source }; retried with the
// same requestId, so an answer and its photos are saved once
export const submitReceiptCheck = (input) => withRetry(() => submitCallable(input))

/* ---------- super admins ---------- */

// { target, filters, message, skipAnswered } -> { jobId, total, counts, skippedAnswered }
export const prepareReceiptCheck = async (payload) => (await prepareCallable(payload)).data
export const sendReceiptCheck = async (jobId) => (await sendCallable({ jobId })).data
export const fetchReceiptCheckStatus = async (jobId) => (await statusCallable({ jobId })).data

const toItem = (snapshot) => ({ id: snapshot.id, ...snapshot.data() })
const millis = (value) => value?.toMillis?.() ?? 0

// every check, the latest answer first, then the latest sent
export async function fetchReceiptChecks() {
  const snapshot = await getDocsFromServer(collection(db, 'receiptChecks'))
  return snapshot.docs.map(toItem).sort((a, b) =>
    millis(b.answeredAt) - millis(a.answeredAt) || millis(b.queuedAt) - millis(a.queuedAt))
}

// an order's answers, oldest first
export async function fetchReceiptAnswers(orderId) {
  const snapshot = await getDocs(collection(db, 'receiptChecks', orderId, 'answers'))
  return snapshot.docs.map(toItem).sort((a, b) => millis(a.at) - millis(b.at))
}

// 已處理, signed; `done` false takes the mark off
export function markReceiptReviewed(orderId, done, { uid, name }) {
  return updateDoc(doc(db, 'receiptChecks', orderId), done
    ? { reviewedAt: serverTimestamp(), reviewedByUid: uid, reviewedByName: String(name || '').slice(0, 100) }
    : { reviewedAt: deleteField(), reviewedByUid: deleteField(), reviewedByName: deleteField() })
}
