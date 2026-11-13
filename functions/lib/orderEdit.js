import * as functions from 'firebase-functions/v1'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'

import { db, HttpsError } from './common.js'
import { REGION, ROLE_RANK, SCHOOL_CODES } from './constants.js'
import { staffName } from './orderActions.js'
import { stockReleaseOf } from './orders.js'
import { ORDER_ID_PATTERN, cleanBirthday, getBuyerKey, getPersonKey, isCampusSchool, nameKeyOf } from './orderValidation.js'

// 編輯購票資訊 (super admins): the details the buyer typed at checkout, as
// sanitizeOrderInput keeps them, when the buyer got one wrong. The account
// email is not among them (it is the account's own, and the buyer's
// allowance, buyer type and school account checks hang on it), nor are the
// tickets or the money. Keep in sync with ORDER_DETAIL_FIELDS in
// src/utils/orderDetails.js
export const ORDER_DETAIL_FIELDS = ['customerName', 'customerPhone', 'customerBirthday', 'school', 'class', 'number', 'office']
export const ORDER_EDIT_NOTE_MAX = 500
const MAX_LENGTH = { customerName: 50, customerPhone: 30, customerBirthday: 20, school: 30, class: 20, number: 10, office: 30 }
// how many other accounts' orders one order lists under its name and
// birthday, as createOrder (SAME_PERSON_LIMIT)
const SAME_PERSON_LIMIT = 20

const text = (value, max) => String(value ?? '').trim().slice(0, max)

// what the order holds of each field, '' for none
export function orderDetailsOf(order) {
  return Object.fromEntries(ORDER_DETAIL_FIELDS.map((field) => [field, typeof order?.[field] === 'string' ? order[field] : '']))
}

// 公關票 and 路宣 keep their school (公關票 / 路宣, which tell them apart in
// every list) and have no class, seat or office; only their name, phone and
// birthday may change
export function hasFixedSchool(order) {
  return order?.complimentary === true || order?.streetSale === true
}

// The details `input` asks for, checked like a checkout's
// (sanitizeOrderInput), as the order's whole set of ORDER_DETAIL_FIELDS.
// Fields the order cannot have are kept as they are, or emptied.
export function cleanOrderDetails(input, order, now = new Date()) {
  if (!input || typeof input !== 'object') throw new HttpsError('invalid-argument', '請提供購票資訊')
  const current = orderDetailsOf(order)
  const next = Object.fromEntries(ORDER_DETAIL_FIELDS.map((field) => [field, text(input[field], MAX_LENGTH[field])]))
  const special = hasFixedSchool(order)

  // 路宣 orders were sold without buyer details, so theirs may stay empty
  if (!nameKeyOf(next.customerName) && !(order?.streetSale === true && !next.customerName)) {
    throw new HttpsError('invalid-argument', '請填寫姓名')
  }
  if (!next.customerPhone && !special) throw new HttpsError('invalid-argument', '請填寫電話')

  if (next.customerBirthday) {
    const birthday = cleanBirthday(next.customerBirthday, now)
    if (!birthday) throw new HttpsError('invalid-argument', '生日格式不正確（民國年/月/日，例如 095/08/17）')
    next.customerBirthday = birthday
  } else if (current.customerBirthday && !special) {
    // 一人一帳號 and the ID check at the door need it
    throw new HttpsError('invalid-argument', '請填寫生日（民國年/月/日，例如 095/08/17）')
  }

  if (special) {
    next.school = current.school
    next.class = current.class
    next.number = current.number
    next.office = current.office
  } else {
    if (!Object.hasOwn(SCHOOL_CODES, next.school)) throw new HttpsError('invalid-argument', '請選擇學校或身分')
    // only students give class / seat number, only teachers an office
    if (!isCampusSchool(next.school)) {
      next.class = ''
      next.number = ''
    }
    if (next.school !== '建中老師') next.office = ''
  }
  return next
}

// { field: [before, after] } of the fields that differ
export function detailChanges(before, after) {
  return Object.fromEntries(
    ORDER_DETAIL_FIELDS.filter((field) => before[field] !== after[field]).map((field) => [field, [before[field], after[field]]])
  )
}

function cleanNote(value) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', '備註格式錯誤')
  const note = value.trim()
  if (note.length > ORDER_EDIT_NOTE_MAX) throw new HttpsError('invalid-argument', `備註最多 ${ORDER_EDIT_NOTE_MAX} 字`)
  return note
}

// { orderId, details, expected, note? }: `details` the new values of
// ORDER_DETAIL_FIELDS, `expected` the ones the screen showed, so two
// people editing at once do not overwrite each other (the error's details
// have what the order holds now). A new name or birthday moves the order's
// tickets to that person in personPurchases (一人一帳號) and links it to the
// other accounts' orders under them instead (samePersonOrderIds). Each edit
// is kept in the order's history with what it was before.
export const updateOrderDetails = functions.region(REGION).https.onCall(async (data, context) => {
  if (!context.auth?.uid) throw new HttpsError('unauthenticated', '請先登入')
  if (typeof data?.orderId !== 'string' || !ORDER_ID_PATTERN.test(data.orderId)) {
    throw new HttpsError('invalid-argument', '訂單編號無效')
  }
  if (!data.expected || typeof data.expected !== 'object') throw new HttpsError('invalid-argument', '請提供目前的購票資訊')
  const note = cleanNote(data.note)
  const orderRef = db.doc(`orders/${data.orderId}`)
  const actorRef = db.doc(`users/${context.auth.uid}`)

  return db.runTransaction(async (tx) => {
    const [actorSnap, orderSnap] = await tx.getAll(actorRef, orderRef)
    const profile = actorSnap.data() || {}
    const rank = Object.hasOwn(ROLE_RANK, profile.role) ? ROLE_RANK[profile.role] : 0
    if (rank < ROLE_RANK.super_admin) throw new HttpsError('permission-denied', '只有總副召可以編輯訂單資料')
    if (!orderSnap.exists) throw new HttpsError('not-found', '找不到訂單（可能已取消或刪除）')

    const order = orderSnap.data()
    const before = orderDetailsOf(order)
    if (ORDER_DETAIL_FIELDS.some((field) => text(data.expected[field], 200) !== before[field])) {
      throw new HttpsError('failed-precondition', '購票資訊已被其他人修改，請重新確認', before)
    }
    const after = cleanOrderDetails(data.details, order)
    const changes = detailChanges(before, after)
    if (!Object.keys(changes).length) return { changed: false, details: before }

    // 一人一帳號 (createOrder): the person is the name and birthday. 公關票
    // and 路宣 orders were never counted under one
    const oldKey = typeof order.personKey === 'string' ? order.personKey : ''
    const newKey = hasFixedSchool(order) ? oldKey : getPersonKey(after.customerName, after.customerBirthday)
    const movePerson = newKey !== oldKey
    const buyerKey = order.customerEmail ? getBuyerKey(order.customerEmail) : ''

    // all reads before the writes: the orders this one was linked to (some
    // may be gone), and the other accounts' orders under the new person
    let oldLinked = []
    let newLinked = []
    if (movePerson) {
      const linkedIds = Array.isArray(order.samePersonOrderIds)
        ? [...new Set(order.samePersonOrderIds.filter((id) => typeof id === 'string' && ORDER_ID_PATTERN.test(id) && id !== data.orderId))]
        : []
      oldLinked = linkedIds.length ? (await tx.getAll(...linkedIds.map((id) => db.doc(`orders/${id}`)))).filter((snap) => snap.exists) : []
      newLinked = newKey
        ? (await tx.get(db.collection('orders').where('personKey', '==', newKey).limit(SAME_PERSON_LIMIT + 1))).docs
          .filter((snap) => snap.id !== data.orderId && getBuyerKey(snap.data().customerEmail) !== buyerKey)
          .slice(0, SAME_PERSON_LIMIT)
        : []
    }

    const updatedAt = Timestamp.now()
    const actorName = staffName(profile, context)
    const patch = {
      ...Object.fromEntries(Object.entries(changes).map(([field, [, value]]) => [field, value])),
      detailsUpdatedAt: updatedAt,
      detailsUpdatedByName: actorName,
      detailsUpdatedByUid: context.auth.uid
    }

    if (movePerson) {
      patch.personKey = newKey || FieldValue.delete()
      patch.samePersonOrderIds = newLinked.length ? newLinked.map((snap) => snap.id) : FieldValue.delete()
      oldLinked.forEach((snap) => tx.update(snap.ref, { samePersonOrderIds: FieldValue.arrayRemove(data.orderId) }))
      newLinked.forEach((snap) => tx.update(snap.ref, { samePersonOrderIds: FieldValue.arrayUnion(data.orderId) }))

      // the tickets this order holds move from the old person to the new
      // one, so releaseOrderStock gives them back where they are counted
      const release = buyerKey ? stockReleaseOf(order) : null
      if (release) {
        const move = (key, sign) => tx.set(db.doc(`personPurchases/${key}`), {
          accounts: { [buyerKey]: Object.fromEntries([...release.quantities].map(([id, n]) => [id, FieldValue.increment(sign * n)])) },
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true })
        if (oldKey) move(oldKey, -1)
        if (newKey) move(newKey, 1)
      }
    }

    tx.update(orderRef, patch)
    tx.create(orderRef.collection('history').doc(), {
      action: 'details',
      previousDetails: Object.fromEntries(Object.entries(changes).map(([field, [value]]) => [field, value])),
      details: Object.fromEntries(Object.entries(changes).map(([field, [, value]]) => [field, value])),
      ...(note ? { note } : {}),
      actorUid: context.auth.uid,
      actorName,
      occurredAt: updatedAt
    })

    return {
      changed: true,
      details: after,
      changedFields: Object.keys(changes),
      samePersonOrderIds: movePerson ? newLinked.map((snap) => snap.id) : (order.samePersonOrderIds || []),
      detailsUpdatedAt: updatedAt.toDate().toISOString(),
      detailsUpdatedByName: actorName
    }
  })
})
