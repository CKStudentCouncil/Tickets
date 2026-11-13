// 學生 / 社會人士 on orders, for staff only. createOrder sets order.buyerType
// from the account email (a school account, edu.tw, is 學生) and marks items
// whose type is sold to students first with checkId. Orders made before that
// carry none and show nothing.
import { BUYER_TYPES, BUYER_TYPE_LABELS, ELIGIBLE_IDENTITIES } from '../data/ticketTypes.js'
import { HOME_SCHOOL, accountSchoolOf, isSchoolAccount } from '../data/schools.js'

// why a buyer signed the 學生身分切結書 (order.studentDeclaration.reason),
// as StudentDeclarationDialog.vue offers them
export const STUDENT_DECLARATION_REASONS = {
  school_no_edu: '學校未提供 .edu.tw 電子信箱',
  email_disabled: '信箱尚未開通或無法正常收信',
  freshman: '應屆錄取生/轉學生尚無校園信箱',
  other: '其他原因'
}

// 學生（切結）: no school account; signed the 學生身分切結書 instead
export function getBuyerTypeLabel(order) {
  const label = BUYER_TYPE_LABELS[order?.buyerType] || ''
  return label && order.studentDeclared === true ? `${label}（切結）` : label
}

// What door staff check when the tickets are collected, or null when nothing
// needs checking. `campus`: bought by a 建國中學 or 友校 student with their
// school account (本校學生 types such as 一售票, and 建中及友校 ones, can only
// be bought this way), so check their student ID; its 學號 is matched by the
// camera. `student`: a school account bought a type sold to students first,
// so check the student ID (or 酷課雲); 社會人士 need no check.
export function getIdCheck(order) {
  if (order?.school && accountSchoolOf(order.customerEmail) === order.school) {
    return { student: true, campus: true }
  }
  const items = Array.isArray(order?.items) ? order.items : []
  if (!items.some((item) => item?.checkId)) return null
  return { student: order.buyerType === BUYER_TYPES.STUDENT }
}

// 領票須查驗身分證或健保卡 (settings/ticketTypes[].requireIdCard, ticked in
// 票種管理): collecting an order with a ticket of such a type needs staff to
// compare the buyer's ID card or NHI card with the order's name and birthday.
// As the types are set now, so it covers the orders already placed. Same
// rule as functions/lib/studentCards.js
export function requiresIdCard(order, ticketTypes = []) {
  if (!order || order.complimentary || order.streetSale) return false
  const types = new Map(ticketTypes.filter((type) => type?.id).map((type) => [String(type.id), type]))
  return (Array.isArray(order.items) ? order.items : []).some(
    (item) => types.get(String(item?.ticketTypeId || item?.id || ''))?.requireIdCard === true
  )
}

// Collecting needs the buyer's student card when the order has a ticket of a
// 限建中在學學生 type (一售票、早鳥票), as the types are set now. A type since
// removed counts when a 建中 student bought with their school account.
// `ticketTypes`: settings/ticketTypes' list. Same rule as functions/lib/studentCards.js
export function requiresStudentCard(order, ticketTypes = []) {
  if (!order || order.complimentary || order.streetSale) return false
  const types = new Map(ticketTypes.filter((type) => type?.id).map((type) => [String(type.id), type]))
  const campusBuyer = order.school === HOME_SCHOOL && isSchoolAccount(order.customerEmail)
  return (Array.isArray(order.items) ? order.items : []).some((item) => {
    const type = types.get(String(item?.ticketTypeId || item?.id || ''))
    return type ? type.eligibleBuyerIdentity === ELIGIBLE_IDENTITIES.CAMPUS_STUDENTS : campusBuyer
  })
}
