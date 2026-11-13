import {
  addDoc,
  arrayRemove,
  collection,
  deleteDoc,
  doc,
  getDocs,
  getDocsFromServer,
  query,
  serverTimestamp,
  updateDoc,
  where
} from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from 'src/boot/firebase'
import { RETRYABLE, createRequestId, fetchCancelledOrder, fetchOrder } from 'src/services/orderService'
import { parseDate } from 'src/utils/datetime'
import { SHARED_STACK } from 'src/utils/ticketSerials'
import { fetchTicketTypes } from 'src/services/ticketTypeService'

// 黃牛紀錄 (/super_admin/scalpers): super admins and developers note down
// orders and paper ticket numbers they suspect were bought to be resold.
// Only notes: nothing here changes or cancels an order (取消與退款 does).
//   scalperReports/{id}  { orderId, serials, customerName, customerEmail,
//                          source, note, status, created… / updated…,
//                          photos: [{ fileId, name, contentType, size, url,
//                          requestId }] }
// The buyer's name and email are copied in when an order is linked, so the
// note still says who it was after the order is cancelled or purged.
// Screenshots are put in the council's Google Drive and added to a record by
// addScalperReportPhotos (functions/lib/scalperReports.js); the page may
// only take them off, and those taken off go to the Drive's trash.

// Keep in sync with firestore.rules (scalperReports)
export const SCALPER_STATUSES = {
  suspected: '疑似黃牛',
  confirmed: '確認黃牛',
  cleared: '已排除'
}
export const SCALPER_LIMITS = {
  orderId: 40,
  serials: 20,
  customerName: 50,
  customerEmail: 120,
  source: 300,
  note: 1000,
  actorName: 80
}

// The screenshots are shrunk in the browser first (src/utils/invoiceFiles.js);
// their limits are in src/data/scalperTips.js
export { MAX_REPORT_PHOTOS, MAX_REPORT_PHOTO_BYTES } from 'src/data/scalperTips'

const addPhotosCallable = httpsCallable(functions, 'addScalperReportPhotos', { timeout: 120_000 })

const reportsRef = () => collection(db, 'scalperReports')

const byCreatedAtDesc = (a, b) => (parseDate(b.createdAt)?.getTime() || 0) - (parseDate(a.createdAt)?.getTime() || 0)

// every note, newest first
export async function fetchScalperReports() {
  const snapshot = await getDocsFromServer(reportsRef())
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort(byCreatedAtDesc)
}

const clip = (value, max) => String(value ?? '').trim().slice(0, max)

// the stored fields of what the form holds
function fieldsOf(report) {
  return {
    orderId: clip(report.orderId, SCALPER_LIMITS.orderId),
    serials: [...new Set(report.serials || [])].slice(0, SCALPER_LIMITS.serials),
    customerName: clip(report.customerName, SCALPER_LIMITS.customerName),
    customerEmail: clip(report.customerEmail, SCALPER_LIMITS.customerEmail).toLowerCase(),
    source: clip(report.source, SCALPER_LIMITS.source),
    note: clip(report.note, SCALPER_LIMITS.note),
    status: Object.hasOwn(SCALPER_STATUSES, report.status) ? report.status : 'suspected'
  }
}

export async function createScalperReport(report, actor) {
  const ref = await addDoc(reportsRef(), {
    ...fieldsOf(report),
    createdAt: serverTimestamp(),
    createdByUid: actor.uid,
    createdByName: clip(actor.name, SCALPER_LIMITS.actorName),
    updatedAt: serverTimestamp(),
    updatedByUid: actor.uid,
    updatedByName: clip(actor.name, SCALPER_LIMITS.actorName)
  })
  return ref.id
}

// removedPhotos: screenshots of the record to take off, as it holds them
export function updateScalperReport(id, report, actor, removedPhotos = []) {
  return updateDoc(doc(db, 'scalperReports', id), {
    ...fieldsOf(report),
    ...(removedPhotos.length ? { photos: arrayRemove(...removedPhotos) } : {}),
    updatedAt: serverTimestamp(),
    updatedByUid: actor.uid,
    updatedByName: clip(actor.name, SCALPER_LIMITS.actorName)
  })
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// { requestId, reportId, photos: [{ name, contentType, data }] } (data in
// base64); returns all of the record's screenshots. Retries a lost or busy
// call with the same requestId, so they are added once.
export async function addScalperReportPhotos(input) {
  for (let attempt = 1; ; attempt++) {
    try {
      const { data } = await addPhotosCallable(input)
      return data.photos
    } catch (error) {
      if (!RETRYABLE.includes(error?.code) || attempt >= 3) throw error
      await wait(500 * attempt + Math.random() * 1000)
    }
  }
}

export function deleteScalperReport(id) {
  return deleteDoc(doc(db, 'scalperReports', id))
}

// 黃牛票通知 (functions/lib/scalperNotices.js), super admins: one mail to the
// buyer of a 確認黃牛 record, queued and kept on the record (notice*).
// Retry with the same requestId; the mail is queued once. Resolves
// { status, jobId, to, noticeStatus }
const noticeCallable = httpsCallable(functions, 'sendScalperNotice')

export async function sendScalperNotice(reportId, { subject = '', message }, requestId = createRequestId()) {
  const { data } = await noticeCallable({ reportId, subject, message, requestId })
  return data
}

// The records' orders by id, for 抓到的黃牛票 (caughtTickets in
// src/utils/scalperNotices.js): from orders, or from cancelledOrders with
// cancelled: true; purged ones are left out
export async function fetchLinkedOrders(orderIds) {
  const found = await Promise.all(orderIds.map(async (id) => {
    const order = await fetchOrder(id)
    if (order) return order
    const cancelled = await fetchCancelledOrder(id)
    return cancelled && { ...cancelled, cancelled: true }
  }))
  return new Map(found.filter(Boolean).map((order) => [order.id, order]))
}

// The orders these paper ticket numbers are recorded on (orders.serialKeys,
// '{stack}#{serial}'). The stack is not known from the number alone, so
// each number is asked for on every ticket type's stack and the shared
// 二售票 one. Deleted or purged orders are not found.
export async function findOrdersBySerials(serials) {
  if (!serials.length) return []
  const types = await fetchTicketTypes()
  const stacks = [...new Set([SHARED_STACK, ...types.map((type) => String(type.id))])]
  const keys = serials.flatMap((serial) => stacks.map((stack) => `${stack}#${serial}`))

  const found = new Map()
  // array-contains-any takes at most 30 values
  for (let start = 0; start < keys.length; start += 30) {
    const part = keys.slice(start, start + 30)
    const snapshot = await getDocs(query(collection(db, 'orders'), where('serialKeys', 'array-contains-any', part)))
    for (const item of snapshot.docs) found.set(item.id, { id: item.id, ...item.data() })
  }
  return [...found.values()]
}
