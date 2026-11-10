import { FRIEND_SCHOOLS, SCHOOL_ACCOUNT_DOMAIN } from './schools.js'

// Who may buy a ticket type (settings/ticketTypes[].eligibleBuyerIdentity).
// Keep in sync with functions/lib/constants.js
export const ELIGIBLE_IDENTITIES = {
  CAMPUS_STUDENTS: 'campus_students',
  ALL_USERS: 'all_users',
  // 測試票: only staff (友校幹部 and above) see it on the storefront and
  // may buy it, to try out a sale before it opens
  ADMINS_ONLY: 'admins_only'
}

export function isAdminOnlyType(ticketType) {
  return ticketType?.eligibleBuyerIdentity === ELIGIBLE_IDENTITIES.ADMINS_ONLY
}

// 僅限建中及友校 (settings/ticketTypes[].friendSchoolsOnly): only students of
// 建國中學 and the 友校 may buy it, signed in with their school account and
// ordering as that school. Keep in sync with functions/lib/orderValidation.js
export function isFriendSchoolsOnlyType(ticketType) {
  return ticketType?.friendSchoolsOnly === true
}

// 排斥票種 (settings/ticketTypes[].excludedTicketTypeIds): a buyer who has any
// of these types may not buy this one. One way only: for both ways each type
// lists the other. Keep in sync with functions/lib/orderValidation.js
export function getExcludedTypeIds(ticketType) {
  const ids = Array.isArray(ticketType?.excludedTicketTypeIds) ? ticketType.excludedTicketTypeIds : []
  return [...new Set(ids.map(String))].filter((id) => id !== String(ticketType?.id ?? ''))
}

// The types (from `ticketTypes`) that `ticketType` excludes
export function excludedTypesOf(ticketTypes, ticketType) {
  const ids = getExcludedTypeIds(ticketType)
  return ticketTypes.filter((type) => ids.includes(String(type.id)))
}

// The notice (settings/ticketTypes[].notice) a ticket type starts with in
// 票種管理, and what the product page shows for types saved before notices
// were editable. Same order as ProductPage: 本校學生 wins over 友校
const CAMPUS_NOTICE = `限建中在學學生以 @${SCHOOL_ACCOUNT_DOMAIN} 帳號登入購買，領票時須出示建中學生證`
const FRIEND_SCHOOLS_NOTICE = `限建中及友校（${FRIEND_SCHOOLS.join('、')}）在學學生以學校帳號登入購買，領票時須出示學生證`

export function defaultTicketNotice(ticketType) {
  if (ticketType?.eligibleBuyerIdentity === ELIGIBLE_IDENTITIES.CAMPUS_STUDENTS) return CAMPUS_NOTICE
  if (isFriendSchoolsOnlyType(ticketType)) return FRIEND_SCHOOLS_NOTICE
  return ''
}

// true when the admin hasn't written their own notice
export function isDefaultTicketNotice(notice) {
  return ['', CAMPUS_NOTICE, FRIEND_SCHOOLS_NOTICE].includes((notice || '').trim())
}

// orders.buyerType (staff only): 學生 = signed in with a school account
// (edu.tw), 社會人士 = anything else. Keep in sync with functions/lib/constants.js
export const BUYER_TYPES = { STUDENT: 'student', PUBLIC: 'public' }

export const BUYER_TYPE_LABELS = { student: '學生', public: '社會人士' }
