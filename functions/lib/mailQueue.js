import * as functions from 'firebase-functions/v1'
import { randomUUID } from 'node:crypto'
import { db } from './common.js'
import { NO_SECRETS } from './credentials.js'
import { BUYER_MESSAGE_KINDS, REGION, SCALPER_NOTICE, SCALPER_NOTICE_STATUSES, getAdminOrderUrl, getBuyerOrderUrl } from './constants.js'
import { SENDER } from './mailSender.js'
import { SES_RECIPIENTS_PER_SECOND } from './params.js'
import { createMailQueue } from './mailQueueCore.js'
import { generateEmailHTML } from '../templates/orderConfirmation.js'
import { generateGuestInvitationHTML } from '../templates/guestInvitation.js'
import { generateOrderNotificationHTML } from '../templates/notification.js'
import { generateCancellationHTML } from '../templates/orderCancellation.js'
import { generateReceiptCheckHTML, receiptCheckSubject } from '../templates/receiptCheck.js'
import { heroAttachment } from '../templates/shared.js'

export const NOTIFY_TO = 'ckhssc@gl.ck.tp.edu.tw'
export const MAX_BCC_PER_BATCH = 49

const buyerMessage = (job) => ({
  from: SENDER, to: job.to, subject: job.subject,
  html: generateOrderNotificationHTML({
    type: 'custom', message: job.message, orderId: job.buyerOrderId,
    heading: (BUYER_MESSAGE_KINDS[job.messageKind] || BUYER_MESSAGE_KINDS.message).heading
  }),
  attachments: [heroAttachment()]
})

// exported for the emulator tests, which run the worker with a fake sender.
// `id`: the job's id. null: nothing to send (skipped).
export async function buildMessage(job, id) {
  if (job.kind === 'notification') return {
    from: SENDER, to: NOTIFY_TO, bcc: job.recipients,
    subject: job.subject,
    html: generateOrderNotificationHTML({ type: job.type, ...job.fields }),
    attachments: [heroAttachment()]
  }
  // 寄信給購票人 (buyerMessages.js): one admin's message to one order's buyer
  if (job.kind === 'buyerMessage') {
    // a 無效訂單通知 goes only while the order still waits for it: a super
    // admin who cleared the mark (setInvalidOrder) or sent another one since
    // has called this one off
    if (job.invalidOrderId) {
      const snap = await db.doc(`orders/${job.invalidOrderId}`).get()
      if (!snap.exists || snap.data().invalidNoticeJobId !== id) return null
    }
    return buyerMessage(job)
  }
  // 黃牛票通知 (scalperNotices.js): goes only while its 黃牛紀錄 still asks for
  // it: deleted, set to 已排除, or sent again since, and a super admin has
  // called this one off
  if (job.kind === 'scalperNotice') {
    const snap = await db.doc(`scalperReports/${job.scalperReportId}`).get()
    if (!snap.exists || snap.data().noticeJobId !== id || !SCALPER_NOTICE_STATUSES.includes(snap.data().status)) return null
    return {
      from: SENDER, to: job.to, subject: job.subject,
      html: generateOrderNotificationHTML({
        type: 'custom', message: job.message, orderId: job.buyerOrderId || '', heading: SCALPER_NOTICE.heading
      }),
      attachments: [heroAttachment()]
    }
  }
  // 領票確認 (receiptChecks.js): one order's buyer, asked whether they have
  // their tickets; skipped if the order was cancelled or purged since
  if (job.kind === 'receiptCheck') {
    const snap = await db.doc(`orders/${job.receiptCheckId}`).get()
    if (!snap.exists || !snap.data().customerEmail) return null
    return {
      from: SENDER, to: snap.data().customerEmail,
      subject: receiptCheckSubject(job.receiptCheckId),
      html: generateReceiptCheckHTML({ orderId: job.receiptCheckId, order: snap.data(), key: job.key,
        reason: job.reason, message: job.message }),
      attachments: [heroAttachment()]
    }
  }
  if (job.kind === 'cancellation') {
    const snap = await db.doc(`cancelledOrders/${job.cancelledOrderId}`).get()
    if (!snap.exists || !snap.data().customerEmail) return null
    return {
      from: SENDER, to: snap.data().customerEmail,
      subject: `建中舞會購票系統訂單取消通知 - 票券編號：${job.cancelledOrderId}`,
      html: generateCancellationHTML(job.cancelledOrderId, snap.data(), getBuyerOrderUrl(job.cancelledOrderId)),
      attachments: [heroAttachment()]
    }
  }
  if (job.kind !== 'confirmation') throw new Error('Unsupported queue message kind')
  const snap = await db.doc(`orders/${job.orderId}`).get()
  if (!snap.exists || !snap.data().customerEmail) return null
  const order = snap.data()
  const { default: QRCode } = await import('qrcode')
  const qr = await QRCode.toBuffer(getAdminOrderUrl(job.orderId, order.ticketCode), {
    width: 300, margin: 2, color: { dark: '#1d1d1f', light: '#ffffff' },
    errorCorrectionLevel: 'H', type: 'png'
  })
  // 公關票 (guests.js) get an invitation, on resends too
  const content = order.complimentary
    ? { subject: `建中舞會公關票邀請 - 票券編號：${job.orderId}`,
        html: generateGuestInvitationHTML(job.orderId, order) }
    : { subject: `建中舞會購票系統購票成功 - 票券編號：${job.orderId}`,
        html: generateEmailHTML(job.orderId, order, getBuyerOrderUrl(job.orderId)) }
  return {
    from: SENDER, to: order.customerEmail, ...content,
    attachments: [{ filename: 'ticket-qrcode.png', content: qr, contentType: 'image/png',
      cid: 'qrcode', contentDisposition: 'inline' }, heroAttachment()]
  }
}

const queue = createMailQueue({ db, buildMessage,
  // Created only while the scheduled worker sends, never during enqueue
  // (nor loaded: createOrder enqueues and should start up quickly).
  send: async (message) => {
    const { createTransporter } = await import('./mailer.js')
    return createTransporter().sendMail(message)
  },
  recipientsPerSecond: () => SES_RECIPIENTS_PER_SECOND.value() })

export function enqueueOrderConfirmation(orderId, order) {
  // 路宣 (streetSales.js): paper tickets were handed over at the sale
  if (order.streetSale === true) {
    return Promise.resolve({ jobId: null, status: 'skipped', emailStatus: 'skipped' })
  }
  // Trigger retries use the same ID. Preserve legacy sent confirmations.
  if (order.emailStatus === 'sent' || order.emailStatus === 'accepted' || !order.customerEmail) {
    return Promise.resolve({ jobId: null, status: order.emailStatus || 'skipped', emailStatus: order.emailStatus || 'skipped' })
  }
  return queue.enqueue(`confirmation_${orderId}`, {
    kind: 'confirmation', orderId, recipientCount: 1, buyerCount: 1,
    purpose: 'confirmation'
  }, { orderRef: db.doc(`orders/${orderId}`) })
}

export function enqueueManualOrderResend(orderId, order, actorUid, { requestId } = {}) {
  if (order.streetSale === true) {
    throw new functions.https.HttpsError('failed-precondition', '路宣紙本票不寄送 Email')
  }
  if (requestId != null && !/^[A-Za-z0-9_-]{8,80}$/.test(String(requestId))) {
    throw new functions.https.HttpsError('invalid-argument', '重寄請求編號無效')
  }
  // Each deliberate resend is a new job; retries of that action can reuse its
  // requestId. Uncertain original sends never automatically become retries.
  return queue.enqueue(`resend_${orderId}_${requestId || randomUUID()}`, {
    kind: 'confirmation', orderId, recipientCount: 1, buyerCount: 1,
    purpose: 'manual-resend', createdBy: actorUid
  }, { orderRef: db.doc(`orders/${orderId}`) })
}

export const enqueueNotificationBatch = (id, payload) => queue.enqueue(id, payload)
// `options.tx`: queued in the caller's transaction (a 無效訂單通知 with its order)
export const enqueueBuyerMessage = (id, payload, options) => queue.enqueue(id, payload, options)
// `options.tx`: queued in sendScalperNotice's transaction, with its 黃牛紀錄
export const enqueueScalperNotice = (id, payload, options) => queue.enqueue(id, payload, options)

// `options.tx`: queued in queueReceiptMail's transaction, with its check
export const enqueueReceiptCheck = (id, payload, options) => queue.enqueue(id, payload, options)

// 訂單取消通知, queued in cancelOrders' transaction (before its writes: the
// queue reads its job first). The cancelled order, written in the same
// transaction, carries cancelEmailJobId so the worker records the outcome.
export const cancellationJobId = (orderId) => `cancellation_${orderId}`
// A resend (resendCancellationNotice) is another job, under its own id.
export function enqueueCancellationNotice(tx, orderId, actorUid, jobId = cancellationJobId(orderId)) {
  return queue.enqueue(jobId, {
    kind: 'cancellation', cancelledOrderId: orderId, recipientCount: 1, buyerCount: 1,
    createdBy: actorUid
  }, { tx })
}

export const processMailQueue = functions.region(REGION)
  // 1GB for its CPU (7/12 vCPU instead of 1/6 at 256MB): the one worker renders
  // every QR code and sends one email after another, so a sale opening's
  // confirmations wait on it
  .runWith({ secrets: NO_SECRETS, timeoutSeconds: 120, maxInstances: 1, memory: '1GB' })
  .pubsub.schedule('every 1 minutes').timeZone('Asia/Taipei')
  .onRun(() => queue.runWorker())
