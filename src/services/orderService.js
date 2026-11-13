import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  orderBy,
  documentId,
  onSnapshot,
  limit,
  startAfter,
  getAggregateFromServer,
  count,
  sum,
  query,
  where
} from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { auth, db, functions } from 'src/boot/firebase'
import { GATE_WORKER_URL } from 'src/config/app'
import { createCheckoutRecovery, submitRecoveredCheckout } from 'src/utils/checkoutRecovery'
import { parseDate } from 'src/utils/datetime'
import { EMAIL_STATUS_GROUPS } from 'src/utils/orderSearch'

const createOrderCallable = httpsCallable(functions, 'createOrder')
const resendOrderEmailCallable = httpsCallable(functions, 'resendOrderEmail')
const buyerMessageCallable = httpsCallable(functions, 'sendBuyerMessage')
const invalidCallable = httpsCallable(functions, 'setInvalidOrder')
const deliveryCallable = httpsCallable(functions, 'updateOrderDelivery')
const paymentCallable = httpsCallable(functions, 'updateOrderPayment')
const cancelCallable = httpsCallable(functions, 'cancelOrders')
const refundCallable = httpsCallable(functions, 'updateRefundStatus')
const cancelNoticeCallable = httpsCallable(functions, 'resendCancellationNotice')
const testOrdersCallable = httpsCallable(functions, 'deleteTestOrders', { timeout: 300_000 })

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

const checkoutError = (code, message) => Object.assign(new Error(message), { code })

// The tickets of an order payload as createOrder counts them ({ id: n })
export function orderQuantities(payload) {
  const quantities = {}
  for (const item of Array.isArray(payload?.items) ? payload.items : []) {
    const id = String(item?.ticketTypeId || item?.id || '')
    quantities[id] = (quantities[id] || 0) + Number(item?.quantity)
  }
  return quantities
}

// Asks the stock gate Worker (GATE_WORKER_URL) to take this checkout's
// tickets. Returns its pass for createOrder, or null when it says 售完.
// Errors use the codes of createOrder's own, so the retries and the
// checkout recovery treat them alike: a Worker that cannot be reached is
// "try again" (same requestId; its hold lets the retry through again).
async function fetchGatePass(payload, requestId) {
  const idToken = await auth.currentUser.getIdToken()
  let response
  try {
    response = await fetch(`${GATE_WORKER_URL.replace(/\/$/, '')}/pass`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, quantities: orderQuantities(payload) })
    })
  } catch {
    throw checkoutError('functions/unavailable', '目前購票人數眾多，請稍後再試一次')
  }
  const body = await response.json().catch(() => ({}))
  if (response.ok && body.pass) return body.pass
  if (response.status === 409) return null
  if (response.status === 401) throw checkoutError('functions/unauthenticated', '登入已過期，請重新登入後再購票')
  if (response.status === 403) throw checkoutError('functions/failed-precondition', body.message || '此帳號無法購票')
  if (response.status === 400) throw checkoutError('functions/invalid-argument', body.message || '訂單資料無效')
  throw checkoutError('functions/unavailable', '目前購票人數眾多，請稍後再試一次')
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
      let gatePass
      if (GATE_WORKER_URL) {
        gatePass = await fetchGatePass(payload, requestId)
        // 售完 at the Worker ends a fresh checkout here, without calling
        // createOrder. One that may already have committed (an earlier
        // attempt's answer was lost) still asks createOrder, which finds it
        // by its requestId before it looks for a pass.
        if (!gatePass && !getPendingCheckout(uid)?.uncertain) {
          throw checkoutError('functions/resource-exhausted', '所選票種剩餘票量不足')
        }
      }
      const { data } = await createOrderCallable({
        orderPayload: payload, requestId, turnstileToken, ...(gatePass ? { gatePass } : {})
      })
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

/* ---------- staff (Firestore rules require manager or above) ---------- */

export const ORDER_PAGE_SIZE = 50

function orderFilters({ school = 'all', emailStatus = 'all', delivered, paid } = {}) {
  const constraints = []
  if (school !== 'all') constraints.push(where('school', '==', school))
  const statuses = EMAIL_STATUS_GROUPS[emailStatus]
  if (statuses?.length > 1) constraints.push(where('emailStatus', 'in', statuses))
  else if (statuses) constraints.push(where('emailStatus', '==', statuses[0]))
  if (typeof delivered === 'boolean') constraints.push(where('delivered', '==', delivered))
  if (typeof paid === 'boolean') constraints.push(where('paid', '==', paid))
  return constraints
}

function pagedOrderQuery(filters, cursor, size) {
  return query(collection(db, 'orders'), ...orderFilters(filters),
    orderBy('createdAt', 'desc'), orderBy(documentId(), 'desc'),
    ...(cursor ? [startAfter(cursor)] : []), limit(size))
}

// Exactly one bounded, live page. Cursors are immutable snapshots so updates
// do not silently turn a next-page query into an unbounded collection read.
export function subscribeOrderPage({ filters, cursor, onData, onError }) {
  return onSnapshot(pagedOrderQuery(filters, cursor, ORDER_PAGE_SIZE + 1),
    { includeMetadataChanges: true }, (snapshot) => {
      const docs = snapshot.docs.slice(0, ORDER_PAGE_SIZE)
      onData({
        orders: docs.map((item) => ({ id: item.id, ...item.data() })),
        cursor: docs.at(-1) || null,
        hasNext: snapshot.docs.length > ORDER_PAGE_SIZE,
        fromCache: snapshot.metadata.fromCache
      })
    }, onError)
}

// Every order the filters select, in bounded requests: for the export, and
// for searching and the finer filters, which run in the browser
// (useAdminOrders). `onProgress(count)` after each batch; `signal` stops it.
export async function fetchAllOrders(filters = {}, { onProgress, signal } = {}) {
  const orders = []
  let cursor = null
  for (;;) {
    if (signal?.aborted) throw Object.assign(new Error('Order load cancelled'), { name: 'AbortError' })
    const snapshot = await getDocsFromServer(pagedOrderQuery(filters, cursor, 250))
    orders.push(...snapshot.docs.map((item) => ({ id: item.id, ...item.data() })))
    onProgress?.(orders.length)
    if (snapshot.docs.length < 250) return orders
    cursor = snapshot.docs.at(-1)
  }
}

// An order's audit records (orders/{id}/history, functions/lib/orderActions.js),
// oldest first, straight from the server. Managers and above (firestore.rules).
// `reads`: what Firestore bills, one for an empty result.
export async function fetchOrderHistory(orderId) {
  const snapshot = await getDocsFromServer(collection(db, 'orders', orderId, 'history'))
  const events = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
  const time = (event) => parseDate(event.occurredAt)?.getTime() ?? 0
  events.sort((a, b) => time(a) - time(b))
  return { events, reads: Math.max(1, snapshot.docs.length) }
}

// The backup taken before 清除所有訂單: every order straight from the server,
// in document id order, so orders without createdAt (left out of the pages
// above) are in it too.
export async function fetchEveryOrder({ onProgress } = {}) {
  const orders = []
  let cursor = null
  for (;;) {
    const snapshot = await getDocsFromServer(query(collection(db, 'orders'),
      orderBy(documentId()), ...(cursor ? [startAfter(cursor)] : []), limit(500)))
    orders.push(...snapshot.docs.map((item) => ({ id: item.id, ...item.data() })))
    onProgress?.(orders.length)
    if (snapshot.docs.length < 500) return orders
    cursor = snapshot.docs.at(-1)
  }
}

export async function countAllOrders() {
  const snapshot = await getAggregateFromServer(collection(db, 'orders'), { orderCount: count() })
  return snapshot.data().orderCount
}

// Every order, live, for /super_admin/analytics: one read per order when the
// page opens, then one per change. The admin list stays on bounded pages.
export function subscribeAllOrders({ onData, onError }) {
  return onSnapshot(collection(db, 'orders'), { includeMetadataChanges: true }, (snapshot) => {
    onData({
      orders: snapshot.docs.map((item) => ({ id: item.id, ...item.data() })),
      fromCache: snapshot.metadata.fromCache
    })
  }, onError)
}

export async function fetchOrderSummary(filters = {}) {
  const aggregate = async (extra = {}) => {
    const snapshot = await getAggregateFromServer(
      query(collection(db, 'orders'), ...orderFilters({ ...filters, ...extra })),
      { orderCount: count(), amount: sum('finalTotal') }
    )
    return snapshot.data()
  }
  // A filter that already fixes paid / delivered answers its own part: the
  // extra condition would replace it, not narrow it (paid: false + paid: true).
  const none = { orderCount: 0, amount: 0 }
  const part = (field) => typeof filters[field] === 'boolean' ? null : aggregate({ [field]: true })
  const [booked, paid, delivered] = await Promise.all([aggregate(), part('paid'), part('delivered')])
  const fixed = (field, result) => result || (filters[field] ? booked : none)
  return {
    orderCount: booked.orderCount, bookedAmount: booked.amount,
    paidAmount: fixed('paid', paid).amount, deliveredOrderCount: fixed('delivered', delivered).orderCount
  }
}

// How many orders each status tab holds under the other filters:
// { [tabId]: count } for tabs [{ id, paid, delivered }] (null = either)
export async function fetchStatusCounts(filters = {}, tabs = []) {
  const counts = await Promise.all(tabs.map(async (tab) => {
    const extra = {
      ...(typeof tab.paid === 'boolean' ? { paid: tab.paid } : {}),
      ...(typeof tab.delivered === 'boolean' ? { delivered: tab.delivered } : {})
    }
    const snapshot = await getAggregateFromServer(
      query(collection(db, 'orders'), ...orderFilters({ ...filters, ...extra })), { orderCount: count() }
    )
    return [tab.id, snapshot.data().orderCount]
  }))
  return Object.fromEntries(counts)
}

function normalizeMetadata(data) {
  const result = { ...data }
  for (const key of ['deliveryUpdatedAt', 'paymentUpdatedAt']) {
    if (typeof result[key] === 'string') result[key] = new Date(result[key])
  }
  return result
}

async function statusCall(callable, payload) {
  try {
    const { data } = await callable(payload)
    return normalizeMetadata(data)
  } catch (error) {
    if (error?.details && typeof error.details === 'object') {
      error.details = normalizeMetadata(error.details)
    }
    throw error
  }
}

// `studentId` with `studentCardChecked`: found by scanning the buyer's 建中
// student card, whose photo staff compared with the person (no QR code)
export function updateOrderDelivery(
  orderId,
  delivered,
  {
    ticketCode = '', expectedDelivered, overrideReason = '', studentId = '', studentCardChecked = false,
    skipQr = false, idCheck = null, markPaid = false, ticketSerials = null
  } = {}
) {
  // studentId: the buyer's student card, its photo checked; skipQr: an admin
  // lets it stand in for a forgotten QR code; idCheck: { method, note },
  // another check of who collects (src/data/pickup.js); markPaid: an unpaid
  // order is paid at the desk in the same step (any staff with both the QR
  // code and the card, else admins);
  // ticketSerials: [{ stack, serials }], the paper tickets handed over
  // (src/utils/ticketSerials.js). The result has `ticketSerials` as recorded
  // and `serialDuplicates`, the ones that are on another order too
  return statusCall(deliveryCallable, {
    orderId,
    delivered,
    ticketCode,
    expectedDelivered,
    overrideReason,
    ...(studentId ? { studentId, studentCardChecked } : {}),
    ...(skipQr ? { skipQr: true } : {}),
    ...(idCheck ? { idCheck } : {}),
    ...(markPaid ? { markPaid: true } : {}),
    ...(ticketSerials?.length ? { ticketSerials } : {})
  })
}

const serialsCallable = httpsCallable(functions, 'updateOrderSerials')

// 改票號: the paper tickets' numbers of an order already collected, as
// [{ stack, serials }] ([] records none); `expected`: the ones shown, as
// recordedSerials(order). Returns { ticketSerials, serialDuplicates }; when
// someone changed them meanwhile, the error's details.ticketSerials has
// what is recorded now
export async function updateOrderSerials(orderId, ticketSerials, expected = []) {
  const { data } = await serialsCallable({
    orderId,
    ticketSerials,
    expectedSerials: expected.map(({ stack, serials }) => ({ stack, serials }))
  })
  return data
}

const detailsCallable = httpsCallable(functions, 'updateOrderDetails')

// 編輯購票資訊 (super admins, functions/lib/orderEdit.js): `details` the new
// values of ORDER_DETAIL_FIELDS (src/utils/orderDetails.js), `expected` the
// ones shown. Resolves { changed, details, changedFields, samePersonOrderIds,
// detailsUpdatedAt, detailsUpdatedByName }; when someone changed them
// meanwhile, the error (functions/failed-precondition) has what the order
// holds now in its details
export async function updateOrderDetails(orderId, details, expected, note = '') {
  const { data } = await detailsCallable({ orderId, details, expected, note })
  return data
}

const studentOrdersCallable = httpsCallable(functions, 'findStudentOrders')

// The orders of the 建中 and 友校 accounts with this 學號 (managers):
// { studentId, emails, orders }
export async function findStudentOrders(studentId) {
  const { data } = await studentOrdersCallable({ studentId })
  return data
}

// 都掃不到 (managers): a classifySearch() result that is not an order
// number, as { orders }. Names and emails must match exactly
export async function lookupOrders(query) {
  const { data } = await studentOrdersCallable({ [query.kind]: query[query.kind] })
  return data
}

export function updateOrderPayment(orderId, paid, expectedPaid) {
  return statusCall(paymentCallable, { orderId, paid, expectedPaid })
}

export async function resendOrderEmail(orderId, requestId = createRequestId()) {
  const { data } = await resendOrderEmailCallable({ orderId, requestId })
  return data
}

// 寄信給購票人 (functions/lib/buyerMessages.js): one message to one order's
// buyer. Retry with the same requestId; the mail is queued once.
// `kind`: 'message', or 'invalid' for 無效訂單通知
export async function sendBuyerMessage(orderId, { kind = 'message', subject = '', message }, requestId = createRequestId()) {
  const { data } = await buyerMessageCallable({ orderId, kind, subject, message, requestId })
  return data
}

// 無效訂單 (functions/lib/invalidOrders.js), super admins: `invalid` true
// records a 無效訂單通知 sent some other way, false clears the mark.
// Resolves { invalid: { at, via, byName, note, jobId } | null, changed }
export async function setInvalidOrder(orderId, invalid, note = '') {
  const { data } = await invalidCallable({ orderId, invalid, note })
  return data
}

export function deleteOrder(orderId) {
  return deleteDoc(doc(db, 'orders', orderId))
}

/* ---------- 刪除所有測試票訂單 (functions/lib/testOrders.js) ---------- */

// { ticketTypes: [{ id, name }], orderCount, ticketCount, paidCount,
// deliveredCount, cancelledCount, mixedCount }: the orders made only of
// 測試票, paid, collected and cancelled ones included, deleting nothing
export async function previewTestOrders() {
  const { data } = await testOrdersCallable({ dryRun: true })
  return data
}

// Deletes them; adds deletedCount, cancelledDeletedCount and deletedOrderIds
export async function deleteTestOrders() {
  const { data } = await testOrdersCallable({ confirm: true })
  return data
}

/* ---------- 取消訂單與退款 (functions/lib/orderCancel.js) ---------- */

// { results: [{ orderId, status: 'cancelled' | 'already' | 'skipped',
// refundAmount?, message? }], cancelledCount }. refund: 'full' | 'none', or a
// whole NT$ amount for a single order; notify emails each buyer the
// 訂單取消通知.
export async function cancelOrders(orderIds, { reason, note = '', refund = null, notify = true }) {
  const { data } = await cancelCallable({ orderIds, reason, note, refund, notify })
  return data
}

export async function updateRefundStatus(orderId, refunded, expectedRefunded) {
  try {
    const { data } = await refundCallable({ orderId, refunded, expectedRefunded })
    return { ...data, refundedAt: data.refundedAt ? new Date(data.refundedAt) : null }
  } catch (error) {
    if (error?.details?.refundedAt) error.details = { ...error.details, refundedAt: new Date(error.details.refundedAt) }
    throw error
  }
}

// 寄送／補寄取消通知 to a cancelled order's buyer (functions/lib/orderCancel.js).
// Retry with the same requestId; the mail is queued once.
export async function resendCancellationNotice(orderId, requestId = createRequestId()) {
  const { data } = await cancelNoticeCallable({ orderId, requestId })
  return data
}

const cancelledOf = (snapshot) => snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
const byCancelledAtDesc = (a, b) => (parseDate(b.cancelledAt)?.getTime() || 0) - (parseDate(a.cancelledAt)?.getTime() || 0)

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

// A party's cancelled orders (admins), newest first
export async function fetchCancelledOrders(year) {
  const snapshot = await getDocsFromServer(query(collection(db, 'cancelledOrders'), where('cancelYear', '==', year)))
  return cancelledOf(snapshot).sort(byCancelledAtDesc)
}
