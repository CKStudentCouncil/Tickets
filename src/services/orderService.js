// Orders as buyers use them (signed in; the rules allow only their own), and
// the helpers other services share. What only staff call is in
// orderAdminService.js, so its code reaches staff only (cloudflare/README.md).
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { auth, db, functions } from 'src/boot/firebase'
import { createCheckoutRecovery, submitRecoveredCheckout } from 'src/utils/checkoutRecovery'
import { parseDate } from 'src/utils/datetime'

const createOrderCallable = httpsCallable(functions, 'createOrder')

// Errors where the order may or may not have been saved, or the server was
// just too busy; retrying with the same requestId is safe (the server returns
// the order that was already created instead of creating a second one).
export const RETRYABLE = ['functions/aborted', 'functions/unavailable', 'functions/deadline-exceeded', 'functions/internal']

export function createRequestId() {
  return crypto.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function byCreatedAtDesc(a, b) {
  return (parseDate(b.createdAt)?.getTime() || 0) - (parseDate(a.createdAt)?.getTime() || 0)
}

/* ---------- buyers (signed in; the rules allow only their own orders) ---------- */

function checkoutRecovery() {
  let storage
  try { storage = window.localStorage } catch {
    throw Object.assign(new Error('無法保存訂單確認資訊，請允許網站儲存資料後再試。'), { code: 'checkout/storage-unavailable' })
  }
  return createCheckoutRecovery({ storage, createId: createRequestId })
}

export function getPendingCheckout(uid = auth.currentUser?.uid) {
  return uid ? checkoutRecovery().get(uid) : null
}

// The server takes the email and uid from auth. Persist before sending so a
// lost response can be retried after another click, navigation or reload.
// The Turnstile token is not persisted: it is single-use, and the server
// remembers per requestId that a checkout already passed.
export function submitOrder(orderPayload, { uid = auth.currentUser?.uid, turnstileToken = '' } = {}) {
  return submitRecoveredCheckout({
    recovery: checkoutRecovery(), uid, payload: orderPayload, retryable: RETRYABLE,
    invoke: async (payload, requestId) => {
      if (auth.currentUser?.uid !== uid) {
        throw Object.assign(new Error('登入帳號已變更，請改回原訂購帳號確認訂單。'), { code: 'checkout/account-changed' })
      }
      const { data } = await createOrderCallable({ orderPayload: payload, requestId, turnstileToken })
      return data
    },
    wait: (attempt) => wait(500 * attempt + Math.random() * 1000)
  })
}

// Must filter on userId: the rules reject queries that could return other
// buyers' orders
export async function fetchMyOrders(uid) {
  const snapshot = await getDocs(query(collection(db, 'orders'), where('userId', '==', uid)))
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort(byCreatedAtDesc)
}

// One order: buyers get only their own, staff any. A missing order and
// someone else's order both come back as null (the rules deny both).
export async function fetchOrder(orderId) {
  if (!orderId) return null

  try {
    const snap = await getDoc(doc(db, 'orders', orderId))
    return snap.exists() ? { id: snap.id, ...snap.data() } : null
  } catch (error) {
    if (error?.code === 'permission-denied') return null
    throw error
  }
}

export const cancelledOf = (snapshot) => snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
export const byCancelledAtDesc = (a, b) => (parseDate(b.cancelledAt)?.getTime() || 0) - (parseDate(a.cancelledAt)?.getTime() || 0)

// One cancelled order: staff any, a buyer only their own; null otherwise
export async function fetchCancelledOrder(orderId) {
  if (!orderId) return null
  try {
    const snap = await getDoc(doc(db, 'cancelledOrders', orderId))
    return snap.exists() ? { id: snap.id, ...snap.data() } : null
  } catch (error) {
    if (error?.code === 'permission-denied') return null
    throw error
  }
}

export async function fetchMyCancelledOrders(uid) {
  const snapshot = await getDocs(query(collection(db, 'cancelledOrders'), where('userId', '==', uid)))
  return cancelledOf(snapshot).sort(byCancelledAtDesc)
}
