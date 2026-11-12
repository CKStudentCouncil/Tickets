import * as functions from 'firebase-functions/v1'
import { db, HttpsError, assertRole } from './common.js'
import { REGION } from './constants.js'
import { SENDER_EMAIL } from './mailSender.js'
import { enqueueBuyerMessage } from './mailQueue.js'
import { ORDER_ID_PATTERN } from './orderValidation.js'

// 寄信給購票人: an admin writes to the buyer of one order from the admin
// order list (src/pages/AdminPage.vue). The mail is the custom notice
// (templates/notification.js) sent to that order's email alone, through the
// one paced mail queue (mailQueue.js). It is not recorded on the order.

export const BUYER_MESSAGE_LIMITS = { subject: 200, message: 8000 }
export const defaultBuyerSubject = (orderId) => `【建中舞會購票系統】通知 - 票券編號：${orderId}`
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,80}$/

// { orderId, subject, message, requestId } from the callable's data, checked;
// an empty subject becomes the default one
export function readBuyerMessage(data) {
  const orderId = String(data?.orderId || '')
  if (!ORDER_ID_PATTERN.test(orderId)) throw new HttpsError('invalid-argument', '訂單編號無效')
  const subject = String(data?.subject || '').replace(/\s+/g, ' ').trim()
  const message = String(data?.message || '').trim()
  if (subject.length > BUYER_MESSAGE_LIMITS.subject) throw new HttpsError('invalid-argument', `主旨最多 ${BUYER_MESSAGE_LIMITS.subject} 字`)
  if (!message) throw new HttpsError('invalid-argument', '請填寫信件內容')
  if (message.length > BUYER_MESSAGE_LIMITS.message) throw new HttpsError('invalid-argument', `信件內容最多 ${BUYER_MESSAGE_LIMITS.message} 字`)
  const requestId = String(data?.requestId || '')
  if (!REQUEST_ID_PATTERN.test(requestId)) throw new HttpsError('invalid-argument', '寄送請求編號無效，請重新整理頁面後再試')
  return { orderId, subject: subject || defaultBuyerSubject(orderId), message, requestId }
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
  const { orderId, subject, message, requestId } = readBuyerMessage(data)

  const snap = await db.doc(`orders/${orderId}`).get()
  if (!snap.exists) throw new HttpsError('not-found', '找不到訂單')
  const to = buyerAddressOf(snap.data())
  if (!to) throw new HttpsError('failed-precondition', '這筆訂單沒有可寄送的 Email')

  const result = await enqueueBuyerMessage(`buyerMessage_${orderId}_${requestId}`, {
    kind: 'buyerMessage', buyerOrderId: orderId, to, subject, message,
    recipientCount: 1, buyerCount: 1, createdBy: context.auth.uid
  })
  return { status: result.status, jobId: result.jobId, to }
})
