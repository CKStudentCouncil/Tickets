import * as functions from 'firebase-functions/v1'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { createHash, randomBytes } from 'node:crypto'

import { db, HttpsError, assertRole, getRoleRank } from './common.js'
import {
  MAX_GUEST_TICKETS,
  MAX_INVITE_NOTE,
  MAX_SIGNUP_IMPORT_ROWS,
  MAX_SIGNUP_NOTE,
  MAX_SIGNUP_TITLE,
  REGION,
  ROLE_RANK
} from './constants.js'
import { getBuyerAccount } from './orders.js'
import { generateOrderId, isValidRequestId } from './orderValidation.js'
import { wasPurged } from './orderPurge.js'
import { getTaiwanDateKey } from './time.js'

// 公關票: free tickets for guests. Super admins keep a list of officers
// (幹部), each with a quota of tickets; an officer gives them out on
// /officer, by name and email or as a one-time invite link that the guest
// opens, signs in and claims. Super admins may also send one directly,
// outside any quota. Each ticket is an NT$0 order with `complimentary:
// true`, so its email (an invitation, see mailQueue.js), ticket QR code and
// check-in work as for any order. It takes nothing from the ticket types'
// stock and, without stockCounted, gives nothing back when deleted.
//
//   officers/{email}                { email, name, quota, used, createdAt }:
//                                   name and quota are written by super
//                                   admins (firestore.rules), `used` only
//                                   here: tickets the officer sent plus
//                                   those held by their open invites
//   officerInvites/{inviteId}       an invite link; the random id is the
//                                   secret in the link. { officerEmail,
//                                   officerName, officerSince, quantity,
//                                   status: 'open' | 'claimed', createdAt }
//                                   and, once claimed, orderId, claimedByUid,
//                                   claimedAt. Revoking an open one deletes it.
//                                   A super admin's link (council: true) has
//                                   no officer and takes no quota.
//   officerInviteNotes/{inviteId}   { note, officerEmail, createdAt }: what
//                                   the link is for, kept apart because
//                                   whoever holds the link reads the invite
//                                   (and later owns the order); only its
//                                   officer and super admins read it
//   invitationRequests/{requestId}  { kind, createdByUid, orderId | inviteId }:
//                                   the same caller retrying the same kind of
//                                   call gets the same ticket or link back
//
// Tickets and links record `officerSince`, the officer entry's createdAt:
// an officer taken off the list and added again starts a new entry with
// nothing used, so what the old one gave out neither works (open links) nor
// counts against it (revokes, deleted tickets).
//   officerReleases/{orderId}       marks a deleted officer ticket whose
//                                   tickets went back to the quota
//
// 登記連結 (sign-up links): a super admin makes one link for a group; each
// person opens it, signs in and signs up with their name; super admins
// approve or reject each sign-up and then send the approved ones their
// ticket, in the council's name and outside any quota.
//   guestSignupLinks/{linkId}       { title, quantity (tickets per person),
//                                   open, createdByUid, createdAt }; the random
//                                   id is the secret in the link, and whoever
//                                   holds it reads it (title included)
//   guestSignupLinks/{linkId}/signups/{uid}
//                                   { linkId, uid, name, email, note, status:
//                                   'pending' | 'approved' | 'rejected' |
//                                   'sent', createdAt, updatedAt } and, once
//                                   sent, orderId, sentAt, sentByUid.
//                                   updatedAt changes only with what the
//                                   guest wrote: a review (reviewedAt,
//                                   reviewedByUid, reviewedUpdatedAt) and a
//                                   send must name the updatedAt the super
//                                   admin saw. A sign-up whose ticket was
//                                   deleted goes back to pending with
//                                   deletedOrderId and ticketDeletedAt
//
// 匯入表單回覆 (imported lists): a super admin uploads the replies of a form
// (a Google Form's Excel, read in the browser) as a list shaped like a
// sign-up link, so its review and sending are the same; nobody signs up on
// it. The list has source: 'import' and open: false; each reply is a sign-up
// keyed by its email (importSignupId), so the next export of the same form
// adds the new replies and updates the changed ones. Its fields are the
// form's: { linkId, name, email, phone, cohort (屆數), note, attending
// (true, false or null when not asked), respondedAt, imported: true, status,
// createdAt, updatedAt, importedByUid }, and no uid: its ticket goes to the
// form's email and no account owns the order. `form` keeps what the sheet
// said, since a super admin may correct name, email, phone, cohort and note
// (updateImportedSignup, with editedAt / editedByUid) and a later import
// keeps those corrections. A reply of "not coming" is rejected; one that
// changes goes back to review if it was approved; a sent one is never changed.
//
// Every document here is written only by these functions, except the
// officers' name and quota, a sign-up link's `open`, a sign-up's review
// (pending, approved or rejected) and deleting a rejected sign-up, which
// super admins do (firestore.rules).

// 公關票 order ids start with this instead of a school code
export const GUEST_ORDER_PREFIX = 'PR'
// in the school field, so the admin order list and the report tell them apart
export const GUEST_SCHOOL = '公關票'
const GUEST_TICKET_ID = 'guest'
const ORDER_ID_ATTEMPTS = 3
// The random id in an invite or sign-up link (newInviteId). Keep in sync
// with LINK_ID_PATTERN in src/data/guests.js
export const LINK_ID_PATTERN = /^[A-Za-z0-9_-]{24}$/
const EMAIL_PATTERN = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/

class OrderIdTaken extends Error {}

const cleanString = (value, maxLength) => String(value ?? '').trim().slice(0, maxLength)

const officerRef = (email) => db.doc(`officers/${email}`)
const inviteRef = (id) => db.doc(`officerInvites/${id}`)
const requestRef = (id) => db.doc(`invitationRequests/${id}`)
const releaseRef = (orderId) => db.doc(`officerReleases/${orderId}`)
const noteRef = (inviteId) => db.doc(`officerInviteNotes/${inviteId}`)
const signupLinkRef = (id) => db.doc(`guestSignupLinks/${id}`)
const signupRef = (linkId, uid) => db.doc(`guestSignupLinks/${linkId}/signups/${uid}`)
// Firebase Auth uids: never a path separator
const UID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

export const newInviteId = () => randomBytes(18).toString('base64url')

// The officer entry a ticket or link was given out under still exists
export const isSameOfficer = (officerSnap, since) =>
  officerSnap.exists && Boolean(since) && officerSnap.data().createdAt?.isEqual?.(since) === true

// An earlier call with this requestId, or null. It must be the same caller
// making the same kind of call: a request id is only a retry key.
function replayed(request, kind, uid) {
  if (!request.exists) return null
  const data = request.data()
  if (data.kind !== kind || data.createdByUid !== uid) {
    throw new HttpsError('invalid-argument', '寄送請求無效，請重新整理後再試')
  }
  return data
}

// Tickets in a 公關票 order
export const ticketCountOf = (order) =>
  (Array.isArray(order?.items) ? order.items : []).reduce((sum, item) => sum + (Number(item?.quantity) || 0), 0)

function checkRequestId(data) {
  if (!isValidRequestId(data?.requestId)) {
    throw new HttpsError('invalid-argument', '寄送請求無效，請重新整理後再試')
  }
  return data.requestId
}

export function sanitizeQuantity(data) {
  const quantity = Number(data?.quantity ?? 1)
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > MAX_GUEST_TICKETS) {
    throw new HttpsError('invalid-argument', `張數必須是 1 到 ${MAX_GUEST_TICKETS} 的整數`)
  }
  return quantity
}

function sanitizeName(data) {
  const name = cleanString(data?.name, 50)
  if (!name) throw new HttpsError('invalid-argument', '請填寫姓名')
  return name
}

// A send by name and email: { requestId, quantity, guest: { name, email } }
export function sanitizeGuestInput(data) {
  const requestId = checkRequestId(data)
  const quantity = sanitizeQuantity(data)
  const email = cleanString(data?.email, 254).toLowerCase()
  const name = sanitizeName(data)
  if (!EMAIL_PATTERN.test(email)) throw new HttpsError('invalid-argument', 'Email 格式不正確')

  return { requestId, quantity, guest: { name, email } }
}

// { requestId, quantity, note, council }: `council` is a super admin's link
export function sanitizeInviteInput(data) {
  return {
    requestId: checkRequestId(data),
    quantity: sanitizeQuantity(data),
    note: cleanString(data?.note, MAX_INVITE_NOTE),
    council: data?.council === true
  }
}

// An invite or sign-up link's id, checked before any read: anything else is
// a link that does not exist
function linkIdOf(value, message) {
  const id = String(value ?? '')
  if (!LINK_ID_PATTERN.test(id)) throw new HttpsError('not-found', message)
  return id
}

export const sanitizeInviteId = (data) => linkIdOf(data?.inviteId, '這個邀請連結無效或已失效')

export function sanitizeClaimInput(data) {
  return { inviteId: sanitizeInviteId(data), name: sanitizeName(data) }
}

// { requestId, title, quantity }: `quantity` is each person's tickets
export function sanitizeSignupLinkInput(data) {
  const requestId = checkRequestId(data)
  const quantity = sanitizeQuantity(data)
  const title = cleanString(data?.title, MAX_SIGNUP_TITLE)
  if (!title) throw new HttpsError('invalid-argument', '請填寫連結名稱')
  return { requestId, title, quantity }
}

export const sanitizeLinkId = (data) => linkIdOf(data?.linkId, '這個登記連結無效或已失效')

// A guest's sign-up: { linkId, name, note }
export function sanitizeSignupInput(data) {
  return { linkId: sanitizeLinkId(data), name: sanitizeName(data), note: cleanString(data?.note, MAX_SIGNUP_NOTE) }
}

// The sign-up a super admin sends: { linkId, uid, updatedAt, allowDuplicate }.
// `updatedAt` (milliseconds) is that of the sign-up their page showed, so one
// changed since is not sent unseen; `allowDuplicate` as for sendOfficerTicket.
export function sanitizeSignupSend(data) {
  const linkId = sanitizeLinkId(data)
  const uid = String(data?.uid ?? '')
  if (!UID_PATTERN.test(uid)) throw new HttpsError('not-found', '找不到這筆登記')
  const updatedAt = Number(data?.updatedAt)
  if (!Number.isSafeInteger(updatedAt) || updatedAt <= 0) {
    throw new HttpsError('invalid-argument', '寄送請求無效，請重新整理後再試')
  }
  return { linkId, uid, updatedAt, allowDuplicate: data?.allowDuplicate === true }
}

/* ---------- 匯入表單回覆 ---------- */

// An imported reply's sign-up id: its email's, so the next export of the
// same form finds it. Never a Firebase uid (those have no "-"), and within
// UID_PATTERN, so it is sent like any sign-up.
export const importSignupId = (email) => `form-${createHash('sha256').update(email).digest('base64url').slice(0, 24)}`

// One reply as the page read it from the sheet: { line (its row there),
// name, email, phone, cohort, note, attending, respondedAt (ms) }
export function sanitizeImportRow(row, index) {
  const line = Number.isSafeInteger(row?.line) && row.line > 0 ? row.line : null
  const where = line ? `第 ${line} 列` : `第 ${index + 1} 筆回覆`
  const name = cleanString(row?.name, 50)
  const email = cleanString(row?.email, 254).toLowerCase()
  if (!name) throw new HttpsError('invalid-argument', `${where}沒有姓名`)
  if (!EMAIL_PATTERN.test(email)) throw new HttpsError('invalid-argument', `${where}的 Email 格式不正確`)
  const respondedAt = Number(row?.respondedAt)
  return {
    line,
    name,
    email,
    phone: cleanString(row?.phone, 20),
    cohort: cleanString(row?.cohort, 10),
    note: cleanString(row?.note, MAX_SIGNUP_NOTE),
    attending: typeof row?.attending === 'boolean' ? row.attending : null,
    respondedAt: Number.isSafeInteger(respondedAt) && respondedAt > 0 ? respondedAt : null
  }
}

// { requestId, dryRun, linkId, title, quantity, rows }: into the imported
// list `linkId`, or a new one named `title` with `quantity` tickets each.
// `dryRun` only plans (a new list's name may still be untyped); a real
// import needs a requestId, its retry key.
export function sanitizeSignupImport(data) {
  const dryRun = data?.dryRun === true
  const requestId = dryRun ? null : checkRequestId(data)
  const linkId = data?.linkId == null || data.linkId === '' ? null : sanitizeLinkId(data)
  let title = null
  let quantity = null
  if (!linkId) {
    title = cleanString(data?.title, MAX_SIGNUP_TITLE) || null
    if (!title && !dryRun) throw new HttpsError('invalid-argument', '請填寫名單名稱')
    quantity = sanitizeQuantity(data)
  }
  if (!Array.isArray(data?.rows) || data.rows.length === 0) {
    throw new HttpsError('invalid-argument', '檔案中沒有可匯入的回覆')
  }
  if (data.rows.length > MAX_SIGNUP_IMPORT_ROWS) {
    throw new HttpsError('invalid-argument', `一次最多匯入 ${MAX_SIGNUP_IMPORT_ROWS} 筆回覆，請分批匯入`)
  }
  return { requestId, dryRun, linkId, title, quantity, rows: data.rows.map(sanitizeImportRow) }
}

// what a reply says; a change to any of these is a changed reply
const ANSWER_FIELDS = ['name', 'phone', 'cohort', 'note', 'attending']
// what a super admin may correct on an imported reply (updateImportedSignup)
export const EDITABLE_FIELDS = ['name', 'email', 'phone', 'cohort', 'note']
const millisOf = (value) => (typeof value?.toMillis === 'function' ? value.toMillis() : Number.isFinite(value) ? value : null)
// What the sheet said when the reply was last imported: `form`, apart from
// the fields a super admin may since have corrected
const formOf = (signup) => signup.form || signup
const answersDiffer = (signup, row) => ANSWER_FIELDS.some((field) => (formOf(signup)[field] ?? null) !== (row[field] ?? null))

// The status a changed reply takes: "not coming" is rejected; coming after
// all goes back to review, as does one already approved (it was approved as
// it read then); otherwise the review stands
function statusAfterChange(signup, row) {
  if (row.attending === false) return 'rejected'
  if (formOf(signup).attending === false || signup.status === 'approved') return 'pending'
  return signup.status
}

// What importing `rows` (sanitized, in the sheet's order) into a list whose
// sign-ups are `existing` (Map id → data) does, as one entry per row:
// { index, id, action, status }. Of one email's replies the latest counts
// (by respondedAt, then the later row); the others are 'duplicate'. Actions:
// 'add', 'update' (with the status it takes), 'same', 'sent' (its ticket
// went out: never changed), 'sentChanged' (sent, though the reply changed
// since), 'stale' (older than the one already in: an earlier export).
export function planSignupImport(existing, rows) {
  const latest = new Map()
  rows.forEach((row, index) => {
    const kept = latest.get(row.email)
    if (kept === undefined || (row.respondedAt ?? 0) >= (rows[kept].respondedAt ?? 0)) latest.set(row.email, index)
  })

  return rows.map((row, index) => {
    const id = importSignupId(row.email)
    if (latest.get(row.email) !== index) return { index, id, action: 'duplicate' }
    const signup = existing.get(id)
    if (!signup) return { index, id, action: 'add', status: row.attending === false ? 'rejected' : 'pending' }

    const changed = answersDiffer(signup, row)
    const before = millisOf(signup.respondedAt)
    const older = before !== null && row.respondedAt !== null && row.respondedAt < before
    if (signup.status === 'sent') return { index, id, action: changed && !older ? 'sentChanged' : 'sent', status: 'sent' }
    if (!changed) return { index, id, action: 'same', status: signup.status }
    if (older) return { index, id, action: 'stale', status: signup.status }
    return { index, id, action: 'update', status: statusAfterChange(signup, row) }
  })
}

// { add, update, same, sent, sentChanged, stale, duplicate, rejected }: how
// many replies each action took; `rejected` counts the added or updated
// ones the import itself rejected ("not coming")
export function importCountsOf(plan) {
  const counts = { add: 0, update: 0, same: 0, sent: 0, sentChanged: 0, stale: 0, duplicate: 0, rejected: 0 }
  for (const entry of plan) {
    counts[entry.action]++
    if ((entry.action === 'add' || entry.action === 'update') && entry.status === 'rejected') counts.rejected++
  }
  return counts
}

const formAnswersOf = (row) => ({
  name: row.name,
  email: row.email,
  phone: row.phone,
  cohort: row.cohort,
  note: row.note,
  attending: row.attending
})

// A new reply's fields: as the sheet says, and kept as `form`
export const importedFieldsOf = (row) => ({
  ...formAnswersOf(row),
  respondedAt: row.respondedAt === null ? null : Timestamp.fromMillis(row.respondedAt),
  form: formAnswersOf(row)
})

// A changed reply's fields: the new answers, except where a super admin
// corrected a field (it differs from what the sheet said before), which
// keeps their correction; `form` becomes what the sheet says now
export function updatedFieldsOf(signup, row) {
  const before = formOf(signup)
  const fields = importedFieldsOf(row)
  for (const field of EDITABLE_FIELDS) {
    if ((signup[field] ?? '') !== (before[field] ?? '')) fields[field] = signup[field]
  }
  return fields
}

// The order of a 公關票, shaped like a checkout's (orders.js) so every
// order view, export and the sales report read it as one. `officer` is who
// gave it out ({ email, name, since }), null when a super admin sent it
// directly. `signupLinkId` and `signupId` are the sign-up a guest came
// through; `guest.phone` an imported reply's.
export function guestOrderOf({
  guest,
  quantity,
  userId,
  invitedByUid,
  ticketCode,
  officer = null,
  inviteId = null,
  signupLinkId = null,
  signupId = null
}) {
  return {
    customerName: guest.name,
    customerEmail: guest.email,
    customerPhone: guest.phone || '',
    school: GUEST_SCHOOL,
    class: '',
    number: '',
    office: '',
    items: [{ id: GUEST_TICKET_ID, ticketTypeId: GUEST_TICKET_ID, name: '公關票', price: 0, quantity }],
    originalTotal: 0,
    finalTotal: 0,
    complimentary: true,
    officerEmail: officer?.email || null,
    officerName: officer?.name || null,
    officerSince: officer?.since || null,
    inviteId,
    ...(signupLinkId ? { signupLinkId, signupId } : {}),
    // whoever claimed an invite reads it under 已購門票, as a buyer would
    userId,
    invitedByUid,
    ticketCode,
    delivered: false,
    // nothing to pay, so it never shows up as owing
    paid: true,
    emailStatus: 'pending',
    createdAt: FieldValue.serverTimestamp()
  }
}

// Tickets an officer may still give out
export const remainingOf = (officer) => Math.max(0, (Number(officer?.quota) || 0) - (Number(officer?.used) || 0))

function assertQuota(officer, quantity) {
  const remaining = remainingOf(officer)
  if (quantity > remaining) {
    throw new HttpsError('failed-precondition', remaining > 0 ? `額度只剩 ${remaining} 張` : '額度已用完')
  }
}

// The signed-in officer: { uid, email, name }
async function getOfficer(context) {
  const account = getBuyerAccount(context)
  const snap = await officerRef(account.email).get()
  if (!snap.exists) throw new HttpsError('permission-denied', '你不在幹部名單中')
  return { ...account, name: String(snap.data().name || '') }
}

// Runs `create(orderRef, tx)` with a fresh order id, retrying the rare id
// that is already taken. `create` returns what the call answers.
async function withNewOrder(label, create) {
  const dateKey = getTaiwanDateKey()
  for (let attempt = 1; ; attempt++) {
    const orderRef = db.doc(`orders/${generateOrderId(GUEST_ORDER_PREFIX, dateKey)}`)
    try {
      return await db.runTransaction(async (tx) => {
        if ((await tx.get(orderRef)).exists) throw new OrderIdTaken()
        return create(orderRef, tx)
      })
    } catch (error) {
      if (error instanceof OrderIdTaken && attempt < ORDER_ID_ATTEMPTS) continue
      if (error instanceof HttpsError) throw error
      console.error(`[${label}] unexpected error:`, error)
      throw new HttpsError('internal', '寄送失敗，請稍後再試')
    }
  }
}

const newTicketCode = () => randomBytes(9).toString('base64url')

// Unless the caller already said yes: an email that already has a 公關票 is
// refused with already-exists and details { duplicate: true }, so the page
// can ask first. Read in the transaction, so a ticket made meanwhile counts.
async function refuseDuplicate(tx, email) {
  const earlier = await tx.get(
    db.collection('orders').where('customerEmail', '==', email).where('complimentary', '==', true).limit(1)
  )
  if (!earlier.empty) throw new HttpsError('already-exists', '這個 Email 已經收過公關票', { duplicate: true })
}

// Super admins send a ticket by name and email, outside any quota. A
// retried call with the same requestId returns the same order.
export const sendGuestInvitation = functions
  .region(REGION)
  .https.onCall(async (data, context) => {
    await assertRole(context, 'super_admin')
    const { requestId, quantity, guest } = sanitizeGuestInput(data)

    return withNewOrder('sendGuestInvitation', async (orderRef, tx) => {
      // the same send was already saved (e.g. the response was lost)
      const earlier = replayed(await tx.get(requestRef(requestId)), 'direct', context.auth.uid)
      if (earlier) return { id: earlier.orderId }

      tx.create(orderRef, guestOrderOf({
        guest,
        quantity,
        userId: null,
        invitedByUid: context.auth.uid,
        ticketCode: newTicketCode()
      }))
      tx.create(requestRef(requestId), {
        kind: 'direct',
        orderId: orderRef.id,
        createdByUid: context.auth.uid,
        createdAt: FieldValue.serverTimestamp()
      })
      return { id: orderRef.id }
    })
  })

// An officer sends a ticket by name and email from their quota. Unless
// `allowDuplicate`, an email that already has a 公關票 is refused
// (refuseDuplicate).
export const sendOfficerTicket = functions
  .region(REGION)
  .https.onCall(async (data, context) => {
    const officer = await getOfficer(context)
    const { requestId, quantity, guest } = sanitizeGuestInput(data)
    const allowDuplicate = data?.allowDuplicate === true

    return withNewOrder('sendOfficerTicket', async (orderRef, tx) => {
      const [request, officerSnap] = await tx.getAll(requestRef(requestId), officerRef(officer.email))
      const earlier = replayed(request, 'officer', officer.uid)
      if (earlier) return { id: earlier.orderId }
      if (!officerSnap.exists) throw new HttpsError('permission-denied', '你不在幹部名單中')
      assertQuota(officerSnap.data(), quantity)
      if (!allowDuplicate) await refuseDuplicate(tx, guest.email)

      tx.create(orderRef, guestOrderOf({
        guest,
        quantity,
        userId: null,
        invitedByUid: officer.uid,
        ticketCode: newTicketCode(),
        officer: { email: officer.email, name: officerSnap.data().name || officer.name, since: officerSnap.data().createdAt }
      }))
      tx.create(requestRef(requestId), {
        kind: 'officer',
        orderId: orderRef.id,
        createdByUid: officer.uid,
        createdAt: FieldValue.serverTimestamp()
      })
      tx.update(officerRef(officer.email), { used: FieldValue.increment(quantity) })
      return { id: orderRef.id }
    })
  })

// An officer makes a one-time invite link for `quantity` tickets; they come
// off the quota now and go back if the link is revoked before it is used.
// With `council`, a super admin makes one in the council's name, outside any
// quota. An optional `note` says who it is for.
export const createOfficerInvite = functions
  .region(REGION)
  .https.onCall(async (data, context) => {
    const { requestId, quantity, note, council } = sanitizeInviteInput(data)
    let officer = null
    if (council) await assertRole(context, 'super_admin')
    else officer = await getOfficer(context)
    const uid = context.auth.uid
    const kind = council ? 'council-invite' : 'invite'
    const ref = inviteRef(newInviteId())

    try {
      return await db.runTransaction(async (tx) => {
        const [request, officerSnap] = await tx.getAll(requestRef(requestId), ...(officer ? [officerRef(officer.email)] : []))
        const earlier = replayed(request, kind, uid)
        if (earlier) return { id: earlier.inviteId }
        if (officer) {
          if (!officerSnap.exists) throw new HttpsError('permission-denied', '你不在幹部名單中')
          assertQuota(officerSnap.data(), quantity)
        }

        tx.create(ref, {
          officerEmail: officer?.email || null,
          officerName: officer ? officerSnap.data().name || officer.name : null,
          officerSince: officer ? officerSnap.data().createdAt : null,
          council,
          quantity,
          status: 'open',
          createdByUid: uid,
          createdAt: FieldValue.serverTimestamp()
        })
        if (note) {
          tx.create(noteRef(ref.id), {
            note,
            officerEmail: officer?.email || null,
            createdAt: FieldValue.serverTimestamp()
          })
        }
        tx.create(requestRef(requestId), {
          kind,
          inviteId: ref.id,
          createdByUid: uid,
          createdAt: FieldValue.serverTimestamp()
        })
        if (officer) tx.update(officerRef(officer.email), { used: FieldValue.increment(quantity) })
        return { id: ref.id }
      })
    } catch (error) {
      if (error instanceof HttpsError) throw error
      console.error('[createOfficerInvite] unexpected error:', error)
      throw new HttpsError('internal', '產生連結失敗，請稍後再試')
    }
  })

// The officer who made it, or a super admin, revokes an unclaimed link; its
// tickets go back to the quota, and its note goes with it. Revoking one
// already gone is a no-op.
export const revokeOfficerInvite = functions
  .region(REGION)
  .https.onCall(async (data, context) => {
    const account = getBuyerAccount(context)
    const inviteId = sanitizeInviteId(data)
    const ref = inviteRef(inviteId)
    const isSuperAdmin = (await getRoleRank(account.uid)) >= ROLE_RANK.super_admin

    try {
      return await db.runTransaction(async (tx) => {
        const invite = await tx.get(ref)
        if (!invite.exists) return { revoked: false }
        const { status, officerEmail, officerSince, quantity } = invite.data()
        // a council link has no officer: only super admins revoke it
        if ((!officerEmail || officerEmail !== account.email) && !isSuperAdmin) {
          throw new HttpsError('permission-denied', '權限不足')
        }
        if (status !== 'open') throw new HttpsError('failed-precondition', '這個連結已經被領取，無法撤銷')

        const officer = officerEmail ? await tx.get(officerRef(officerEmail)) : null
        tx.delete(ref)
        tx.delete(noteRef(inviteId))
        if (officer && isSameOfficer(officer, officerSince)) {
          tx.update(officer.ref, { used: Math.max(0, (Number(officer.data().used) || 0) - quantity) })
        }
        return { revoked: true }
      })
    } catch (error) {
      if (error instanceof HttpsError) throw error
      console.error('[revokeOfficerInvite] unexpected error:', error)
      throw new HttpsError('internal', '撤銷失敗，請稍後再試')
    }
  })

// A guest opens the link, signs in and claims it: the ticket goes to their
// account email and they own the order. Claiming again from the same
// account returns the same ticket.
export const claimOfficerInvite = functions
  .region(REGION)
  .https.onCall(async (data, context) => {
    const account = getBuyerAccount(context)
    const { inviteId, name } = sanitizeClaimInput(data)
    const ref = inviteRef(inviteId)

    return withNewOrder('claimOfficerInvite', async (orderRef, tx) => {
      const invite = await tx.get(ref)
      if (!invite.exists) throw new HttpsError('not-found', '這個邀請連結無效或已失效')
      const { status, council, officerEmail, officerName, officerSince, quantity, orderId, claimedByUid } = invite.data()

      if (status === 'claimed') {
        if (claimedByUid === account.uid) return { id: orderId }
        throw new HttpsError('failed-precondition', '這個邀請連結已經被領取')
      }
      // an officer taken off the list (even if added again): their links no
      // longer work
      if (council !== true && !(officerEmail && isSameOfficer(await tx.get(officerRef(officerEmail)), officerSince))) {
        throw new HttpsError('not-found', '這個邀請連結無效或已失效')
      }

      tx.create(orderRef, guestOrderOf({
        guest: { name, email: account.email },
        quantity,
        userId: account.uid,
        invitedByUid: invite.data().createdByUid || null,
        ticketCode: newTicketCode(),
        officer: council === true ? null : { email: officerEmail, name: officerName, since: officerSince },
        inviteId
      }))
      tx.update(ref, {
        status: 'claimed',
        orderId: orderRef.id,
        claimedByUid: account.uid,
        claimedAt: FieldValue.serverTimestamp()
      })
      return { id: orderRef.id }
    })
  })

// A super admin makes a sign-up link for a group: `title` names it (whoever
// signs up sees it) and `quantity` is each person's tickets. It starts open.
// A retried call with the same requestId returns the same link.
export const createGuestSignupLink = functions
  .region(REGION)
  .https.onCall(async (data, context) => {
    await assertRole(context, 'super_admin')
    const { requestId, title, quantity } = sanitizeSignupLinkInput(data)
    const uid = context.auth.uid
    const ref = signupLinkRef(newInviteId())

    try {
      return await db.runTransaction(async (tx) => {
        const earlier = replayed(await tx.get(requestRef(requestId)), 'signup-link', uid)
        if (earlier) return { id: earlier.linkId }

        tx.create(ref, { title, quantity, open: true, createdByUid: uid, createdAt: FieldValue.serverTimestamp() })
        tx.create(requestRef(requestId), {
          kind: 'signup-link',
          linkId: ref.id,
          createdByUid: uid,
          createdAt: FieldValue.serverTimestamp()
        })
        return { id: ref.id }
      })
    } catch (error) {
      if (error instanceof HttpsError) throw error
      console.error('[createGuestSignupLink] unexpected error:', error)
      throw new HttpsError('internal', '產生連結失敗，請稍後再試')
    }
  })

// A guest opens a sign-up link, signs in and signs up with their name and
// an optional note for the review; the ticket will go to their account
// email. They may change it while it waits for review and the link is open;
// once reviewed it stays as it is.
export const submitGuestSignup = functions
  .region(REGION)
  .https.onCall(async (data, context) => {
    const account = getBuyerAccount(context)
    const { linkId, name, note } = sanitizeSignupInput(data)
    const ref = signupRef(linkId, account.uid)

    try {
      return await db.runTransaction(async (tx) => {
        const [link, signup] = await tx.getAll(signupLinkRef(linkId), ref)
        if (!link.exists) throw new HttpsError('not-found', '這個登記連結無效或已失效')
        if (signup.exists && signup.data().status !== 'pending') {
          throw new HttpsError('failed-precondition', '你的登記已經審核過，無法再修改')
        }
        // an imported list (匯入表單回覆) takes no sign-ups, open or not
        if (link.data().open !== true || link.data().source === 'import') {
          throw new HttpsError('failed-precondition', '這個連結已經停止登記')
        }

        const fields = { name, email: account.email, note, updatedAt: FieldValue.serverTimestamp() }
        if (signup.exists) tx.update(ref, fields)
        else tx.create(ref, { linkId, uid: account.uid, ...fields, status: 'pending', createdAt: FieldValue.serverTimestamp() })
        return { status: 'pending' }
      })
    } catch (error) {
      if (error instanceof HttpsError) throw error
      console.error('[submitGuestSignup] unexpected error:', error)
      throw new HttpsError('internal', '登記失敗，請稍後再試')
    }
  })

// A super admin uploads a form's replies (匯入表單回覆) into an imported
// list: `linkId`, or a new one made with `title` and `quantity`. Each reply
// is added, updated or left as planSignupImport says, in one transaction
// with the list and a systemLogs entry. With `dryRun` nothing is written and
// the plan comes back for the page to show first. Returns { linkId, title,
// quantity, counts, plan }; a retried call with the same requestId returns
// the first one's answer.
export const importGuestSignups = functions
  .region(REGION)
  .https.onCall(async (data, context) => {
    await assertRole(context, 'super_admin')
    const input = sanitizeSignupImport(data)
    const uid = context.auth.uid
    const linkRef = input.linkId ? signupLinkRef(input.linkId) : signupLinkRef(newInviteId())

    try {
      return await db.runTransaction(async (tx) => {
        if (input.requestId) {
          const earlier = replayed(await tx.get(requestRef(input.requestId)), 'signup-import', uid)
          if (earlier) return earlier.result
        }

        let title = input.title
        let quantity = input.quantity
        const existing = new Map()
        if (input.linkId) {
          const link = await tx.get(linkRef)
          if (!link.exists) throw new HttpsError('not-found', '找不到這份名單，請重新整理')
          if (link.data().source !== 'import') {
            throw new HttpsError('failed-precondition', '只能匯入到表單匯入的名單，不能匯入到登記連結')
          }
          ;({ title, quantity } = link.data())
          const signups = await tx.get(linkRef.collection('signups'))
          signups.docs.forEach((doc) => existing.set(doc.id, doc.data()))
        }

        const plan = planSignupImport(existing, input.rows)
        const counts = importCountsOf(plan)
        const result = {
          // a dry run for a new list makes none
          linkId: input.dryRun && !input.linkId ? null : linkRef.id,
          title,
          quantity,
          counts,
          plan: plan.map(({ index, action, status }) => ({ index, action, status: status || null }))
        }
        if (input.dryRun) return result

        if (!input.linkId) {
          tx.create(linkRef, {
            title,
            quantity,
            open: false,
            source: 'import',
            createdByUid: uid,
            createdAt: FieldValue.serverTimestamp()
          })
        }
        for (const { index, id, action, status } of plan) {
          const row = input.rows[index]
          const ref = linkRef.collection('signups').doc(id)
          if (action === 'add') {
            tx.create(ref, {
              linkId: linkRef.id,
              ...importedFieldsOf(row),
              imported: true,
              status,
              importedByUid: uid,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp()
            })
          } else if (action === 'update') {
            tx.update(ref, { ...updatedFieldsOf(existing.get(id), row), status, importedByUid: uid, updatedAt: FieldValue.serverTimestamp() })
          }
        }
        tx.create(requestRef(input.requestId), {
          kind: 'signup-import',
          linkId: linkRef.id,
          result,
          createdByUid: uid,
          createdAt: FieldValue.serverTimestamp()
        })
        tx.create(db.collection('systemLogs').doc(), {
          type: 'guests.import',
          linkId: linkRef.id,
          title,
          created: !input.linkId,
          counts,
          actorUid: uid,
          occurredAt: FieldValue.serverTimestamp()
        })
        return result
      })
    } catch (error) {
      if (error instanceof HttpsError) throw error
      console.error('[importGuestSignups] unexpected error:', error)
      throw new HttpsError('internal', '匯入失敗，請稍後再試')
    }
  })

// A super admin's correction of an imported reply: { linkId, uid (the
// sign-up's id), updatedAt (ms, as the page showed it), name, email, phone,
// cohort, note }
export function sanitizeSignupEdit(data) {
  const { linkId, uid, updatedAt } = sanitizeSignupSend(data)
  const name = sanitizeName(data)
  const email = cleanString(data?.email, 254).toLowerCase()
  if (!EMAIL_PATTERN.test(email)) throw new HttpsError('invalid-argument', 'Email 格式不正確')
  return {
    linkId,
    uid,
    updatedAt,
    fields: {
      name,
      email,
      phone: cleanString(data?.phone, 20),
      cohort: cleanString(data?.cohort, 10),
      note: cleanString(data?.note, MAX_SIGNUP_NOTE)
    }
  }
}

// A super admin corrects an imported reply before its ticket goes out (a
// typo in the email, a name): the fields change and so does updatedAt, as a
// guest's own change would, so a page still showing the old one neither
// reviews nor sends it unseen. The review stands. Later imports of the same
// form keep each corrected field (updatedFieldsOf). Another reply in the list
// with that email is refused; a sent one is changed on its order instead.
// Returns { changed, updatedAt (ms, when changed) }.
export const updateImportedSignup = functions
  .region(REGION)
  .https.onCall(async (data, context) => {
    await assertRole(context, 'super_admin')
    const { linkId, uid, updatedAt, fields } = sanitizeSignupEdit(data)
    const ref = signupRef(linkId, uid)

    try {
      return await db.runTransaction(async (tx) => {
        const signup = await tx.get(ref)
        if (!signup.exists) throw new HttpsError('not-found', '找不到這筆登記')
        const current = signup.data()
        if (current.imported !== true) throw new HttpsError('failed-precondition', '只能修改匯入的表單回覆')
        if (current.status === 'sent') throw new HttpsError('failed-precondition', '公關票已經寄出，請到訂單頁修改')
        // already so: nothing to write (also a retry of a save that went through)
        if (EDITABLE_FIELDS.every((field) => (current[field] ?? '') === fields[field])) return { changed: false }
        if (current.updatedAt?.toMillis?.() !== updatedAt) {
          throw new HttpsError('failed-precondition', '登記資料已經變更，請重新整理後再修改')
        }

        if (fields.email !== current.email) {
          const taken = await tx.get(ref.parent.where('email', '==', fields.email).limit(2))
          const other = taken.docs.find((doc) => doc.id !== ref.id)
          if (other) throw new HttpsError('already-exists', `名單裡已經有這個 Email（${other.data().name || '未填姓名'}）`)
        }

        // set here rather than by the server, so the page learns it
        const now = Timestamp.now()
        tx.update(ref, { ...fields, updatedAt: now, editedAt: now, editedByUid: context.auth.uid })
        return { changed: true, updatedAt: now.toMillis() }
      })
    } catch (error) {
      if (error instanceof HttpsError) throw error
      console.error('[updateImportedSignup] unexpected error:', error)
      throw new HttpsError('internal', '儲存失敗，請稍後再試')
    }
  })

// A super admin sends an approved sign-up its ticket, in the council's name
// and outside any quota: the order goes to the guest's name and account
// email, they own it (已購門票), and the sign-up is marked sent. An imported
// reply's goes to the form's email and phone, owned by no account. Sending
// one already sent returns the same ticket, so a lost response is safe to
// retry. It must be the sign-up the super admin confirmed (`updatedAt`), and
// an email that already has a 公關票 waits for `allowDuplicate`.
export const sendGuestSignupTicket = functions
  .region(REGION)
  .https.onCall(async (data, context) => {
    await assertRole(context, 'super_admin')
    const { linkId, uid, updatedAt, allowDuplicate } = sanitizeSignupSend(data)
    const ref = signupRef(linkId, uid)

    return withNewOrder('sendGuestSignupTicket', async (orderRef, tx) => {
      const [link, signup] = await tx.getAll(signupLinkRef(linkId), ref)
      if (!signup.exists) throw new HttpsError('not-found', '找不到這筆登記')
      const { status, orderId, name, email, imported, phone } = signup.data()
      if (status === 'sent') return { id: orderId }
      if (status !== 'approved') throw new HttpsError('failed-precondition', '只能寄給已核准的登記')
      if (!link.exists) throw new HttpsError('not-found', '這個登記連結無效或已失效')
      // the guest changed it (while it was back in review) after the page loaded
      if (signup.data().updatedAt?.toMillis?.() !== updatedAt) {
        throw new HttpsError('failed-precondition', '登記資料已經變更，請重新整理後再確認')
      }
      if (!allowDuplicate) await refuseDuplicate(tx, email)

      tx.create(orderRef, guestOrderOf({
        guest: { name, email, phone: imported === true ? phone : '' },
        quantity: link.data().quantity,
        // an imported reply has no account: the invitation is its ticket
        userId: imported === true ? null : uid,
        invitedByUid: context.auth.uid,
        ticketCode: newTicketCode(),
        signupLinkId: linkId,
        signupId: uid
      }))
      tx.update(ref, {
        status: 'sent',
        orderId: orderRef.id,
        sentAt: FieldValue.serverTimestamp(),
        sentByUid: context.auth.uid
      })
      return { id: orderRef.id }
    })
  })

// When an admin deletes a sign-up's ticket, the sign-up goes back to review
// (pending, with deletedOrderId), to be approved and sent again or rejected:
// a guest whose ticket was taken back is not sent another unasked. Tickets
// that went out with a purge (清除所有訂單) leave their sign-ups as sent, so
// a past party's sign-ups do not all come back for review.
export const reopenGuestSignup = functions
  .region(REGION)
  .runWith({ failurePolicy: true }) // retried on failure; a repeat finds the sign-up no longer sent with this order
  .firestore.document('orders/{orderId}')
  .onDelete(async (snap, context) => {
    const order = snap.data()
    const { orderId } = context.params
    // the sign-up's id; tickets sent before signupId was kept name it by userId
    const signupId = typeof order.signupId === 'string' ? order.signupId : order.userId
    if (order.complimentary !== true || typeof order.signupLinkId !== 'string' || typeof signupId !== 'string') return
    if (!LINK_ID_PATTERN.test(order.signupLinkId) || !UID_PATTERN.test(signupId)) return
    if (await wasPurged(orderId, order)) return

    const ref = signupRef(order.signupLinkId, signupId)
    await db.runTransaction(async (tx) => {
      const signup = await tx.get(ref)
      // deleted meanwhile, already reopened, or sent again with another order
      if (!signup.exists || signup.data().status !== 'sent' || signup.data().orderId !== orderId) return
      tx.update(ref, {
        status: 'pending',
        orderId: FieldValue.delete(),
        sentAt: FieldValue.delete(),
        sentByUid: FieldValue.delete(),
        deletedOrderId: orderId,
        ticketDeletedAt: FieldValue.serverTimestamp()
      })
    })
  })

// When an officer's ticket is deleted (by an admin or purgeOrders), its
// tickets go back to that officer's quota, once (not to a later entry for
// the same email).
export const releaseOfficerQuota = functions
  .region(REGION)
  .runWith({ failurePolicy: true }) // retried on failure; its marker makes it a no-op once done
  .firestore.document('orders/{orderId}')
  .onDelete(async (snap, context) => {
    const order = snap.data()
    if (order.complimentary !== true || typeof order.officerEmail !== 'string' || !order.officerEmail) return

    const marker = releaseRef(context.params.orderId)
    const officer = officerRef(order.officerEmail)
    await db.runTransaction(async (tx) => {
      const [released, officerSnap] = await tx.getAll(marker, officer)
      if (released.exists) return
      if (isSameOfficer(officerSnap, order.officerSince)) {
        tx.update(officer, { used: Math.max(0, (Number(officerSnap.data().used) || 0) - ticketCountOf(order)) })
      }
      tx.create(marker, { officerEmail: order.officerEmail, createdAt: FieldValue.serverTimestamp() })
    })
  })
