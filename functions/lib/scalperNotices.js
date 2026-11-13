import * as functions from 'firebase-functions/v1'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { db, HttpsError } from './common.js'
import { REGION, ROLE_RANK, SCALPER_NOTICE, SCALPER_NOTICE_STATUSES } from './constants.js'
import { SENDER_EMAIL } from './mailSender.js'
import { enqueueScalperNotice } from './mailQueue.js'
import { BUYER_MESSAGE_LIMITS } from './buyerMessages.js'
import { staffName } from './orderActions.js'
import { ORDER_ID_PATTERN, isValidRequestId } from './orderValidation.js'

// 黃牛票通知: a super admin tells the buyer of a 黃牛紀錄 marked 疑似黃牛 or
// 確認黃牛 (scalperReports, /super_admin/scalpers) that their tickets were
// found resold above their price (銷售條款 第七條第七款). It goes to whoever
// ordered the tickets and resold them, never to whoever bought from them:
// the record's customerEmail, copied from the order. The mail is the custom
// notice (templates/notification.js) sent to the record's email alone,
// through the one paced mail queue (mailQueue.js).
//
// scalperReports/{id}.notice* follows the latest notice, as an order's
// email* follows its confirmation (mailQueueCore.js). Only this function and
// the mail worker write them (firestore.rules). A notice still waiting goes
// only while the record still asks for it: deleted, set to 已排除, or sent
// again since, and the worker skips it.
// The linked order, while it exists, keeps the send in its history, and
// becomes a 無效訂單 once SES accepts the mail (invalid.via 'scalper',
// mailQueueCore.js): the letter tells the buyer it is void, so its tickets
// can no longer be collected until a super admin clears the mark.

export const SCALPER_NOTICE_FIELDS = [
  'noticeJobId', 'noticeStatus', 'noticeUpdatedAt', 'noticeError', 'noticeProviderMessageId',
  'noticeRequestedAt', 'noticeByUid', 'noticeByName', 'noticeTo'
]

// Keep in sync with src/utils/scalperNotices.js
export const defaultScalperSubject = (orderId = '') =>
  `【建中舞會購票系統】${SCALPER_NOTICE.label}${orderId ? ` - 票券編號：${orderId}` : ''}`

// scalperReports ids: Firestore's own (20 letters and digits)
const REPORT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// { reportId, subject, message, requestId } from the callable's data,
// checked; an empty subject is filled in once the record is read
export function readScalperNotice(data) {
  const reportId = String(data?.reportId || '')
  if (!REPORT_ID_PATTERN.test(reportId)) throw new HttpsError('invalid-argument', '黃牛紀錄編號無效')
  const subject = String(data?.subject || '').replace(/\s+/g, ' ').trim()
  const message = String(data?.message || '').trim()
  if (subject.length > BUYER_MESSAGE_LIMITS.subject) throw new HttpsError('invalid-argument', `主旨最多 ${BUYER_MESSAGE_LIMITS.subject} 字`)
  if (!message) throw new HttpsError('invalid-argument', '請填寫信件內容')
  if (message.length > BUYER_MESSAGE_LIMITS.message) throw new HttpsError('invalid-argument', `信件內容最多 ${BUYER_MESSAGE_LIMITS.message} 字`)
  const requestId = String(data?.requestId || '')
  if (!isValidRequestId(requestId)) throw new HttpsError('invalid-argument', '寄送請求編號無效，請重新整理頁面後再試')
  return { reportId, subject, message, requestId }
}

// The address a record's notice goes to, or '': the buyer's email as the
// record keeps it (copied from the order when it was linked)
export function noticeAddressOf(report) {
  const email = String(report?.customerEmail || '').trim().toLowerCase()
  if (!email || email.length > 120 || !EMAIL_PATTERN.test(email) || email === SENDER_EMAIL) return ''
  return email
}

export const scalperNoticeJobId = (reportId, requestId) => `scalperNotice_${reportId}_${requestId}`

// Retries of one send (same requestId) queue the mail once. Returns
// { status, jobId, to, noticeStatus }.
export const sendScalperNotice = functions.region(REGION).https.onCall(async (data, context) => {
  if (!context.auth?.uid) throw new HttpsError('unauthenticated', '請先登入')
  const { reportId, subject, message, requestId } = readScalperNotice(data)
  const jobId = scalperNoticeJobId(reportId, requestId)
  const reportRef = db.doc(`scalperReports/${reportId}`)
  const actorRef = db.doc(`users/${context.auth.uid}`)

  return db.runTransaction(async (tx) => {
    // the role is read with the record, as cancelOrders does
    const [actorSnap, snap] = await tx.getAll(actorRef, reportRef)
    const profile = actorSnap.data() || {}
    const rank = Object.hasOwn(ROLE_RANK, profile.role) ? ROLE_RANK[profile.role] : 0
    if (rank < ROLE_RANK.super_admin) throw new HttpsError('permission-denied', '只有總召可以寄送黃牛票通知')
    if (!snap.exists) throw new HttpsError('not-found', '找不到這筆黃牛紀錄，可能已被刪除')
    const report = snap.data()
    const to = noticeAddressOf(report)
    // a retry of a send that went through
    if (report.noticeJobId === jobId) return { status: 'queued', jobId, to, noticeStatus: report.noticeStatus || 'queued' }
    if (!SCALPER_NOTICE_STATUSES.includes(report.status)) throw new HttpsError('failed-precondition', '已排除的紀錄不能寄送黃牛票通知')
    if (!to) throw new HttpsError('failed-precondition', '這筆紀錄沒有可寄送的買家 Email')

    // the linked order, when it is still there, keeps the send in its history
    const orderId = ORDER_ID_PATTERN.test(String(report.orderId || '')) ? report.orderId : ''
    const orderRef = orderId ? db.doc(`orders/${orderId}`) : null
    const orderSnap = orderRef ? await tx.get(orderRef) : null

    const actorName = staffName(profile, context)
    const finalSubject = subject || defaultScalperSubject(orderId)
    // queued before the writes below: the queue reads its job document first
    const result = await enqueueScalperNotice(jobId, {
      kind: 'scalperNotice', scalperReportId: reportId, buyerOrderId: orderId, to,
      subject: finalSubject, message, recipientCount: 1, buyerCount: 1,
      createdBy: context.auth.uid, createdByName: actorName
    }, { tx })
    // queued by an earlier try, and since replaced: left as it is
    if (!result.created) return { status: result.status, jobId, to, noticeStatus: report.noticeStatus || '' }

    const now = Timestamp.now()
    tx.update(reportRef, {
      noticeJobId: jobId, noticeStatus: 'queued', noticeUpdatedAt: now, noticeError: FieldValue.delete(),
      noticeProviderMessageId: FieldValue.delete(), noticeRequestedAt: now, noticeTo: to,
      noticeByUid: context.auth.uid, noticeByName: actorName
    })
    if (orderSnap?.exists) {
      tx.create(orderRef.collection('history').doc(), {
        action: 'scalper_notice', jobId, reportId, subject: finalSubject, to,
        actorUid: context.auth.uid, actorName, occurredAt: now
      })
    }
    return { status: 'queued', jobId, to, noticeStatus: 'queued' }
  })
})
