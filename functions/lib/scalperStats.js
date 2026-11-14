import * as functions from 'firebase-functions/v1'
import { FieldValue } from 'firebase-admin/firestore'

import { db } from './common.js'
import { REGION, SCALPER_NOTICE_STATUSES } from './constants.js'
import { orderStacks, serialsOf } from './ticketSerials.js'

// 抓到的黃牛票 for everyone (/scalpers): the count the 黃牛紀錄 page shows
// super admins (caughtTickets in src/utils/scalperNotices.js), with nothing
// of what it is counted from. The records and their orders are for super
// admins only (firestore.rules), so the public reads instead
//
//   settings/scalperStats  { tickets, confirmed, invalid, updatedAt }
//                          public like every settings document, written
//                          only here; updatedAt is when a number last changed
//
// rewritten when a record's status, order, numbers or notice change (a
// 黃牛票通知 accepted voids the order in the same write), and every 15
// minutes for what changes on the orders alone: cancelled, made invalid or
// edited.

export const scalperStatsRef = db.doc('settings/scalperStats')

// cleanOrderId in src/utils/scalperTips.js
export const cleanOrderId = (value) => String(value ?? '').normalize('NFKC').toUpperCase().replace(/\s+/g, '')

// isInvalidOrder in src/utils/invalidOrders.js
const isInvalidOrder = (order) => !!order?.invalid && typeof order.invalid === 'object'

const isCaught = (report) => SCALPER_NOTICE_STATUSES.includes(report?.status)

// caughtOrderIds in src/utils/scalperNotices.js
export const caughtOrderIds = (reports) => [
  ...new Set(reports.filter(isCaught).map((report) => cleanOrderId(report.orderId)).filter(Boolean))
]

// caughtTickets in src/utils/scalperNotices.js, counted alike
// (functions/test/unit/consistency.test.js): the tickets of the 疑似黃牛 and
// 確認黃牛 records, each once. A record whose order was found (ordersById,
// cancelled ones with cancelled: true) counts that order's tickets; one
// without counts its paper ticket numbers, those of a counted order aside.
export function caughtTickets(reports, ordersById = new Map()) {
  const caught = reports.filter(isCaught)
  const orderOf = (report) => ordersById.get(cleanOrderId(report.orderId))

  // order id → { count, confirmed, invalid }
  const orders = new Map()
  const onOrders = new Set()
  for (const report of caught) {
    const order = orderOf(report)
    if (!order) continue
    const entry = orders.get(order.id) || {
      count: orderStacks(order).reduce((total, stack) => total + stack.count, 0),
      confirmed: false,
      invalid: isInvalidOrder(order) || !!order.cancelled
    }
    entry.confirmed ||= report.status === 'confirmed'
    orders.set(order.id, entry)
    for (const group of serialsOf(order)) group.serials.forEach((serial) => onOrders.add(serial))
    for (const serial of report.serials || []) onOrders.add(serial)
  }

  // paper ticket number → on a 確認黃牛 record
  const loose = new Map()
  let unknown = 0
  for (const report of caught) {
    if (orderOf(report)) continue
    const serials = (report.serials || []).filter((serial) => !onOrders.has(serial))
    if (!report.serials?.length) unknown += 1
    for (const serial of serials) loose.set(serial, loose.get(serial) || report.status === 'confirmed')
  }

  const result = { tickets: loose.size, confirmed: 0, invalid: 0, orders: orders.size, unknown }
  for (const entry of orders.values()) {
    result.tickets += entry.count
    if (entry.confirmed) result.confirmed += entry.count
    if (entry.invalid) result.invalid += entry.count
  }
  for (const confirmed of loose.values()) if (confirmed) result.confirmed += 1
  return result
}

// What the public sees of it: no order or record counts
export const publicStatsOf = ({ tickets, confirmed, invalid }) => ({ tickets, confirmed, invalid })

// An id typed on a record that can name a document; any other names none
const isDocId = (id) => id.length <= 1500 && !id.includes('/') && id !== '.' && id !== '..' && !/^__.*__$/.test(id)

// The records' orders by id, as fetchLinkedOrders in
// src/services/scalperService.js finds them: from orders, or from
// cancelledOrders with cancelled: true; purged ones are left out
async function readOrders(tx, ids) {
  const found = new Map()
  if (!ids.length) return found
  const snaps = await tx.getAll(...ids.map((id) => db.collection('orders').doc(id)))
  snaps.forEach((snap) => snap.exists && found.set(snap.id, { id: snap.id, ...snap.data() }))

  const missing = ids.filter((id) => !found.has(id))
  if (!missing.length) return found
  const cancelled = await tx.getAll(...missing.map((id) => db.collection('cancelledOrders').doc(id)))
  cancelled.forEach((snap) => snap.exists && found.set(snap.id, { id: snap.id, ...snap.data(), cancelled: true }))
  return found
}

// Rewrites settings/scalperStats when a number changed. In a transaction, so
// a slower run cannot put back what a newer one replaced.
export async function publishScalperStats() {
  return db.runTransaction(async (tx) => {
    const reportsSnap = await tx.get(db.collection('scalperReports'))
    const reports = reportsSnap.docs.map((snap) => ({ id: snap.id, ...snap.data() }))
    const orders = await readOrders(tx, caughtOrderIds(reports).filter(isDocId))
    const stats = publicStatsOf(caughtTickets(reports, orders))

    const current = (await tx.get(scalperStatsRef)).data()
    if (current && Object.keys(stats).every((key) => current[key] === stats[key])) return false
    tx.set(scalperStatsRef, { ...stats, updatedAt: FieldValue.serverTimestamp() })
    return true
  })
}

// what of a record the count reads, and noticeStatus: an accepted 黃牛票通知
// makes the order invalid in the same write (mailQueueCore.js)
const COUNTED_FIELDS = ['status', 'orderId', 'serials', 'noticeStatus']
const countedOf = (snap) => (snap.exists ? JSON.stringify(COUNTED_FIELDS.map((key) => snap.data()[key] ?? null)) : null)

// When a record is added, deleted, or changed where it counts (not its
// note or screenshots). Retried on failure; every run gives the same result.
export const updateScalperStats = functions
  .region(REGION)
  .runWith({ failurePolicy: true })
  .firestore.document('scalperReports/{reportId}')
  .onWrite(async (change) => {
    if (countedOf(change.before) === countedOf(change.after)) return
    await publishScalperStats()
  })

// Every 15 minutes: the orders' own changes, and a missed trigger
export const refreshScalperStats = functions
  .region(REGION)
  .runWith({ maxInstances: 1 })
  .pubsub.schedule('every 15 minutes')
  .timeZone('Asia/Taipei')
  .onRun(() => publishScalperStats())
