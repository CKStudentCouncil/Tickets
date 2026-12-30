import * as functions from 'firebase-functions/v1'
import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore'
import { randomBytes, timingSafeEqual } from 'node:crypto'

import { ALREADY_EXISTS, db, HttpsError, assertRole } from './common.js'
import { NO_SECRETS } from './credentials.js'
import { PARTY_YEAR, REGION } from './constants.js'
import { buyerAddressOf } from './buyerMessages.js'
import { FILE_TYPES, fileSafe, savedFolder, trashFiles, uploadSharedFiles } from './drive.js'
import { enqueueReceiptCheck } from './mailQueue.js'
import { matchesRecipientFilters, readRecipientFilters } from './notifications.js'
import { staffName } from './orderActions.js'
import { ORDER_ID_PATTERN, isInvalidOrder, isValidRequestId } from './orderValidation.js'
import { orderStacks, serialDuplicates, serialsInput, serialsOf } from './ticketSerials.js'
import { getTaiwanDateKey } from './time.js'

// 領票確認 (/super_admin/receipt-check): a super admin emails the buyers of
// orders that are not collected yet, or collected without every paper
// ticket's number recorded, and asks whether they have their tickets. Each
// email carries two links, 「已領到」 and 「還沒領到」, that answer at once on
// /receipt/:key, without signing in; whoever has their tickets can add the
// ticket numbers and photos of the tickets. The answers are only what the
// buyer says: staff read them on the same page and change nothing on the
// order unless they choose to (套用票號 goes through updateOrderSerials).
//
// The link's key is `{orderId}.{secret}`: 192 random bits kept server side,
// one per order, so every email to that order carries the same working link
// and staff never see it.
//
//   receiptCheckJobs/{id}       { target, filters, message, orderIds, total,
//                               status 'ready' | 'queued', createdBy… }: one
//                               send, its orders frozen when prepared
//   receiptCheckTokens/{orderId} { secret, createdAt }; functions only
//   receiptChecks/{orderId}     what was sent and what the buyer answered:
//                               customerName, customerEmail, school, reason
//                               ('undelivered' | 'serials'), stacks,
//                               lastJobId, email* (the mail worker keeps
//                               them, mailQueueCore.js), sentCount, lastSentAt;
//                               once answered answer ('received' |
//                               'not_received'), answerSerials, answerNote,
//                               answerSource ('link' | 'form'), answeredAt,
//                               firstAnsweredAt, answerCount, photos,
//                               serialDuplicates; reviewedAt / reviewedByUid /
//                               reviewedByName once a super admin has dealt
//                               with it (cleared by the next answer)
//   receiptChecks/{orderId}/answers/{requestId}  every answer as sent
//   receiptCheckFolders/{year}  the Drive folder of the ticket photos

export const RECEIPT_TARGETS = ['undelivered', 'serials', 'both']
export const RECEIPT_ANSWERS = ['received', 'not_received']
// Keep in sync with src/data/receiptChecks.js
export const RECEIPT_LIMITS = { message: 1000, note: 300, photos: 6, answers: 30 }
// Callable payloads are capped at 10 MB and base64 adds ~33%
export const MAX_RECEIPT_PHOTO_BYTES = 7 * 1024 * 1024
export const MAX_RECEIPT_ORDERS = 5000
export const RECEIPT_FOLDER_NAME = 'CK Party Night 領票確認'
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const JOB_ID_PATTERN = /^[A-Za-z0-9]{1,40}$/
const SECRET_PATTERN = /^[A-Za-z0-9_-]{32}$/

const invalid = (message) => new HttpsError('invalid-argument', message)
const text = (value) => (typeof value === 'string' ? value.trim() : '')

export const ticketCount = (order) => orderStacks(order).reduce((sum, stack) => sum + stack.count, 0)
export const recordedSerialCount = (order) => serialsOf(order).reduce((sum, group) => sum + group.serials.length, 0)

// Why an order is asked, or '' when it is not: not collected, or collected
// with fewer ticket numbers recorded than it has tickets. 路宣 orders left
// no email, and invalid ones cannot be collected.
export function receiptReason(order) {
  if (!order || order.streetSale === true || isInvalidOrder(order) || !buyerAddressOf(order)) return ''
  if (ticketCount(order) === 0) return ''
  if (order.delivered !== true) return 'undelivered'
  return recordedSerialCount(order) < ticketCount(order) ? 'serials' : ''
}

export function needsReceiptCheck(order, target) {
  const reason = receiptReason(order)
  if (!reason) return false
  return target === 'both' || target === reason
}

export function readReceiptTarget(value) {
  if (!RECEIPT_TARGETS.includes(value)) throw invalid('請選擇要寄給哪些訂單')
  return value
}

// The admin's own filters, as for bulk notices; whether an order is collected
// is the target's to decide
export function readReceiptFilters(data) {
  return { ...readRecipientFilters(data, 'custom'), delivered: 'any' }
}

/* ---------- the link ---------- */

export const newSecret = () => randomBytes(24).toString('base64url')
export const receiptKey = (orderId, secret) => `${orderId}.${secret}`

// { orderId, secret } from a link's key, or null when it is not one
export function parseReceiptKey(value) {
  const key = typeof value === 'string' ? value.trim() : ''
  const dot = key.indexOf('.')
  if (dot < 0) return null
  const orderId = key.slice(0, dot)
  const secret = key.slice(dot + 1)
  if (!ORDER_ID_PATTERN.test(orderId) || !SECRET_PATTERN.test(secret)) return null
  return { orderId, secret }
}

const sameSecret = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b))

const EXPIRED = '這個連結已失效；如有疑問，請來信 ckhssc@gl.ck.tp.edu.tw'

// The order and its check for a link's key; throws for anything else, with
// the same message whether the order or the secret was wrong
async function openLink(value) {
  const parsed = parseReceiptKey(value)
  if (!parsed) throw new HttpsError('not-found', EXPIRED)
  const [tokenSnap, checkSnap, orderSnap] = await db.getAll(
    db.doc(`receiptCheckTokens/${parsed.orderId}`),
    db.doc(`receiptChecks/${parsed.orderId}`),
    db.doc(`orders/${parsed.orderId}`)
  )
  if (!tokenSnap.exists || !sameSecret(tokenSnap.data().secret, parsed.secret) || !checkSnap.exists) {
    throw new HttpsError('not-found', EXPIRED)
  }
  // cancelled or purged since
  if (!orderSnap.exists) throw new HttpsError('failed-precondition', '這筆訂單已不存在；如有疑問，請來信 ckhssc@gl.ck.tp.edu.tw')
  return { orderId: parsed.orderId, order: orderSnap.data(), check: checkSnap.data(), checkRef: checkSnap.ref }
}

// 王小明 → 王○明: the page names whose order it is without spelling it out
// to whoever the email was forwarded to
export function maskName(name) {
  const chars = [...text(name)]
  if (chars.length <= 1) return chars.join('')
  if (chars.length === 2) return `${chars[0]}○`
  return `${chars[0]}${'○'.repeat(chars.length - 2)}${chars.at(-1)}`
}

const iso = (value) => (value instanceof Timestamp ? value.toDate().toISOString() : null)

// What /receipt/:key shows: never the numbers staff recorded, so an answer is
// the buyer's own reading of their tickets
export function publicView(orderId, order, check) {
  const items = (Array.isArray(order.items) ? order.items : [])
    .filter((item) => Number(item?.quantity) > 0)
    .map((item) => ({ name: String(item.name || ''), quantity: Number(item.quantity) }))
  return {
    orderId,
    customerName: maskName(order.customerName),
    items,
    stacks: orderStacks(order),
    reason: check.reason || receiptReason(order) || 'serials',
    answer: check.answer ? {
      status: check.answer,
      serials: Array.isArray(check.answerSerials) ? check.answerSerials : [],
      note: check.answerNote || '',
      photoCount: Array.isArray(check.photos) ? check.photos.length : 0,
      answeredAt: iso(check.answeredAt)
    } : null,
    photosLeft: Math.max(0, RECEIPT_LIMITS.photos - (Array.isArray(check.photos) ? check.photos.length : 0))
  }
}

/* ---------- sending ---------- */

// orderId -> reason of the orders a send goes to
async function collectOrders(target, filters, skipAnswered) {
  const answered = new Set()
  if (skipAnswered) {
    const snapshot = await db.collection('receiptChecks').where('answerCount', '>', 0).select().get()
    snapshot.docs.forEach((doc) => answered.add(doc.id))
  }
  const query = db.collection('orders').orderBy(FieldPath.documentId()).limit(300)
  const found = new Map()
  let skipped = 0
  let cursor
  while (true) {
    const snapshot = await (cursor ? query.startAfter(cursor) : query).get()
    if (snapshot.empty) break
    for (const doc of snapshot.docs) {
      const order = doc.data()
      if (!needsReceiptCheck(order, target) || !matchesRecipientFilters(order, filters)) continue
      if (answered.has(doc.id)) {
        skipped += 1
        continue
      }
      found.set(doc.id, receiptReason(order))
    }
    if (found.size > MAX_RECEIPT_ORDERS) {
      throw new HttpsError('resource-exhausted', `一次最多寄 ${MAX_RECEIPT_ORDERS} 筆訂單，請縮小篩選條件後分批寄送`)
    }
    cursor = snapshot.docs.at(-1)
    if (snapshot.size < 300) break
  }
  return { found, skipped }
}

const jobRef = (data) => {
  const id = String(data?.jobId || '')
  if (!JOB_ID_PATTERN.test(id)) throw invalid('寄送紀錄無效，請重新整理頁面後再試')
  return db.doc(`receiptCheckJobs/${id}`)
}

export function readReceiptMessage(data) {
  const message = text(data?.message)
  if (message.length > RECEIPT_LIMITS.message) throw invalid(`補充說明最多 ${RECEIPT_LIMITS.message} 字`)
  return message
}

// Freezes the orders and the message; nothing is sent until
// sendReceiptCheck, after the super admin has seen the count
export const prepareReceiptCheck = functions.region(REGION).runWith({ timeoutSeconds: 120 })
  .https.onCall(async (data, context) => {
    await assertRole(context, 'super_admin')
    const target = readReceiptTarget(data?.target)
    const filters = readReceiptFilters(data)
    const message = readReceiptMessage(data)
    const skipAnswered = data?.skipAnswered !== false
    const { found, skipped } = await collectOrders(target, filters, skipAnswered)
    const counts = { undelivered: 0, serials: 0 }
    found.forEach((reason) => { counts[reason] += 1 })
    if (!found.size) return { status: 'empty', jobId: null, total: 0, counts, skippedAnswered: skipped }

    const profile = (await db.doc(`users/${context.auth.uid}`).get()).data() || {}
    const ref = db.collection('receiptCheckJobs').doc()
    await ref.create({
      target, filters, message, skipAnswered,
      orderIds: [...found.keys()], total: found.size, counts, skippedAnswered: skipped,
      status: 'ready', createdBy: context.auth.uid, createdByName: staffName(profile, context),
      createdAt: FieldValue.serverTimestamp()
    })
    return { status: 'ready', jobId: ref.id, total: found.size, counts, skippedAnswered: skipped }
  })

export const receiptMailId = (jobId, orderId) => `receiptCheck_${jobId}_${orderId}`

// One order's email, in one transaction with its link and its check: the
// link is made the first time and kept after. A retry finds the mail queued
// and changes nothing.
export async function queueReceiptMail(job, jobId, orderId, actorUid) {
  const tokenRef = db.doc(`receiptCheckTokens/${orderId}`)
  const checkRef = db.doc(`receiptChecks/${orderId}`)
  const orderRef = db.doc(`orders/${orderId}`)
  const mailId = receiptMailId(jobId, orderId)
  return db.runTransaction(async (tx) => {
    const [tokenSnap, checkSnap, orderSnap] = await tx.getAll(tokenRef, checkRef, orderRef)
    // cancelled or purged since it was prepared
    if (!orderSnap.exists) return 'skipped'
    const order = orderSnap.data()
    const email = buyerAddressOf(order)
    if (!email) return 'skipped'
    const secret = tokenSnap.exists && SECRET_PATTERN.test(tokenSnap.data().secret || '') ? tokenSnap.data().secret : newSecret()
    // collected and every number recorded since: still asked, as it was
    // picked; the check names why it was picked
    const reason = receiptReason(order) || (order.delivered === true ? 'serials' : 'undelivered')
    const result = await enqueueReceiptCheck(mailId, {
      kind: 'receiptCheck', receiptCheckId: orderId, receiptCheckJobId: jobId,
      key: receiptKey(orderId, secret), reason, message: job.message || '',
      recipientCount: 1, buyerCount: 1, createdBy: actorUid
    }, { tx })
    if (!result.created) return 'existing'
    if (!tokenSnap.exists || tokenSnap.data().secret !== secret) {
      tx.set(tokenRef, { secret, createdAt: FieldValue.serverTimestamp() })
    }
    tx.set(checkRef, {
      orderId,
      customerName: String(order.customerName || ''),
      customerEmail: email,
      school: String(order.school || ''),
      reason,
      stacks: orderStacks(order),
      lastJobId: jobId,
      emailJobId: mailId,
      emailStatus: 'queued',
      queuedAt: FieldValue.serverTimestamp(),
      ...(checkSnap.exists ? {} : { createdAt: FieldValue.serverTimestamp(), sentCount: 0, answerCount: 0 })
    }, { merge: true })
    return 'queued'
  })
}

async function inParallel(items, limit, run) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]
      await run(item)
    }
  }))
}

// How the send's emails are doing, counted by the mail queue
export async function receiptProgress(ref) {
  const snap = await ref.get()
  if (!snap.exists) throw new HttpsError('not-found', '找不到這次寄送紀錄')
  const job = snap.data()
  const mails = db.collection('mailQueue').where('receiptCheckJobId', '==', ref.id)
  const count = async (status) => (await mails.where('status', '==', status).count().get()).data().count
  const [queued, accepted, failed, skipped, uncertain] = await Promise.all([
    mails.count().get().then((result) => result.data().count),
    count('accepted'), count('failed'), count('skipped'), count('uncertain')
  ])
  const total = job.total || 0
  const pendingCount = Math.max(0, queued - accepted - failed - skipped - uncertain)
  const pendingEnqueueCount = Math.max(0, total - queued - (job.skippedOrders || 0))
  const status = job.status === 'ready' && !queued ? 'ready'
    : uncertain ? 'uncertain'
      : pendingCount || pendingEnqueueCount ? (accepted ? 'partial' : 'queued')
        : failed || skipped ? 'failed' : 'done'
  return {
    jobId: ref.id, status, total, sentCount: accepted, acceptedCount: accepted,
    failedCount: failed + skipped, uncertainCount: uncertain, pendingCount, pendingEnqueueCount,
    counts: job.counts || {}
  }
}

// Retry with the same jobId after an interruption: mail already queued is
// never queued again
export const sendReceiptCheck = functions.region(REGION).runWith({ timeoutSeconds: 540 })
  .https.onCall(async (data, context) => {
    await assertRole(context, 'super_admin')
    const ref = jobRef(data)
    const snap = await ref.get()
    if (!snap.exists) throw new HttpsError('not-found', '找不到這次寄送紀錄')
    const job = snap.data()
    let skippedOrders = 0
    await inParallel(job.orderIds || [], 10, async (orderId) => {
      if (await queueReceiptMail(job, ref.id, orderId, context.auth.uid) === 'skipped') skippedOrders += 1
    })
    await ref.update({
      status: 'queued', skippedOrders, queuedAt: FieldValue.serverTimestamp(), queuedBy: context.auth.uid
    })
    return receiptProgress(ref)
  })

export const getReceiptCheckStatus = functions.region(REGION).https.onCall(async (data, context) => {
  await assertRole(context, 'super_admin')
  return receiptProgress(jobRef(data))
})

/* ---------- the buyer's answer, without signing in ---------- */

export const getReceiptCheck = functions.region(REGION).https.onCall(async (data) => {
  const { orderId, order, check } = await openLink(data?.key)
  return publicView(orderId, order, check)
})

// { key, requestId, answer, serials: [{ stack, serials }], note, photos:
// [{ name, contentType, data (base64) }], source }, checked against the
// order; the photos come back decoded
export function readReceiptAnswer(data, order) {
  if (!isValidRequestId(data?.requestId)) throw invalid('回覆請求無效，請重新整理後再試')
  const answer = data?.answer
  if (!RECEIPT_ANSWERS.includes(answer)) throw invalid('請選擇是否已經領到票')
  const source = data?.source === 'link' ? 'link' : 'form'
  const note = text(data?.note)
  if (note.length > RECEIPT_LIMITS.note) throw invalid(`備註最多 ${RECEIPT_LIMITS.note} 字`)

  const files = Array.isArray(data?.photos) ? data.photos : []
  if (answer !== 'received' && files.length) throw invalid('還沒領到票時不需要上傳照片')
  if (files.length > RECEIPT_LIMITS.photos) throw invalid(`照片最多 ${RECEIPT_LIMITS.photos} 張`)
  const photos = files.map((file) => {
    const contentType = String(file?.contentType || '')
    if (!PHOTO_TYPES.includes(contentType)) throw invalid('照片只接受 JPG、PNG 或 WEBP 圖片')
    const type = FILE_TYPES[contentType]
    const content = Buffer.from(typeof file?.data === 'string' ? file.data : '', 'base64')
    if (content.length < 12 || !type.matches(content)) throw invalid('無法讀取照片，請重新選擇')
    return { name: fileSafe(file?.name || '').slice(0, 100) || `ticket.${type.ext}`, contentType, ext: type.ext, content }
  })
  if (photos.reduce((total, photo) => total + photo.content.length, 0) > MAX_RECEIPT_PHOTO_BYTES) {
    throw invalid('照片合計最多 7 MB')
  }

  let serials = []
  if (answer === 'received' && data?.serials !== undefined && data?.serials !== null) {
    serials = serialsInput(data.serials, order) || []
  }
  return { requestId: data.requestId, answer, source, note, photos, serials }
}

export const receiptPhotoName = (orderId, photo, index, dateKey) =>
  [dateKey, fileSafe(orderId), `${index + 1}.${photo.ext}`].join('_')

const folderRef = (year) => db.doc(`receiptCheckFolders/${year}`)

export const submitReceiptCheck = functions.region(REGION)
  .runWith({ secrets: NO_SECRETS, memory: '512MB', timeoutSeconds: 120 })
  .https.onCall(async (data) => {
    const { orderId, order, check, checkRef } = await openLink(data?.key)
    const input = readReceiptAnswer(data, order)
    const answerRef = checkRef.collection('answers').doc(input.requestId)

    // the same answer was saved already (its response was lost)
    if ((await answerRef.get()).exists) return publicView(orderId, order, (await checkRef.get()).data())
    if ((check.answerCount || 0) >= RECEIPT_LIMITS.answers) {
      throw new HttpsError('resource-exhausted', '這筆訂單已回覆多次；如需更正，請來信 ckhssc@gl.ck.tp.edu.tw')
    }
    const have = Array.isArray(check.photos) ? check.photos.length : 0
    if (have + input.photos.length > RECEIPT_LIMITS.photos) {
      throw invalid(`每筆訂單最多 ${RECEIPT_LIMITS.photos} 張照片，目前還能再傳 ${Math.max(0, RECEIPT_LIMITS.photos - have)} 張`)
    }

    let photos = []
    if (input.photos.length) {
      const dateKey = getTaiwanDateKey()
      try {
        const folderId = await savedFolder(folderRef(PARTY_YEAR), `${RECEIPT_FOLDER_NAME} ${PARTY_YEAR}`)
        photos = await uploadSharedFiles(folderId, input.photos.map((photo, index) => ({
          ...photo,
          driveName: receiptPhotoName(orderId, photo, have + index, dateKey),
          description: `領票確認：訂單 ${orderId}`
        })), 'receiptChecks')
      } catch (error) {
        console.error('[submitReceiptCheck] Drive upload failed:', error)
        if (error.status === 404) await folderRef(PARTY_YEAR).delete().catch(() => {})
        throw new HttpsError('unavailable', '照片上傳失敗；可以先不附照片送出，或稍後再試')
      }
    }

    // other orders the numbers are already recorded on, for staff to look at
    const duplicates = input.serials.length
      ? await serialDuplicates({ get: (query) => query.get() }, input.serials, orderId).catch((error) => {
        console.error('[submitReceiptCheck] duplicate lookup failed:', error)
        return []
      })
      : []

    try {
      const saved = await db.runTransaction(async (tx) => {
        const [current, existing] = await tx.getAll(checkRef, answerRef)
        if (existing.exists) return { repeat: true, check: current.data() }
        const now = Timestamp.now()
        const before = current.data() || {}
        const patch = {
          answer: input.answer,
          answerSerials: input.answer === 'received' ? input.serials : [],
          answerNote: input.note,
          answerSource: input.source,
          answeredAt: now,
          answerCount: FieldValue.increment(1),
          serialDuplicates: duplicates,
          reviewedAt: FieldValue.delete(),
          reviewedByUid: FieldValue.delete(),
          reviewedByName: FieldValue.delete(),
          ...(before.firstAnsweredAt ? {} : { firstAnsweredAt: now }),
          ...(photos.length ? { photos: FieldValue.arrayUnion(...photos.map((photo) => ({ ...photo, uploadedAt: now }))) } : {})
        }
        tx.update(checkRef, patch)
        tx.create(answerRef, {
          answer: input.answer, serials: patch.answerSerials, note: input.note, source: input.source,
          photoIds: photos.map((photo) => photo.fileId), at: now
        })
        return { repeat: false }
      })
      if (saved.repeat) await trashFiles(photos, 'receiptChecks')
    } catch (error) {
      await trashFiles(photos, 'receiptChecks')
      if (error.code === ALREADY_EXISTS) return publicView(orderId, order, (await checkRef.get()).data())
      console.error('[submitReceiptCheck] save failed:', error)
      throw new HttpsError('internal', '回覆失敗，請稍後再試')
    }
    return publicView(orderId, order, (await checkRef.get()).data())
  })
