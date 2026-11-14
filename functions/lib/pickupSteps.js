// 領票步驟紀錄: what door staff did at the check-in station for an order,
// one step at a time, before it is collected (src/components/PickupStation.vue).
// Each scan or choice is written as it happens, so an order a staff member
// verified and then forgot to collect still shows who checked what and how.
// The station does not wait for these writes: a failed one is only logged.
//
//   orders/{id}/history  { action: 'pickup_step', step, …, actorUid,
//                          actorName, occurredAt }
//
// step               details kept
//   qr               codeMatches (the ticket code itself is not kept), via
//   student_card     studentId, cardMatches, carried (read for the student's
//                    previous order, not again), via
//   id_card          read: 'name_birthday' | 'birthday' | 'name' (the camera
//                    read the ID card or NHI card) | 'checked' (staff pressed
//                    已核對證件)
//   id_check         method (kuclass 酷課雲 | other_id | other | card_seen),
//                    note: the other way staff checked who is collecting
//   qr_skipped       byCard (an admin let the student card stand in for the
//                    QR code) or reason
//   undo             key: 'qr' | 'id' | 'idcard', the check taken back
//   serials          ticketSerials typed or read for the order before it is
//                    collected
//   auto_stopped     staff stopped the automatic collect
//
// via: camera (this device) | phone (a paired phone, 手機掃描、電腦領票)
import * as functions from 'firebase-functions/v1'
import { Timestamp } from 'firebase-admin/firestore'

import { db, HttpsError } from './common.js'
import { REGION, ROLE_RANK } from './constants.js'
import { ID_NOTE_MAX, LOOK_CHECK_METHODS, staffName } from './orderActions.js'
import { ORDER_ID_PATTERN } from './orderValidation.js'
import { cardMatchesEmail, cleanStudentId } from './studentCards.js'
import { serialsInput } from './ticketSerials.js'

export const PICKUP_STEPS = new Set(['qr', 'student_card', 'id_card', 'id_check', 'qr_skipped', 'undo', 'serials', 'auto_stopped'])
const VIA = new Set(['camera', 'phone'])
const ID_CARD_READS = new Set(['name_birthday', 'birthday', 'name', 'checked'])
const UNDO_KEYS = new Set(['qr', 'id', 'idcard'])
const REASON_MAX = 500

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const invalid = () => new HttpsError('invalid-argument', '領票步驟資料無效')

// The history fields of one step, from what the station sent and the order
// as it is now; throws invalid-argument for a step it does not know
export function pickupStepRecord(data, order) {
  const step = data?.step
  if (!PICKUP_STEPS.has(step)) throw invalid()
  const via = VIA.has(data.via) ? { via: data.via } : {}
  switch (step) {
    case 'qr': {
      const code = typeof data.ticketCode === 'string' ? data.ticketCode : ''
      if (!code || code.length > 100) throw invalid()
      return { step, codeMatches: typeof order.ticketCode === 'string' && !!order.ticketCode && code === order.ticketCode, ...via }
    }
    case 'student_card': {
      const studentId = cleanStudentId(data.studentId)
      if (!studentId) throw invalid()
      return { step, studentId, cardMatches: cardMatchesEmail(order.customerEmail, studentId), ...(data.carried === true ? { carried: true } : {}), ...via }
    }
    case 'id_card': {
      if (!ID_CARD_READS.has(data.read)) throw invalid()
      return { step, read: data.read }
    }
    case 'id_check': {
      if (!LOOK_CHECK_METHODS.has(data.method)) throw invalid()
      const note = text(data.note, ID_NOTE_MAX)
      return { step, method: data.method, ...(note ? { note } : {}) }
    }
    case 'qr_skipped': {
      if (data.byCard === true) return { step, byCard: true }
      const reason = text(data.reason, REASON_MAX)
      if (!reason) throw invalid()
      return { step, reason }
    }
    case 'undo': {
      if (!UNDO_KEYS.has(data.key)) throw invalid()
      return { step, key: data.key }
    }
    case 'serials': {
      const groups = serialsInput(data.ticketSerials, order)
      if (!groups) throw invalid()
      return { step, ticketSerials: groups }
    }
    default:
      return { step }
  }
}

// { orderId, step, ...details } → { ok: true }
export const logPickupStep = functions.region(REGION).https.onCall(async (data, context) => {
  if (!context.auth?.uid) throw new HttpsError('unauthenticated', '請先登入')
  if (typeof data?.orderId !== 'string' || !ORDER_ID_PATTERN.test(data.orderId)) {
    throw new HttpsError('invalid-argument', '訂單編號無效')
  }
  const orderRef = db.doc(`orders/${data.orderId}`)
  const [actorSnap, orderSnap] = await db.getAll(db.doc(`users/${context.auth.uid}`), orderRef)
  const profile = actorSnap.data() || {}
  const rank = Object.hasOwn(ROLE_RANK, profile.role) ? ROLE_RANK[profile.role] : 0
  if (rank < ROLE_RANK.manager) throw new HttpsError('permission-denied', '權限不足')
  if (!orderSnap.exists) throw new HttpsError('not-found', '找不到訂單')
  const order = orderSnap.data()

  await orderRef.collection('history').doc().create({
    action: 'pickup_step',
    ...pickupStepRecord(data, order),
    ...(order.delivered === true ? { afterDelivered: true } : {}),
    actorUid: context.auth.uid,
    actorName: staffName(profile, context),
    occurredAt: Timestamp.now()
  })
  return { ok: true }
})
