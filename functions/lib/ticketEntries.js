// 入場驗票 (/admin/entry): at the party's door, staff (managers and above)
// read the number on a paper ticket (src/utils/ticketSerialOcr.js) and see
// whose it is and whether it may come in, then mark it entered. A ticket
// may not come in when it was entered already (a copy, or one passed back
// out), when a 黃牛紀錄 marked 疑似黃牛 or 確認黃牛 covers it, or when its
// order was cancelled, made invalid (無效訂單) or never paid.
//
// A paper ticket is its stack and number (ticketSerials.js): the desk
// recorded it on the order it handed it out with, as typed, so 0620 and 620
// are one ticket. A number recorded on no order can still come in once staff
// confirm the ticket is genuine (not every number was recorded).
//
//   ticketEntries/{stack#number}  { stack, name, serial, number, orderId,
//        customerName, unregistered, active, enteredAt / ByUid / ByName,
//        undoneAt / ByUid / ByName, updatedAt }
//        one per paper ticket; `stack` is '_' for a number on no order.
//        active: entered now (an entry undone stays, inactive)
//   ticketEntries/{id}/events/{eventId}  { action: 'enter' | 'undo', at,
//        byUid, byName, reason? }: who entered or undid it, and when
//   orders/{id}/history  { action: 'entry', value: true | false, … } as
//        well, for an order's tickets
//
// Written only here (firestore.rules); staff read them for the page's count
// and list.
//
// The page shows a ticket the moment its number is read, from its own copy
// of every ticket recorded on an order (ticketEntryIndex) and the entries it
// listens to, and asks lookupTicketEntry after: what staff see first may be
// minutes old, what they see a moment later is not. markTicketEntry trusts
// neither.
import * as functions from 'firebase-functions/v1'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'

import { assertRole, db, HttpsError } from './common.js'
import { REGION, ROLE_RANK, SCALPER_NOTICE_STATUSES } from './constants.js'
import { staffName } from './orderActions.js'
import { SERIAL_PATTERN, SHARED_STACK, serialsOf } from './ticketSerials.js'

// how many digits the numbers are printed with (0620); SERIAL_DIGITS in
// src/utils/ticketSerialOcr.js
export const PRINTED_DIGITS = 4
// the stack of an entry whose number is on no order
export const NO_STACK = '_'
// numbers one lookup may ask for: what was read, and the same ticket upside down
export const MAX_LOOKUP_SERIALS = 3
export const REASON_MAX = 200

const STACK_MAX = 100

// a ticket number as sent: as the desk keeps them (SERIAL_PATTERN), or ''
export function cleanSerial(value) {
  if (typeof value !== 'string') return ''
  const serial = value.normalize('NFKC').toUpperCase().replace(/\s+/g, '').replace(/^(?:NO\.?|#|№)/, '')
  return SERIAL_PATTERN.test(serial) ? serial : ''
}

// One ticket's number however it was typed: 0620 and 620 are the same
export const numberOf = (serial) => (/^\d+$/.test(serial) ? serial.replace(/^0+(?=\d)/, '') : serial)

// the ways the desk may have typed a number: 0620, 620
export function serialVariants(serial) {
  const number = numberOf(serial)
  const printed = /^\d+$/.test(number) ? number.padStart(PRINTED_DIGITS, '0') : number
  return [...new Set([serial, number, printed])]
}

// the entry document of a ticket
export const entryId = (stack, serial) => `${String(stack).replaceAll('/', '_')}#${numberOf(serial)}`

// cleanOrderId in src/utils/scalperTips.js: a record's order id as typed
export const cleanOrderId = (value) => String(value ?? '').normalize('NFKC').toUpperCase().replace(/\s+/g, '')

// isInvalidOrder in src/utils/invalidOrders.js
const isInvalidOrder = (order) => !!order?.invalid && typeof order.invalid === 'object'

const isCaught = (report) => SCALPER_NOTICE_STATUSES.includes(report?.status)

// The 黃牛紀錄 status covering a ticket, 'confirmed' | 'suspected' | null.
// A record covers every ticket of its order; and its paper ticket numbers,
// when it names no order, or one that is gone (`missing`: such order ids),
// or the ticket is on no order. As caughtTickets in src/utils/scalperNotices.js
// counts them.
export function scalperStatusOf(ticket, reports, missing = new Set()) {
  const orderId = ticket.orderId || ''
  const number = numberOf(ticket.serial)
  let status = null
  for (const report of reports) {
    if (!isCaught(report)) continue
    const reportOrder = cleanOrderId(report.orderId)
    const byOrder = !!orderId && reportOrder === orderId
    const byNumber = (report.serials || []).some((serial) => typeof serial === 'string' && numberOf(cleanSerial(serial) || serial) === number) &&
      (!reportOrder || !orderId || reportOrder === orderId || missing.has(reportOrder))
    if (!byOrder && !byNumber) continue
    if (report.status === 'confirmed') return 'confirmed'
    status = 'suspected'
  }
  return status
}

// Whether a ticket may come in, in the order staff are told:
//   scalper | cancelled | invalid | entered | unpaid | unregistered | ok
export function ticketStatus({ scalper, cancelled, invalid, entry, order }) {
  if (scalper) return 'scalper'
  if (cancelled) return 'cancelled'
  if (invalid) return 'invalid'
  if (entry?.active) return 'entered'
  if (!order) return 'unregistered'
  if (order.paid !== true) return 'unpaid'
  return 'ok'
}

// The tickets with this number on the orders found ([{ id, data, cancelled }]):
// [{ stack, name, serial, orderId, order, cancelled }]. A cancelled order's
// ticket is left out where a live order has the same one (handed out again)
export function ticketsOn(found, serial) {
  const number = numberOf(serial)
  const tickets = []
  for (const { id, data, cancelled } of found) {
    for (const group of serialsOf(data)) {
      const recorded = group.serials.find((value) => numberOf(value) === number)
      if (recorded) tickets.push({ stack: group.stack, name: group.name, serial: recorded, orderId: id, order: data, cancelled })
    }
  }
  return tickets.filter((ticket) => !ticket.cancelled || !tickets.some((other) => !other.cancelled && other.stack === ticket.stack))
}

const iso = (value) => (typeof value?.toDate === 'function' ? value.toDate().toISOString() : null)

// what the page shows of an entry
export function entrySummary(id, entry) {
  if (!entry) return null
  return {
    id,
    active: entry.active === true,
    enteredAt: iso(entry.enteredAt),
    enteredByName: typeof entry.enteredByName === 'string' ? entry.enteredByName : '',
    enteredByUid: typeof entry.enteredByUid === 'string' ? entry.enteredByUid : '',
    undoneAt: iso(entry.undoneAt),
    undoneByName: typeof entry.undoneByName === 'string' ? entry.undoneByName : ''
  }
}

// what the page shows of an order: enough to compare with whoever holds
// the ticket
export function orderSummary(id, order) {
  return {
    id,
    customerName: typeof order.customerName === 'string' ? order.customerName : '',
    school: typeof order.school === 'string' ? order.school : '',
    items: (Array.isArray(order.items) ? order.items : []).map((item) => ({
      name: typeof item?.name === 'string' ? item.name : '',
      quantity: Number(item?.quantity) || 0
    })),
    paid: order.paid === true,
    delivered: order.delivered === true,
    complimentary: order.complimentary === true,
    streetSale: order.streetSale === true
  }
}

// ---------- reading ----------

// every stack a number may be on: each ticket type's, and the shared 二售票
async function stacksToSearch() {
  const snap = await db.doc('settings/ticketTypes').get()
  const types = Array.isArray(snap.data()?.types) ? snap.data().types : []
  return [...new Set([SHARED_STACK, ...types.filter((type) => type?.id).map((type) => String(type.id))])]
}

// The orders and cancelled orders with these numbers recorded on them, in
// any stack, however typed: [{ id, data, cancelled }]. `tx`: read in it
async function ordersWith(serials, stacks, tx = null) {
  const keys = [...new Set(serials.flatMap((serial) => serialVariants(serial).flatMap((variant) => stacks.map((stack) => `${stack}#${variant}`))))]
  const reads = []
  for (const [collection, cancelled] of [['orders', false], ['cancelledOrders', true]]) {
    // array-contains-any takes at most 30 values
    for (let from = 0; from < keys.length; from += 30) {
      const query = db.collection(collection).where('serialKeys', 'array-contains-any', keys.slice(from, from + 30))
      reads.push((tx ? tx.get(query) : query.get()).then((snap) => snap.docs.map((doc) => ({ id: doc.id, data: doc.data(), cancelled }))))
    }
  }
  const found = new Map()
  for (const docs of await Promise.all(reads)) for (const doc of docs) found.set(`${doc.cancelled}/${doc.id}`, doc)
  return [...found.values()]
}

// the 疑似黃牛 and 確認黃牛 records, with what they name
async function caughtReports() {
  const snap = await db.collection('scalperReports').where('status', 'in', SCALPER_NOTICE_STATUSES).get()
  return snap.docs.map((doc) => {
    const data = doc.data()
    return { id: doc.id, orderId: data.orderId, serials: Array.isArray(data.serials) ? data.serials : [], status: data.status }
  })
}

// Of these order ids, those gone (not in orders or cancelledOrders)
async function goneOrders(ids) {
  const valid = [...new Set(ids)].filter((id) => id && id.length <= 100 && !id.includes('/') && !/^__.*__$/.test(id) && id !== '.' && id !== '..')
  if (!valid.length) return new Set()
  const snaps = await db.getAll(...valid.flatMap((id) => [db.doc(`orders/${id}`), db.doc(`cancelledOrders/${id}`)]))
  const present = new Set(snaps.filter((snap) => snap.exists).map((snap) => snap.id))
  return new Set(valid.filter((id) => !present.has(id)))
}

// Of the orders the records name by these numbers, those gone: their numbers
// count on any order
async function missingOrders(reports, tickets) {
  const ids = new Set()
  for (const ticket of tickets) {
    if (!ticket.orderId) continue
    const number = numberOf(ticket.serial)
    for (const report of reports) {
      const reportOrder = cleanOrderId(report.orderId)
      if (reportOrder && reportOrder !== ticket.orderId && report.serials.some((serial) => numberOf(String(serial)) === number)) ids.add(reportOrder)
    }
  }
  return goneOrders([...ids])
}

const entryRef = (id) => db.collection('ticketEntries').doc(id)

// The tickets with this number and where each stands, for the page
async function describe(serial, { stacks, reports }) {
  const found = await ordersWith([serial], stacks)
  const onOrders = ticketsOn(found, serial)
  const tickets = onOrders.length
    ? onOrders
    : [{ stack: NO_STACK, name: '', serial, orderId: null, order: null, cancelled: false }]
  const missing = await missingOrders(reports, tickets)

  // an entry of this number while it was on no order counts for its tickets too
  const loose = entryId(NO_STACK, serial)
  const ids = [...new Set([...tickets.map((ticket) => entryId(ticket.stack, ticket.serial)), loose])]
  const snaps = await db.getAll(...ids.map(entryRef))
  const entries = new Map(snaps.filter((snap) => snap.exists).map((snap) => [snap.id, snap.data()]))

  return tickets.map((ticket) => {
    const id = entryId(ticket.stack, ticket.serial)
    const own = entries.get(id)
    const entry = own?.active ? entrySummary(id, own) : entries.get(loose)?.active ? entrySummary(loose, entries.get(loose)) : entrySummary(id, own)
    const scalper = scalperStatusOf(ticket, reports, missing)
    const invalid = !!ticket.order && isInvalidOrder(ticket.order)
    const order = ticket.order ? orderSummary(ticket.orderId, ticket.order) : null
    return {
      id,
      stack: ticket.stack,
      name: ticket.name,
      serial: ticket.serial,
      status: ticketStatus({ scalper, cancelled: ticket.cancelled, invalid, entry, order }),
      scalper,
      cancelled: ticket.cancelled,
      invalid,
      order,
      entry
    }
  })
}

// { serials: ['0620', '0290'] }: what was read off a ticket, and the other
// numbers it may be. Resolves { results: [{ serial, tickets }] }, one per
// number, in the order asked
async function lookupEntry(data, context) {
  await assertRole(context, 'manager')
  const asked = Array.isArray(data?.serials) ? data.serials : []
  const serials = [...new Set(asked.map(cleanSerial).filter(Boolean))]
  if (!serials.length || asked.length > MAX_LOOKUP_SERIALS) throw new HttpsError('invalid-argument', '請輸入票上的號碼')
  const [stacks, reports] = await Promise.all([stacksToSearch(), caughtReports()])
  const results = await Promise.all(serials.map(async (serial) => ({ serial, tickets: await describe(serial, { stacks, reports }) })))
  return { results }
}

// ---------- the door's own copy ----------

// the order fields the copy is made of
const INDEX_FIELDS = ['ticketSerials', 'customerName', 'school', 'items', 'paid', 'delivered', 'complimentary', 'streetSale', 'invalid']

// What the door page needs to say where a ticket stands without asking
// (createEntryIndex in src/utils/ticketEntries.js):
//   { at, orders: [{ id, cancelled, invalid, order, tickets: [{ stack, name,
//     serials }] }], reports: [{ orderId, serials, status }], missing: [order
//     ids the records name that are gone], rangesText }
// `orders` are those with paper tickets recorded on them, cancelled ones
// too; `rangesText` is the print run as typed for 票號清點 ('' when none is
// saved), so the reader can tell a number that was printed from a misread.
// For managers and above: it has every such buyer's name and school, which
// they could already look up one ticket at a time.
async function entryIndex(data, context) {
  await assertRole(context, 'manager')
  const [live, cancelled, reports, ranges] = await Promise.all([
    db.collection('orders').where('serialKeys', '!=', null).select(...INDEX_FIELDS).get(),
    db.collection('cancelledOrders').where('serialKeys', '!=', null).select(...INDEX_FIELDS).get(),
    caughtReports(),
    db.doc('settings/serialRanges').get()
  ])
  const orders = []
  for (const [snap, isCancelled] of [[live, false], [cancelled, true]]) {
    for (const doc of snap.docs) {
      const order = doc.data()
      const tickets = serialsOf(order)
      if (!tickets.length) continue
      orders.push({ id: doc.id, cancelled: isCancelled, invalid: isInvalidOrder(order), order: orderSummary(doc.id, order), tickets })
    }
  }
  const missing = await goneOrders(reports.map((report) => cleanOrderId(report.orderId)))
  const rangesText = ranges.data()?.text
  return {
    at: new Date().toISOString(),
    orders,
    reports: reports.map(({ orderId, serials, status }) => ({ orderId: cleanOrderId(orderId), serials: serials.filter((serial) => typeof serial === 'string'), status })),
    missing: [...missing],
    rangesText: typeof rangesText === 'string' ? rangesText : ''
  }
}

// ---------- entering ----------

const REFUSED = {
  scalper: '黃牛票，不得入場',
  cancelled: '這張票的訂單已取消，不得入場',
  invalid: '這張票的訂單已失效，不得入場',
  unpaid: '這張票的訂單尚未付款，不得入場'
}

async function actorOf(tx, context) {
  if (!context.auth?.uid) throw new HttpsError('unauthenticated', '請先登入')
  const snap = await tx.get(db.doc(`users/${context.auth.uid}`))
  const profile = snap.data() || {}
  const rank = Object.hasOwn(ROLE_RANK, profile.role) ? ROLE_RANK[profile.role] : 0
  if (rank < ROLE_RANK.manager) throw new HttpsError('permission-denied', '權限不足')
  return { uid: context.auth.uid, name: staffName(profile, context), rank }
}

// { serial, stack, orderId } of a ticket the lookup found, or { serial,
// unregistered: true } for a number on no order that staff let in anyway.
// Checked again here, in one transaction with the entry, so two doors cannot
// both let the same ticket in. Resolves { entry }
async function markEntry(data, context) {
  const serial = cleanSerial(data?.serial)
  if (!serial) throw new HttpsError('invalid-argument', '請輸入票上的號碼')
  const orderId = typeof data?.orderId === 'string' ? data.orderId.trim() : ''
  const stack = typeof data?.stack === 'string' ? data.stack : ''
  if (orderId && (!stack || stack.length > STACK_MAX || orderId.length > 100 || orderId.includes('/'))) {
    throw new HttpsError('invalid-argument', '票券資料無效，請重新掃描')
  }
  if (!orderId && data?.unregistered !== true) throw new HttpsError('invalid-argument', '請先確認這個票號')

  // read before the transaction: the records change seldom, and a
  // transaction would hold them from super admins while doors are busy
  const [stacks, reports] = await Promise.all([stacksToSearch(), caughtReports()])

  return db.runTransaction(async (tx) => {
    const actor = await actorOf(tx, context)

    let ticket
    if (orderId) {
      const [orderSnap, cancelledSnap] = await tx.getAll(db.doc(`orders/${orderId}`), db.doc(`cancelledOrders/${orderId}`))
      const snap = orderSnap.exists ? orderSnap : cancelledSnap
      ticket = snap.exists
        ? ticketsOn([{ id: orderId, data: snap.data(), cancelled: !orderSnap.exists }], serial).find((found) => found.stack === stack)
        : null
      if (!ticket) throw new HttpsError('failed-precondition', '票券資料已變更，請重新掃描')
    } else {
      const found = await ordersWith([serial], stacks, tx)
      if (ticketsOn(found, serial).length) throw new HttpsError('failed-precondition', '這個票號已登記在訂單上，請重新掃描')
      ticket = { stack: NO_STACK, name: '', serial, orderId: null, order: null, cancelled: false }
    }

    const id = entryId(ticket.stack, ticket.serial)
    const loose = entryId(NO_STACK, ticket.serial)
    const entrySnaps = await tx.getAll(...[...new Set([id, loose])].map(entryRef))
    const missing = await missingOrders(reports, [ticket])

    const scalper = scalperStatusOf(ticket, reports, missing)
    const invalid = !!ticket.order && isInvalidOrder(ticket.order)
    const active = entrySnaps.find((snap) => snap.exists && snap.data().active === true)
    const status = ticketStatus({ scalper, cancelled: ticket.cancelled, invalid, entry: active ? { active: true } : null, order: ticket.order })
    if (status === 'entered') {
      throw new HttpsError('already-exists', '這張票已經入場', { entry: entrySummary(active.id, active.data()) })
    }
    if (REFUSED[status]) throw new HttpsError('failed-precondition', REFUSED[status], { status, scalper })

    const now = Timestamp.now()
    const entry = {
      stack: ticket.stack,
      name: ticket.name,
      serial: ticket.serial,
      number: numberOf(ticket.serial),
      orderId: ticket.orderId,
      customerName: typeof ticket.order?.customerName === 'string' ? ticket.order.customerName : '',
      unregistered: !ticket.orderId,
      active: true,
      enteredAt: now,
      enteredByUid: actor.uid,
      enteredByName: actor.name,
      updatedAt: now,
      undoneAt: FieldValue.delete(),
      undoneByUid: FieldValue.delete(),
      undoneByName: FieldValue.delete()
    }
    tx.set(entryRef(id), entry, { merge: true })
    tx.create(entryRef(id).collection('events').doc(), { action: 'enter', at: now, byUid: actor.uid, byName: actor.name })
    if (ticket.orderId) {
      tx.create(db.collection(`orders/${ticket.orderId}/history`).doc(), {
        action: 'entry', previousValue: false, value: true, ticketSerial: ticket.serial, stack: ticket.stack,
        actorUid: actor.uid, actorName: actor.name, occurredAt: now
      })
    }
    return { entry: entrySummary(id, { ...entry, undoneAt: null, undoneByName: '' }) }
  })
}

// { id, reason? }: an entry made by mistake (the wrong ticket read, a person
// turned back after all) undone, by whoever made it or an admin and above.
// The ticket may then come in again. Resolves { entry }
async function undoEntry(data, context) {
  const id = typeof data?.id === 'string' ? data.id : ''
  if (!id || id.length > STACK_MAX + 20 || id.includes('/') || !id.includes('#')) throw new HttpsError('invalid-argument', '找不到這筆入場紀錄')
  const reason = typeof data?.reason === 'string' ? data.reason.trim().slice(0, REASON_MAX) : ''

  return db.runTransaction(async (tx) => {
    const actor = await actorOf(tx, context)
    const snap = await tx.get(entryRef(id))
    if (!snap.exists) throw new HttpsError('not-found', '找不到這筆入場紀錄')
    const entry = snap.data()
    if (entry.active !== true) throw new HttpsError('failed-precondition', '這筆入場已經撤銷了', { entry: entrySummary(id, entry) })
    if (actor.rank < ROLE_RANK.admin && entry.enteredByUid !== actor.uid) {
      throw new HttpsError('permission-denied', '只有當時驗票的人或建班幹部以上可以撤銷')
    }

    const now = Timestamp.now()
    const patch = { active: false, undoneAt: now, undoneByUid: actor.uid, undoneByName: actor.name, updatedAt: now }
    tx.update(snap.ref, patch)
    tx.create(snap.ref.collection('events').doc(), { action: 'undo', at: now, byUid: actor.uid, byName: actor.name, ...(reason ? { reason } : {}) })
    if (typeof entry.orderId === 'string' && entry.orderId) {
      tx.create(db.collection(`orders/${entry.orderId}/history`).doc(), {
        action: 'entry', previousValue: true, value: false, ticketSerial: entry.serial, stack: entry.stack,
        actorUid: actor.uid, actorName: actor.name, occurredAt: now, ...(reason ? { overrideReason: reason } : {})
      })
    }
    return { entry: entrySummary(id, { ...entry, ...patch }) }
  })
}

export const lookupTicketEntry = functions.region(REGION).https.onCall(lookupEntry)
export const ticketEntryIndex = functions.region(REGION).https.onCall(entryIndex)
export const markTicketEntry = functions.region(REGION).https.onCall(markEntry)
export const undoTicketEntry = functions.region(REGION).https.onCall(undoEntry)
