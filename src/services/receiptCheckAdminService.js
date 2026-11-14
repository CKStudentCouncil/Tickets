import { collection, deleteField, doc, getDocs, getDocsFromServer, serverTimestamp, updateDoc } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from 'src/boot/firebase'

// 領票確認 as super admins use it (functions/lib/receiptChecks.js); what
// buyers call is in receiptCheckService.js. Kept apart so this code reaches
// staff only (cloudflare/README.md)

const prepareCallable = httpsCallable(functions, 'prepareReceiptCheck', { timeout: 120_000 })
const sendCallable = httpsCallable(functions, 'sendReceiptCheck', { timeout: 540_000 })
const statusCallable = httpsCallable(functions, 'getReceiptCheckStatus')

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
