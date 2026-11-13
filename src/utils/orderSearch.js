import { recordedSerials } from './ticketSerials.js'

function normalizeText(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().trim()
}

function phoneSearch(value) {
  if (!/^[\d+().\s-]+$/.test(value) || !/\d/.test(value)) return ''
  return value.replace(/[+().\s-]/g, '')
}

// `欄位:值` narrows a term to one kind of field, e.g. 班級:205 or 票號:0124
// (a fullwidth colon works too). Each alias maps to what it reads.
const itemNames = (order) => (Array.isArray(order?.items) ? order.items.map((item) => item?.name) : [])
const serialsOf = (order) => recordedSerials(order).flatMap((group) => group.serials)
export const SEARCH_FIELDS = [
  { names: ['姓名', 'name'], label: '姓名', read: (order) => [order?.customerName] },
  { names: ['電話', 'phone', 'tel'], label: '電話', read: (order) => [order?.customerPhone], phone: true },
  { names: ['email', '信箱', 'mail'], label: 'Email', read: (order) => [order?.customerEmail] },
  { names: ['學校', 'school'], label: '學校', read: (order) => [order?.school] },
  { names: ['班級', 'class'], label: '班級', read: (order) => [order?.class] },
  // 座號 12 is not 座號 1
  { names: ['座號', 'number', 'no'], label: '座號', read: (order) => [order?.number], exact: true },
  { names: ['辦公室', 'office'], label: '辦公室', read: (order) => [order?.office] },
  { names: ['票種', 'ticket'], label: '票種', read: itemNames },
  { names: ['票號', 'serial'], label: '票號', read: serialsOf },
  { names: ['訂單', 'id'], label: '訂單編號', read: (order) => [order?.id] },
  {
    names: ['更新者', '工作人員', 'staff'], label: '工作人員',
    read: (order) => [order?.deliveryUpdatedByName, order?.paymentUpdatedByName, order?.promoterName]
  }
]
const FIELD_BY_NAME = new Map(SEARCH_FIELDS.flatMap((field) => field.names.map((name) => [name, field])))

// { fieldTerms: [{ field, value }], plain: 'the rest' } from a normalized search
export function parseOrderSearch(searchText) {
  const fieldTerms = []
  const plain = []
  for (const term of normalizeText(searchText).split(/\s+/).filter(Boolean)) {
    const at = term.indexOf(':')
    const field = at > 0 ? FIELD_BY_NAME.get(term.slice(0, at)) : null
    if (!field) plain.push(term)
    else if (term.length > at + 1) fieldTerms.push({ field, value: term.slice(at + 1) })
  }
  return { fieldTerms, plain: plain.join(' ') }
}

function fieldTermMatches({ field, value }, order) {
  return field.read(order).map(normalizeText).some((text) => {
    if (!text) return false
    if (field.exact) return text === value
    if (field.phone && phoneSearch(value)) return phoneSearch(text).includes(phoneSearch(value))
    return text.includes(value)
  })
}

export function createOrderMatcher(searchText) {
  const { fieldTerms, plain } = parseOrderSearch(searchText)
  const matchesPlain = createPlainMatcher(plain)
  return (order) => fieldTerms.every((term) => fieldTermMatches(term, order)) && matchesPlain(order)
}

function createPlainMatcher(search) {
  const terms = search.split(/\s+/).filter(Boolean)
  const wholePhone = phoneSearch(search)

  return (order) => {
    if (!terms.length) return true
    const nonPhoneFields = [
      order?.id, order?.customerName, order?.customerEmail,
      order?.school, order?.class, order?.number, order?.office,
      order?.deliveryUpdatedByName, order?.paymentUpdatedByName,
      ...(Array.isArray(order?.items) ? order.items.map((item) => item?.name) : []),
      // 紙本票號: the paper tickets handed over, each number on its own
      ...recordedSerials(order).flatMap((group) => group.serials)
    ].map(normalizeText)
    const phoneText = normalizeText(order?.customerPhone)
    const phone = phoneSearch(phoneText)
    const fields = [...nonPhoneFields, phoneText]

    // A wholly numeric/formatted query must match a contiguous phone number.
    // Numeric class/seat terms may still match independently outside the phone.
    if (wholePhone) {
      return phone.includes(wholePhone) || fields.some((field) => field.includes(search)) ||
        terms.every((term) => nonPhoneFields.some((field) => field.includes(term)))
    }
    return terms.every((term) => fields.some((field) => field.includes(term)) ||
      (phoneSearch(term) && phone.includes(phoneSearch(term))))
  }
}

// 確認信 choices of the admin filter, each a set of order.emailStatus values
export const EMAIL_STATUS_GROUPS = {
  failed: ['failed'],
  pending: ['pending', 'queued', 'sending', 'retry'],
  uncertain: ['uncertain'],
  accepted: ['accepted', 'sent']
}

const TAIPEI_DAY = /^\d{4}-\d{2}-\d{2}$/
const dayStart = (day) => (TAIPEI_DAY.test(day || '') ? Date.parse(`${day}T00:00:00+08:00`) : null)

function createdAtMillis(order) {
  const value = order?.createdAt
  if (!value) return null
  if (typeof value.toMillis === 'function') return value.toMillis()
  if (typeof value.toDate === 'function') return value.toDate().getTime()
  const time = new Date(value).getTime()
  return Number.isNaN(time) ? null : time
}

// The admin order filters, each left out when empty:
//   paid / delivered  true | false
//   school            a school name ('all' for any)
//   emailStatus       a key of EMAIL_STATUS_GROUPS ('all' for any)
//   ticketTypes       [ticketTypeId]: has any of them
//   buyer             'student' (school account) | 'declared' (切結) | 'public'
//   kind              'regular' | 'complimentary' (公關票) | 'street' (路宣)
//   serials           'with' | 'without' 紙本票號 recorded
//   dateFrom / dateTo 'YYYY-MM-DD', bought on or after / on or before (Taipei)
export function createOrderFilter(criteria = {}) {
  const tests = []
  if (typeof criteria.paid === 'boolean') tests.push((order) => Boolean(order.paid) === criteria.paid)
  if (typeof criteria.delivered === 'boolean') tests.push((order) => Boolean(order.delivered) === criteria.delivered)
  if (criteria.school && criteria.school !== 'all') tests.push((order) => order.school === criteria.school)
  const statuses = EMAIL_STATUS_GROUPS[criteria.emailStatus]
  if (statuses) tests.push((order) => statuses.includes(order.emailStatus))
  const types = new Set(criteria.ticketTypes || [])
  if (types.size) {
    tests.push((order) => (Array.isArray(order.items) ? order.items : [])
      .some((item) => types.has(String(item?.ticketTypeId || item?.id || ''))))
  }
  if (criteria.buyer === 'declared') tests.push((order) => order.studentDeclared === true)
  else if (criteria.buyer === 'student') tests.push((order) => order.buyerType === 'student' && order.studentDeclared !== true)
  else if (criteria.buyer === 'public') tests.push((order) => order.buyerType === 'public')
  if (criteria.kind === 'complimentary') tests.push((order) => order.complimentary === true)
  else if (criteria.kind === 'street') tests.push((order) => order.streetSale === true)
  else if (criteria.kind === 'regular') tests.push((order) => !order.complimentary && !order.streetSale)
  if (criteria.serials === 'with') tests.push((order) => serialsOf(order).length > 0)
  else if (criteria.serials === 'without') tests.push((order) => serialsOf(order).length === 0)
  const from = dayStart(criteria.dateFrom)
  const toDay = dayStart(criteria.dateTo)
  const until = toDay === null ? null : toDay + 24 * 60 * 60 * 1000
  if (from !== null || until !== null) {
    tests.push((order) => {
      const time = createdAtMillis(order)
      return time !== null && (from === null || time >= from) && (until === null || time < until)
    })
  }
  return (order) => Boolean(order) && tests.every((test) => test(order))
}

// `text` cut into [{ text, match }] around what the search looks for, to
// mark it in the results. Case-insensitive; phones match only as typed.
export function highlightParts(text, searchText) {
  const value = String(text ?? '')
  const { fieldTerms, plain } = parseOrderSearch(searchText)
  const needles = [...plain.split(/\s+/), ...fieldTerms.map((term) => term.value)]
    .filter((needle) => needle.length > 0)
  if (!value || !needles.length) return value ? [{ text: value, match: false }] : []
  const lower = value.toLowerCase()
  const marked = new Array(value.length).fill(false)
  for (const needle of needles) {
    for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + 1)) {
      marked.fill(true, at, at + needle.length)
    }
  }
  const parts = []
  for (let index = 0; index < value.length; index += 1) {
    const last = parts.at(-1)
    if (last && last.match === marked[index]) last.text += value[index]
    else parts.push({ text: value[index], match: marked[index] })
  }
  return parts
}
