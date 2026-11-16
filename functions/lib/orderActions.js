import * as functions from 'firebase-functions/v1'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'

import { db, HttpsError } from './common.js'
import { PICKUP_OVERRIDE_RANK, REGION, ROLE_RANK } from './constants.js'
import { ORDER_ID_PATTERN, isInvalidOrder } from './orderValidation.js'
import { cardMatchesEmail, cleanStudentId, requiresIdCard, requiresStudentCard, ticketTypeMap } from './studentCards.js'
import { missingSerials, sameSerials, serialDuplicates, serialKeysOf, serialsInput, serialsOf } from './ticketSerials.js'

function actionInput(data, field, expectedField) {
  if (typeof data?.orderId !== 'string' || !ORDER_ID_PATTERN.test(data.orderId)) {
    throw new HttpsError('invalid-argument', '訂單編號無效')
  }
  if (typeof data[field] !== 'boolean' || typeof data[expectedField] !== 'boolean') {
    throw new HttpsError('invalid-argument', '請提供目前與新的訂單狀態')
  }
  return { orderId: data.orderId, value: data[field], expected: data[expectedField] }
}

export function staffName(profile, context) {
  // The client cannot choose attribution. Prefer the administrator-assigned
  // staff name, then the stored Google profile / signed token for legacy users.
  for (const candidate of [profile.name, profile.displayName, context.auth.token?.name]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim().slice(0, 100)
  }
  return context.auth.uid
}

function metadata(order, field, prefix) {
  const timestamp = order[`${prefix}UpdatedAt`]
  return {
    [field]: order[field] === true,
    [`${prefix}UpdatedAt`]: typeof timestamp?.toDate === 'function' ? timestamp.toDate().toISOString() : null,
    [`${prefix}UpdatedByName`]: typeof order[`${prefix}UpdatedByName`] === 'string' ? order[`${prefix}UpdatedByName`] : '',
    [`${prefix}UpdatedByUid`]: typeof order[`${prefix}UpdatedByUid`] === 'string' ? order[`${prefix}UpdatedByUid`] : ''
  }
}

// `serials`: collecting records the paper tickets' numbers staff sent
// (data.ticketSerials, ticketSerials.js), and a reset forgets them.
// Collecting needs a number for every paper ticket handed over
async function changeStatus(data, context, { field, expectedField, prefix, minRole, verify, serials = false }) {
  if (!context.auth?.uid) throw new HttpsError('unauthenticated', '請先登入')
  const input = actionInput(data, field, expectedField)
  const orderRef = db.doc(`orders/${input.orderId}`)
  const actorRef = db.doc(`users/${context.auth.uid}`)
  const historyRef = orderRef.collection('history').doc()

  return db.runTransaction(async (tx) => {
    // Read the staff role in the same transaction as the order so revocation
    // cannot race an authorized write. Both status and audit commit together.
    const [actorSnap, orderSnap] = await tx.getAll(actorRef, orderRef)
    const profile = actorSnap.data() || {}
    const rank = Object.hasOwn(ROLE_RANK, profile.role) ? ROLE_RANK[profile.role] : 0
    if (rank < ROLE_RANK[minRole]) throw new HttpsError('permission-denied', '權限不足')
    if (!orderSnap.exists) throw new HttpsError('not-found', '找不到訂單')

    const order = orderSnap.data()
    const current = order[field] === true
    if (current !== input.expected || current === input.value) {
      const code = field === 'delivered' && input.value && current ? 'already-exists' : 'failed-precondition'
      throw new HttpsError(code, current && field === 'delivered' ? '此訂單已領票' : '訂單狀態已變更，請重新確認', metadata(order, field, prefix))
    }

    // `alsoPaid`: a pickup that marks the order paid in the same write
    const { alsoPaid, ...verification } = verify ? verify({ data, input, order, rank }) : {}
    // the paper tickets handed over; the last read, before the writes
    const recorded = serials && input.value ? serialsInput(data.ticketSerials, order) || [] : []
    if (serials && input.value) {
      const missing = missingSerials(order, recorded)
      if (missing.length) {
        throw new HttpsError('failed-precondition', `請登記交付的紙本票號：${missing.map((entry) => `${entry.name}還差 ${entry.missing} 張`).join('、')}`)
      }
    }
    const duplicates = await serialDuplicates(tx, recorded, input.orderId)
    const forgotten = serials && !input.value ? serialsOf(order) : []

    const updatedAt = Timestamp.now()
    const actorName = staffName(profile, context)
    const stamp = (key) => ({
      [`${key}UpdatedAt`]: updatedAt,
      [`${key}UpdatedByName`]: actorName,
      [`${key}UpdatedByUid`]: context.auth.uid
    })
    const patch = { [field]: input.value, ...stamp(prefix), ...(alsoPaid ? { paid: true, ...stamp('payment') } : {}) }
    tx.update(orderRef, {
      ...patch,
      ...(recorded.length ? { ticketSerials: recorded, serialKeys: serialKeysOf(recorded) } : {}),
      ...(forgotten.length ? { ticketSerials: FieldValue.delete(), serialKeys: FieldValue.delete() } : {})
    })
    const event = { actorUid: context.auth.uid, actorName, occurredAt: updatedAt }
    if (alsoPaid) {
      tx.create(orderRef.collection('history').doc(), {
        action: 'payment', previousValue: false, value: true, ...event, paymentVerification: alsoPaid
      })
    }
    tx.create(historyRef, {
      action: prefix, previousValue: current, value: input.value, ...event, ...verification,
      ...(recorded.length ? { ticketSerials: recorded } : {}),
      ...(forgotten.length ? { previousSerials: forgotten } : {})
    })
    return {
      ...metadata(patch, field, prefix),
      ...(alsoPaid ? metadata(patch, 'paid', 'payment') : {}),
      ...(serials ? { ticketSerials: recorded, serialDuplicates: duplicates } : {})
    }
  })
}

// Other ways staff may check who is collecting, when the student card can't
// be scanned (ID_CHECK_METHODS in src/data/pickup.js). card_seen: staff
// looked at a student card the camera does not read (LOOK_CHECK_METHODS),
// for orders whose student card is looked at, not required
export const ID_CHECK_METHODS = new Set(['kuclass', 'other_id', 'other'])
export const LOOK_CHECK_METHODS = new Set(['card_seen', ...ID_CHECK_METHODS])
export const ID_NOTE_MAX = 200

// { idVerification, idNote? } from data.idCheck, or null when none was given
export function idCheckException(data, methods = ID_CHECK_METHODS) {
  const check = data.idCheck
  if (check === undefined || check === null) return null
  if (typeof check !== 'object' || !methods.has(check.method)) {
    throw new HttpsError('invalid-argument', '查驗方式無效')
  }
  const note = typeof check.note === 'string' ? check.note.trim() : ''
  if (note.length > ID_NOTE_MAX) throw new HttpsError('invalid-argument', `查驗說明最多 ${ID_NOTE_MAX} 字`)
  if (check.method === 'other' && !note) throw new HttpsError('failed-precondition', '選「其他」時請寫下怎麼查驗身分')
  return { idVerification: check.method, ...(note ? { idNote: note } : {}) }
}

// what the desk's camera read of the order off the card (src/utils/idCardOcr.js)
const ID_CARD_READS = new Set(['name_birthday', 'birthday', 'name'])

// 領票須查驗身分證或健保卡 (requiresIdCard): staff compared the buyer's ID
// card or NHI card with the order's name and birthday and said so
// (idCardChecked; with idCardRead when the desk's camera read them off the
// card, which is kept as scanned_…), or an admin overrides it. {} for other
// orders. The reading happens in the staff member's browser, so it is their
// word like the tick itself
function idCardCheck({ data, order, override }, ticketTypes) {
  if (!requiresIdCard(order, ticketTypes)) return {}
  if (data.idCardChecked === true) {
    return { idCardVerification: ID_CARD_READS.has(data.idCardRead) ? `scanned_${data.idCardRead}` : 'checked' }
  }
  if (override) return { idCardVerification: 'admin_override', overrideReason: requireOverrideReason(data) }
  throw new HttpsError(
    'failed-precondition',
    '此訂單的票種領票須查驗身分證或健保卡：請核對證件上的姓名與生日，再按「已核對證件」'
  )
}

// Collecting checks two things. The ticket: its QR code, or an admin's
// override. Who collects, for orders with a 限建中在學學生 type: the buyer's
// student card (學號 = the order's school account, photo checked by staff),
// another check staff record (酷課雲, another ID), or an admin's override;
// for orders with a 須查驗身分證或健保卡 type: that card, looked at by staff
// (idCardCheck). Either may come first at the desk; all arrive together here.
function verifyDelivery({ data, input, order, rank }, ticketTypes) {
  if (!input.value) {
    if (rank < PICKUP_OVERRIDE_RANK) throw new HttpsError('permission-denied', '權限不足，無法重設領票狀態')
    return { codeVerification: 'not_required', overrideReason: requireOverrideReason(data) }
  }
  // 無效訂單 (invalidOrders.js): no QR code, card or admin override collects
  // it; a super admin clears the mark first (違規、取消與退款 or the order's page)
  if (isInvalidOrder(order)) {
    const notice = order.invalid.via === 'scalper' ? '黃牛票通知' : '無效訂單通知'
    throw new HttpsError('failed-precondition', `此訂單為無效訂單（已寄出${notice}），不得領票；如已確認可以領票，請總召解除無效`)
  }

  // 友校幹部 too (PICKUP_OVERRIDE_RANK)
  const isAdmin = rank >= PICKUP_OVERRIDE_RANK
  const studentId = cleanStudentId(data.studentId)
  const cardOk = data.studentCardChecked === true && cardMatchesEmail(order.customerEmail, studentId)
  const codeOk = typeof data.ticketCode === 'string' && typeof order.ticketCode === 'string' && !!order.ticketCode && data.ticketCode === order.ticketCode
  const override = isAdmin && typeof data.overrideReason === 'string' && data.overrideReason.trim()

  // the money first: nobody walks in on a ticket that was never paid for.
  // An unpaid order is paid at the desk in the same step it is collected
  // (markPaid), so a buyer is never left paid but not collected: by any
  // staff when the buyer has both their ticket QR code and their own
  // student card, otherwise by an admin (who could mark it paid anyway)
  let alsoPaid = null
  if (order.paid !== true && order.complimentary !== true) {
    if (data.markPaid !== true) {
      throw new HttpsError('failed-precondition', '此訂單尚未付款：請收款後按「收款，領票」')
    }
    if (codeOk && cardOk) alsoPaid = 'pickup_scan'
    else if (isAdmin) alsoPaid = 'pickup_admin'
    else throw new HttpsError('failed-precondition', '此訂單尚未付款：需掃到票券 QR Code 和購票人的學生證，或由管理員收款並領票')
  }
  const paid = alsoPaid ? { alsoPaid } : {}

  let code
  if (codeOk) {
    code = { codeVerification: 'verified' }
  } else if (isAdmin && cardOk && data.skipQr === true) {
    // 忘了 QR Code: an admin lets the student card stand in for it
    code = { codeVerification: 'student_card' }
  } else if (isAdmin) {
    code = { codeVerification: 'admin_override', overrideReason: requireOverrideReason(data) }
  } else {
    throw new HttpsError('permission-denied', '請掃描有效的票券 QR Code；購票人忘了 QR Code 或驗證不符需由管理員處理')
  }

  const idCard = idCardCheck({ data, order, override }, ticketTypes)
  const verified = (id = {}) => ({ ...code, ...id, ...idCard, ...paid })
  if (cardOk) return verified({ idVerification: 'student_card', studentId })
  // the student card looked at, not required: kept when staff said how
  if (!requiresStudentCard(order, ticketTypes)) return verified(idCheckException(data, LOOK_CHECK_METHODS) || {})
  const exception = idCheckException(data)
  if (exception) return verified(exception)
  if (override) return verified({ idVerification: 'admin_override', overrideReason: requireOverrideReason(data) })
  throw new HttpsError('failed-precondition', '此訂單含限建中在學學生的票種：請掃描購票人的學生證，或選擇其他查驗方式')
}

function requireOverrideReason(data) {
  if (typeof data.overrideReason !== 'string' || !data.overrideReason.trim() || data.overrideReason.length > 500) {
    throw new HttpsError('failed-precondition', '請填寫管理員核對身分及略過 QR 驗證的原因（最多 500 字）')
  }
  return data.overrideReason.trim()
}

export const updateOrderDelivery = functions.region(REGION).https.onCall(async (data, context) => {
  // which ticket types need the student card or an ID card; read once, outside the
  // transaction, as createOrder's stock transactions read it too
  const ticketTypes = data?.delivered === true && context.auth?.uid
    ? ticketTypeMap((await db.doc('settings/ticketTypes').get()).data())
    : new Map()
  return changeStatus(data, context, {
    field: 'delivered',
    expectedField: 'expectedDelivered',
    prefix: 'delivery',
    minRole: 'manager',
    verify: (args) => verifyDelivery(args, ticketTypes),
    serials: true
  })
})

// 改票號: the paper tickets' numbers of an order already collected, when
// the one recorded was not the one handed over (or none was recorded). A
// number is changed or added, never removed.
// { orderId, ticketSerials: [{ stack, serials }], expectedSerials } with the
// numbers the screen showed, so two desks do not overwrite each other. Door
// staff may correct the orders they collected themselves; admins any.
export const updateOrderSerials = functions.region(REGION).https.onCall(async (data, context) => {
  if (!context.auth?.uid) throw new HttpsError('unauthenticated', '請先登入')
  if (typeof data?.orderId !== 'string' || !ORDER_ID_PATTERN.test(data.orderId)) {
    throw new HttpsError('invalid-argument', '訂單編號無效')
  }
  const orderRef = db.doc(`orders/${data.orderId}`)
  const actorRef = db.doc(`users/${context.auth.uid}`)

  return db.runTransaction(async (tx) => {
    const [actorSnap, orderSnap] = await tx.getAll(actorRef, orderRef)
    const profile = actorSnap.data() || {}
    const rank = Object.hasOwn(ROLE_RANK, profile.role) ? ROLE_RANK[profile.role] : 0
    if (rank < ROLE_RANK.manager) throw new HttpsError('permission-denied', '權限不足')
    if (!orderSnap.exists) throw new HttpsError('not-found', '找不到訂單')

    const order = orderSnap.data()
    if (order.delivered !== true) throw new HttpsError('failed-precondition', '這筆訂單還沒領票，領票時再記票號')
    if (rank < ROLE_RANK.admin && order.deliveryUpdatedByUid !== context.auth.uid) {
      throw new HttpsError('permission-denied', '只能修改自己經手領票的票號；其他訂單請管理員修改')
    }

    const previous = serialsOf(order)
    const next = serialsInput(data.ticketSerials, order)
    const expected = serialsInput(data.expectedSerials, order)
    if (!next || !expected) throw new HttpsError('invalid-argument', '請提供目前與新的票號')
    if (!sameSerials(previous, expected)) {
      throw new HttpsError('failed-precondition', '票號已被其他人修改，請重新確認', { ticketSerials: previous })
    }
    // every ticket handed over keeps its number: corrected, never taken off
    const count = (groups, stack) => groups.find((group) => group.stack === stack)?.serials.length || 0
    if (previous.some((group) => count(next, group.stack) < group.serials.length)) {
      throw new HttpsError('failed-precondition', '領票登記的票號不能刪除，只能改成正確的號碼', { ticketSerials: previous })
    }
    const duplicates = await serialDuplicates(tx, next, data.orderId)
    if (sameSerials(previous, next)) return { ticketSerials: previous, serialDuplicates: duplicates }

    tx.update(orderRef, next.length
      ? { ticketSerials: next, serialKeys: serialKeysOf(next) }
      : { ticketSerials: FieldValue.delete(), serialKeys: FieldValue.delete() })
    tx.create(orderRef.collection('history').doc(), {
      action: 'serials',
      previousSerials: previous,
      ticketSerials: next,
      actorUid: context.auth.uid,
      actorName: staffName(profile, context),
      occurredAt: Timestamp.now()
    })
    return { ticketSerials: next, serialDuplicates: duplicates }
  })
})

export const updateOrderPayment = functions.region(REGION).https.onCall((data, context) =>
  changeStatus(data, context, {
    // 友校幹部 too (PICKUP_OVERRIDE_RANK)
    field: 'paid', expectedField: 'expectedPaid', prefix: 'payment', minRole: 'manager'
  })
)
