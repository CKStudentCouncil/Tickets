import * as functions from 'firebase-functions/v1'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { db, HttpsError } from './common.js'
import { REGION, ROLE_RANK } from './constants.js'
import { staffName } from './orderActions.js'
import { ORDER_ID_PATTERN, isInvalidOrder } from './orderValidation.js'

// 無效訂單: an order whose buyer was told it is void (無效訂單通知, usually one
// person buying on several accounts, 銷售條款 第二條第八款). Its tickets
// cannot be collected: updateOrderDelivery refuses it whatever is scanned,
// and the scan pages and the buyer's own page say so.
//
// orders/{id}.invalid = { at, via, byUid, byName, jobId?, note? } once
//   via 'mail'    a 無效訂單通知 sent with sendBuyerMessage was accepted by SES
//                 (mailQueueCore.js, which also keeps invalidNotice* up to date)
//   via 'manual'  a super admin recorded a notice sent some other way
//   via 'scalper' a 黃牛票通知 on one of its 黃牛紀錄 was accepted by SES
//                 (scalperNotices.js; also has reportId)
// A super admin clears it (the buyer explained, or it was a mistake); that
// also forgets a notice still on its way: the mail worker then skips it
// (buildMessage in mailQueue.js), unless it was already being sent, and it
// no longer makes the order invalid. Every change is in the order's history.

export const INVALID_NOTE_MAX = 200
// the order's latest 無效訂單通知 (buyerMessages.js, mailQueueCore.js)
export const INVALID_NOTICE_FIELDS = [
  'invalidNoticeJobId', 'invalidNoticeStatus', 'invalidNoticeUpdatedAt', 'invalidNoticeError',
  'invalidNoticeProviderMessageId', 'invalidNoticeRequestedAt', 'invalidNoticeByUid', 'invalidNoticeByName'
]

const iso = (value) => (typeof value?.toDate === 'function' ? value.toDate().toISOString() : null)

// the order's mark as the page shows it, with times as ISO strings
export function invalidResult(order) {
  if (!isInvalidOrder(order)) return { invalid: null }
  const { at, via, byName, note = '', jobId = '' } = order.invalid
  return { invalid: { at: iso(at), via, byName: byName || '', note, jobId } }
}

// { orderId, invalid: true, note? } records a notice sent some other way;
// { orderId, invalid: false } clears the mark. Returns the order's mark after
// it ({ invalid: null } when there is none) and whether this call changed it.
export const setInvalidOrder = functions.region(REGION).https.onCall(async (data, context) => {
  if (!context.auth?.uid) throw new HttpsError('unauthenticated', '請先登入')
  const orderId = String(data?.orderId || '')
  if (!ORDER_ID_PATTERN.test(orderId)) throw new HttpsError('invalid-argument', '訂單編號無效')
  if (typeof data?.invalid !== 'boolean') throw new HttpsError('invalid-argument', '請指定要標記或解除無效')
  const note = String(data?.note || '').replace(/\s+/g, ' ').trim()
  if (note.length > INVALID_NOTE_MAX) throw new HttpsError('invalid-argument', `備註最多 ${INVALID_NOTE_MAX} 字`)

  const orderRef = db.doc(`orders/${orderId}`)
  const actorRef = db.doc(`users/${context.auth.uid}`)
  return db.runTransaction(async (tx) => {
    // the role is read with the order, as cancelOrders does
    const [actorSnap, snap] = await tx.getAll(actorRef, orderRef)
    const profile = actorSnap.data() || {}
    const rank = Object.hasOwn(ROLE_RANK, profile.role) ? ROLE_RANK[profile.role] : 0
    if (rank < ROLE_RANK.super_admin) throw new HttpsError('permission-denied', '只有總召可以標記或解除無效訂單')
    if (!snap.exists) throw new HttpsError('not-found', '找不到訂單')

    const order = snap.data()
    const now = Timestamp.now()
    const actorName = staffName(profile, context)
    const history = (fields) => tx.create(orderRef.collection('history').doc(), {
      ...fields, actorUid: context.auth.uid, actorName, occurredAt: now
    })

    if (data.invalid) {
      if (isInvalidOrder(order)) return { ...invalidResult(order), changed: false }
      const invalid = { at: now, via: 'manual', byUid: context.auth.uid, byName: actorName, ...(note ? { note } : {}) }
      tx.update(orderRef, { invalid })
      history({ action: 'invalid_marked', note })
      return { ...invalidResult({ invalid }), changed: true }
    }

    const pending = typeof order.invalidNoticeJobId === 'string' && !!order.invalidNoticeJobId
    if (!isInvalidOrder(order) && !pending) return { invalid: null, changed: false }
    tx.update(orderRef, {
      invalid: FieldValue.delete(),
      ...Object.fromEntries(INVALID_NOTICE_FIELDS.map((field) => [field, FieldValue.delete()]))
    })
    history({
      action: 'invalid_cleared',
      note,
      previous: isInvalidOrder(order)
        ? { via: order.invalid.via || '', at: order.invalid.at || null, jobId: order.invalid.jobId || '' }
        : { via: 'pending', jobId: order.invalidNoticeJobId }
    })
    return { invalid: null, changed: true }
  })
})
