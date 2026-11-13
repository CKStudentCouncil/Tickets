// The admin order list's filters (useAdminOrders) and how they sit in the
// page's query string, so a filtered list survives a reload, can be shared,
// and the back button returns to it. Pure, so tests run it with node.
import { EMAIL_STATUS_GROUPS } from './orderSearch.js'

// Presets of the 付款 / 領票 filters (null = either), shown with how many
// orders each holds. 已領票未付款 needs a look: tickets were handed over
// without the payment recorded.
export const STATUS_TABS = [
  { id: 'all', label: '全部', heading: '所有訂單', paid: null, delivered: null },
  { id: 'unpaid', label: '未付款', heading: '未付款的訂單', paid: false, delivered: null },
  { id: 'paidNotDelivered', label: '已付款未領票', heading: '已付款、未領票的訂單', paid: true, delivered: false },
  { id: 'delivered', label: '已領票', heading: '已領票訂單', paid: null, delivered: true },
  { id: 'deliveredNotPaid', label: '已領票未付款', heading: '已領票、未付款的訂單', paid: false, delivered: true, warn: true }
]

export const BUYER_FILTERS = { student: '學生（學校帳號）', declared: '學生（切結）', public: '社會人士' }
export const KIND_FILTERS = { regular: '一般訂單', complimentary: '公關票', street: '路宣' }
export const SERIAL_FILTERS = { with: '已記錄票號', without: '沒有票號' }
export const EMAIL_FILTERS = {
  failed: '寄送失敗', pending: '待寄送／重試中', uncertain: '寄送結果待查', accepted: '郵件服務已接受'
}

// Filters Firestore can't combine without an index for each mix: they run in
// the browser over every order the others select (createOrderFilter)
export const LOCAL_FILTER_KEYS = ['ticketTypes', 'buyer', 'kind', 'serials', 'dateFrom', 'dateTo']

export function emptyCriteria() {
  return {
    school: 'all', emailStatus: 'all', paid: null, delivered: null,
    ticketTypes: [], buyer: '', kind: '', serials: '', dateFrom: '', dateTo: ''
  }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const BOOLEANS = { 1: true, 0: false }

export function tabOf(criteria) {
  return STATUS_TABS.find((tab) => tab.paid === criteria.paid && tab.delivered === criteria.delivered) || null
}

export function localFilterCount(criteria) {
  return LOCAL_FILTER_KEYS.filter((key) => (Array.isArray(criteria[key]) ? criteria[key].length : criteria[key])).length
}

// { criteria, search } from route.query; anything unknown is left out
export function criteriaFromQuery(query = {}) {
  const one = (key) => String((Array.isArray(query[key]) ? query[key][0] : query[key]) ?? '').trim()
  const pick = (key, choices) => (Object.hasOwn(choices, one(key)) ? one(key) : '')
  const flag = (key) => (Object.hasOwn(BOOLEANS, one(key)) ? BOOLEANS[one(key)] : null)
  const criteria = emptyCriteria()
  if (one('school')) criteria.school = one('school')
  if (pick('email', EMAIL_STATUS_GROUPS)) criteria.emailStatus = one('email')
  criteria.paid = flag('paid')
  criteria.delivered = flag('delivered')
  criteria.ticketTypes = [...new Set(one('types').split(',').map((id) => id.trim()).filter(Boolean))]
  criteria.buyer = pick('buyer', BUYER_FILTERS)
  criteria.kind = pick('kind', KIND_FILTERS)
  criteria.serials = pick('serials', SERIAL_FILTERS)
  if (DAY.test(one('from'))) criteria.dateFrom = one('from')
  if (DAY.test(one('to'))) criteria.dateTo = one('to')
  return { criteria, search: one('q') }
}

// The query for criteria and a search, without the defaults
export function criteriaToQuery(criteria, search = '') {
  const query = {}
  if (search.trim()) query.q = search.trim()
  if (criteria.school && criteria.school !== 'all') query.school = criteria.school
  if (criteria.emailStatus && criteria.emailStatus !== 'all') query.email = criteria.emailStatus
  if (typeof criteria.paid === 'boolean') query.paid = criteria.paid ? '1' : '0'
  if (typeof criteria.delivered === 'boolean') query.delivered = criteria.delivered ? '1' : '0'
  if (criteria.ticketTypes?.length) query.types = criteria.ticketTypes.join(',')
  if (criteria.buyer) query.buyer = criteria.buyer
  if (criteria.kind) query.kind = criteria.kind
  if (criteria.serials) query.serials = criteria.serials
  if (criteria.dateFrom) query.from = criteria.dateFrom
  if (criteria.dateTo) query.to = criteria.dateTo
  return query
}

// The set filters as removable chips: [{ key, label }]; `names` maps
// ticket type ids to names
export function filterChips(criteria, names = {}) {
  const chips = []
  if (criteria.school && criteria.school !== 'all') chips.push({ key: 'school', label: `學校：${criteria.school}` })
  if (EMAIL_FILTERS[criteria.emailStatus]) chips.push({ key: 'emailStatus', label: `確認信：${EMAIL_FILTERS[criteria.emailStatus]}` })
  for (const id of criteria.ticketTypes || []) chips.push({ key: `ticketTypes:${id}`, label: `票種：${names[id] || id}` })
  if (BUYER_FILTERS[criteria.buyer]) chips.push({ key: 'buyer', label: BUYER_FILTERS[criteria.buyer] })
  if (KIND_FILTERS[criteria.kind]) chips.push({ key: 'kind', label: KIND_FILTERS[criteria.kind] })
  if (SERIAL_FILTERS[criteria.serials]) chips.push({ key: 'serials', label: SERIAL_FILTERS[criteria.serials] })
  if (criteria.dateFrom || criteria.dateTo) {
    chips.push({ key: 'date', label: `購買日期：${criteria.dateFrom || '…'} ～ ${criteria.dateTo || '…'}` })
  }
  return chips
}

// criteria without the chip's filter
export function removeChip(criteria, key) {
  const next = { ...criteria, ticketTypes: [...(criteria.ticketTypes || [])] }
  const defaults = emptyCriteria()
  if (key.startsWith('ticketTypes:')) next.ticketTypes = next.ticketTypes.filter((id) => id !== key.slice(12))
  else if (key === 'date') Object.assign(next, { dateFrom: '', dateTo: '' })
  else if (Object.hasOwn(defaults, key)) next[key] = defaults[key]
  return next
}

// { orderCount, bookedAmount, paidAmount, deliveredOrderCount }, as
// fetchOrderSummary gives for the live list
export function summarizeOrders(orders) {
  return orders.reduce((summary, order) => {
    const total = Number(order.finalTotal) || 0
    summary.orderCount += 1
    summary.bookedAmount += total
    if (order.paid) summary.paidAmount += total
    if (order.delivered) summary.deliveredOrderCount += 1
    return summary
  }, { orderCount: 0, bookedAmount: 0, paidAmount: 0, deliveredOrderCount: 0 })
}
