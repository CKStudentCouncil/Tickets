import * as functions from 'firebase-functions/v1'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { db, HttpsError, assertRole } from './common.js'
import { BUYER_MESSAGE_KINDS, REGION, ROLE_RANK } from './constants.js'
import { SENDER_EMAIL } from './mailSender.js'
import { enqueueBuyerMessage } from './mailQueue.js'
import { staffName } from './orderActions.js'
import { ORDER_ID_PATTERN, isValidRequestId } from './orderValidation.js'

// 寄信給購票人: an admin writes to the buyer of one order from the admin
// order list (src/pages/AdminPage.vue). The mail is the custom notice
// (templates/notification.js) sent to that order's email alone, through the
// one paced mail queue (mailQueue.js). A plain message is not recorded on
// the order. A 無效訂單通知 (kind 'invalid', 同名同生日 or 姓名異常 on /admin/cancel) is a super
// admin's: the order keeps it in invalidNotice* (the mail worker follows its
// status, mailQueueCore.js), and becomes invalid once SES accepts it, so its
// tickets can no longer be collected (invalidOrders.js).

// Keep in sync with src/data/buyerMessages.js
export const BUYER_MESSAGE_LIMITS = { subject: 200, message: 8000 }
export { BUYER_MESSAGE_KINDS }
export const defaultBuyerSubject = (orderId, kind = 'message') =>
  `【建中舞會購票系統】${BUYER_MESSAGE_KINDS[kind].label} - 票券編號：${orderId}`

// { orderId, kind, subject, message, requestId } from the callable's data,
// checked; an empty subject becomes the kind's default one
export function readBuyerMessage(data) {
  const orderId = String(data?.orderId || '')
  if (!ORDER_ID_PATTERN.test(orderId)) throw new HttpsError('invalid-argument', '訂單編號無效')
  const kind = data?.kind === undefined || data?.kind === null || data?.kind === '' ? 'message' : String(data.kind)
  if (!Object.hasOwn(BUYER_MESSAGE_KINDS, kind)) throw new HttpsError('invalid-argument', '信件類型不正確')
  const subject = String(data?.subject || '').replace(/\s+/g, ' ').trim()
  const message = String(data?.message || '').trim()
  if (subject.length > BUYER_MESSAGE_LIMITS.subject) throw new HttpsError('invalid-argument', `主旨最多 ${BUYER_MESSAGE_LIMITS.subject} 字`)
  if (!message) throw new HttpsError('invalid-argument', '請填寫信件內容')
  if (message.length > BUYER_MESSAGE_LIMITS.message) throw new HttpsError('invalid-argument', `信件內容最多 ${BUYER_MESSAGE_LIMITS.message} 字`)
  const requestId = String(data?.requestId || '')
  if (!isValidRequestId(requestId)) throw new HttpsError('invalid-argument', '寄送請求編號無效，請重新整理頁面後再試')
  return { orderId, kind, subject: subject || defaultBuyerSubject(orderId, kind), message, requestId }
}

// The address an order's mail can go to, or '' (路宣 buyers left none)
export function buyerAddressOf(order) {
  if (order?.streetSale === true) return ''
  const email = String(order?.customerEmail || '').trim()
  if (!email || email.length > 320 || email.toLowerCase() === SENDER_EMAIL) return ''
  return email
}

// Retries of one send (same requestId) queue the mail once
export const sendBuyerMessage = functions.region(REGION).https.onCall(async (data, context) => {
  await assertRole(context, 'admin')
  const { orderId, kind, subject, message, requestId } = readBuyerMessage(data)
  const jobId = `buyerMessage_${orderId}_${requestId}`
  const orderRef = db.doc(`orders/${orderId}`)
  const payload = {
    kind: 'buyerMessage', messageKind: kind, buyerOrderId: orderId, subject, message,
    recipientCount: 1, buyerCount: 1, createdBy: context.auth.uid
  }

  if (kind !== 'invalid') {
    const snap = await orderRef.get()
    if (!snap.exists) throw new HttpsError('not-found', '找不到訂單')
    const to = buyerAddressOf(snap.data())
    if (!to) throw new HttpsError('failed-precondition', '這筆訂單沒有可寄送的 Email')
    const result = await enqueueBuyerMessage(jobId, { ...payload, to })
    return { status: result.status, jobId: result.jobId, to }
  }

  const actorRef = db.doc(`users/${context.auth.uid}`)
  return db.runTransaction(async (tx) => {
    // the role is read with the order, as cancelOrders does
    const [actorSnap, snap] = await tx.getAll(actorRef, orderRef)
    const profile = actorSnap.data() || {}
    const rank = Object.hasOwn(ROLE_RANK, profile.role) ? ROLE_RANK[profile.role] : 0
    if (rank < ROLE_RANK.super_admin) throw new HttpsError('permission-denied', '只有總召可以寄送無效訂單通知')
    if (!snap.exists) throw new HttpsError('not-found', '找不到訂單')
    const order = snap.data()
    const to = buyerAddressOf(order)
    // a retry of a send that went through
    if (order.invalidNoticeJobId === jobId) return { status: 'queued', jobId, to, invalidNoticeStatus: order.invalidNoticeStatus || 'queued' }
    if (!to) throw new HttpsError('failed-precondition', '這筆訂單沒有可寄送的 Email')

    const actorName = staffName(profile, context)
    // queued before the writes below: the queue reads its job document first
    const result = await enqueueBuyerMessage(jobId, { ...payload, to, invalidOrderId: orderId, createdByName: actorName }, { tx })
    // queued by an earlier try, and since cleared or replaced: left as it is
    if (!result.created) return { status: result.status, jobId, to, invalidNoticeStatus: order.invalidNoticeStatus || '' }
    const now = Timestamp.now()
    tx.update(orderRef, {
      invalidNoticeJobId: jobId, invalidNoticeStatus: 'queued', invalidNoticeUpdatedAt: now,
      invalidNoticeError: FieldValue.delete(), invalidNoticeRequestedAt: now,
      invalidNoticeByUid: context.auth.uid, invalidNoticeByName: actorName
    })
    tx.create(orderRef.collection('history').doc(), {
      action: 'invalid_notice', jobId, subject, actorUid: context.auth.uid, actorName, occurredAt: now
    })
    return { status: 'queued', jobId, to, invalidNoticeStatus: 'queued' }
  })
})
