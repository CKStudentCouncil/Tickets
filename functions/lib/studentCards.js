// 掃描學生證: door staff read the 學號 off a 建中 or 友校 student card and
// find the orders of that student's school account, ck{學號}@gl.ck.tp.edu.tw
// or the 友校 one (STUDENT_ACCOUNT_PREFIXES). Orders with a 限建中在學學生
// type (一售票、早鳥票) need the card as well as the ticket QR code when the
// tickets are collected (orderActions.js).
import * as functions from 'firebase-functions/v1'

import { assertRole, db, HttpsError } from './common.js'
import { cleanBirthday } from './orderValidation.js'
import {
  ELIGIBLE_IDENTITIES,
  FRIEND_SCHOOL_DOMAINS,
  HOME_SCHOOL,
  REGION,
  SCHOOL_ACCOUNT_DOMAIN,
  STUDENT_ACCOUNT_PREFIXES,
  STUDENT_ID_PATTERN
} from './constants.js'

// how many orders one account can have is small; this only bounds the read
const ORDER_LIMIT = 20
// dates one card may be looked up by, and the orders of everyone born on them
const MAX_BIRTHDAYS = 4
const BIRTHDAY_ORDER_LIMIT = 60

export function cleanStudentId(value) {
  if (typeof value !== 'string') return ''
  const id = value.normalize('NFKC').replace(/\s+/g, '')
  return STUDENT_ID_PATTERN.test(id) ? id : ''
}

const accountDomainOf = (school) =>
  school === HOME_SCHOOL ? SCHOOL_ACCOUNT_DOMAIN : Object.hasOwn(FRIEND_SCHOOL_DOMAINS, school) ? FRIEND_SCHOOL_DOMAINS[school] : ''

// the school account of a 學號 at 建中 (the default) or a 友校, or ''
export function studentAccountEmail(studentId, school = HOME_SCHOOL) {
  const id = cleanStudentId(studentId)
  const domain = accountDomainOf(school)
  return id && domain ? `${STUDENT_ACCOUNT_PREFIXES[school]}${id}@${domain}` : ''
}

// 建中 and the 友校, whose student accounts carry the 學號. Keep in sync with
// src/data/schools.js
export const STUDENT_ACCOUNT_SCHOOLS = [HOME_SCHOOL, ...Object.keys(FRIEND_SCHOOL_DOMAINS)]

// whether the 學號 on a student card is that of this school account (建中 or
// a 友校); compared as the pickup screen does (src/utils/pickupChecks.js
// cardMatches)
export function cardMatchesEmail(email, studentId) {
  const address = typeof email === 'string' ? email.trim().toLowerCase() : ''
  return !!cleanStudentId(studentId) && STUDENT_ACCOUNT_SCHOOLS.some((school) => address === studentAccountEmail(studentId, school))
}

// settings/ticketTypes as { id: type }
export function ticketTypeMap(settings) {
  const types = Array.isArray(settings?.types) ? settings.types : []
  return new Map(types.filter((type) => type?.id).map((type) => [String(type.id), type]))
}

// Collecting needs the buyer's student card when the order has a ticket of a
// 限建中在學學生 type, as the ticket types are set now (orders don't store
// it). A type since removed from the settings counts when the order was
// bought by a 建中 student with their school account, as those types are.
// Same rule as requiresStudentCard in src/utils/buyerIdentity.js
// 公關票 and 路宣 paper-ticket orders never have those types.
export function requiresStudentCard(order, ticketTypes) {
  if (order?.complimentary || order?.streetSale) return false
  const items = Array.isArray(order?.items) ? order.items : []
  const campusBuyer = order?.school === HOME_SCHOOL &&
    String(order?.customerEmail || '').trim().toLowerCase().endsWith(`@${SCHOOL_ACCOUNT_DOMAIN}`)
  return items.some((item) => {
    const type = ticketTypes.get(String(item?.ticketTypeId || item?.id || ''))
    return type ? type.eligibleBuyerIdentity === ELIGIBLE_IDENTITIES.CAMPUS_STUDENTS : campusBuyer
  })
}

// 領票須查驗身分證或健保卡 (settings/ticketTypes[].requireIdCard, ticked in
// 票種管理): collecting an order with a ticket of such a type needs staff to
// compare the buyer's ID card or NHI card with the order's name and birthday.
// As the ticket types are set now, like requiresStudentCard, so ticking it
// covers the orders already placed. Same rule as requiresIdCard in
// src/utils/buyerIdentity.js
export function requiresIdCard(order, ticketTypes) {
  if (order?.complimentary || order?.streetSale) return false
  const items = Array.isArray(order?.items) ? order.items : []
  return items.some((item) => ticketTypes.get(String(item?.ticketTypeId || item?.id || ''))?.requireIdCard === true)
}

// What staff need to pick the right order; the order page shows the rest
export function orderSummary(id, order) {
  const createdAt = order.createdAt
  return {
    id,
    customerName: typeof order.customerName === 'string' ? order.customerName : '',
    // tells two buyers with the same name apart
    school: typeof order.school === 'string' ? order.school : '',
    // 民國 yyy/mm/dd, with the name what an ID card or NHI card is matched by
    ...(typeof order.customerBirthday === 'string' && order.customerBirthday ? { customerBirthday: order.customerBirthday } : {}),
    delivered: order.delivered === true,
    paid: order.paid === true,
    items: (Array.isArray(order.items) ? order.items : []).map((item) => ({
      name: typeof item?.name === 'string' ? item.name : '',
      quantity: Number(item?.quantity) || 0
    })),
    createdAt: typeof createdAt?.toDate === 'function' ? createdAt.toDate().toISOString() : null
  }
}

// a buyer's name as typed at the desk: the whole name, as on the order
export const NAME_MAX = 50
export function cleanName(value) {
  if (typeof value !== 'string') return ''
  const name = value.normalize('NFKC').trim().replace(/\s+/g, ' ')
  return name.length >= 1 && name.length <= NAME_MAX ? name : ''
}

// an email as typed at the desk; orders keep it lowercased, guests' as given
export function cleanEmail(value) {
  if (typeof value !== 'string') return ''
  const email = value.normalize('NFKC').trim()
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : ''
}

function summaries(snapshot) {
  return snapshot.docs
    .map((doc) => orderSummary(doc.id, doc.data()))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

// { studentId }: the orders of the 建中 and 友校 accounts with that 學號 (a
// card read at the desk, or a 學號 typed); a 學號 may be at two schools, and
// each order shows its school. { name } / { email }: the orders with exactly
// that buyer name or email, when the buyer has neither QR code nor card at
// hand. { birthdays }: the orders of buyers born on one of up to
// MAX_BIRTHDAYS 民國 dates read off an ID card or NHI card (a 身分證 has its
// date of issue too); the desk keeps those whose name is on the card
// (src/utils/idCardOcr.js)
export async function findOrdersByStudentId(data, context) {
  // managers may open single orders, not search them (firestore.rules); this
  // looks up one account, or one exact name, only
  await assertRole(context, 'manager')
  if (data?.birthdays !== undefined) {
    const birthdays = [...new Set((Array.isArray(data.birthdays) ? data.birthdays : []).map((value) => cleanBirthday(value)).filter(Boolean))]
    if (birthdays.length === 0 || birthdays.length > MAX_BIRTHDAYS) throw new HttpsError('invalid-argument', '生日格式不正確')
    const snapshot = await db.collection('orders').where('customerBirthday', 'in', birthdays).limit(BIRTHDAY_ORDER_LIMIT).get()
    return { birthdays, orders: summaries(snapshot) }
  }
  if (data?.email !== undefined) {
    const email = cleanEmail(data.email)
    if (!email) throw new HttpsError('invalid-argument', 'Email 格式不正確')
    const emails = [...new Set([email.toLowerCase(), email])]
    const snapshot = await db.collection('orders').where('customerEmail', 'in', emails).limit(ORDER_LIMIT).get()
    return { email: email.toLowerCase(), orders: summaries(snapshot) }
  }
  if (data?.name !== undefined) {
    const name = cleanName(data.name)
    if (!name) throw new HttpsError('invalid-argument', '姓名格式不正確')
    const snapshot = await db.collection('orders').where('customerName', '==', name).limit(ORDER_LIMIT).get()
    return { name, orders: summaries(snapshot) }
  }
  const studentId = cleanStudentId(data?.studentId)
  if (!studentId) throw new HttpsError('invalid-argument', '學號格式不正確')

  const emails = STUDENT_ACCOUNT_SCHOOLS.map((school) => studentAccountEmail(studentId, school))
  const snapshot = await db.collection('orders').where('customerEmail', 'in', emails).limit(ORDER_LIMIT).get()
  return { studentId, emails, orders: summaries(snapshot) }
}

export const findStudentOrders = functions.region(REGION).https.onCall(findOrdersByStudentId)
