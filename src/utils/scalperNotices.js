// 黃牛票通知 (functions/lib/scalperNotices.js): the mail a super admin sends
// the buyer of a 黃牛紀錄 marked 疑似黃牛 or 確認黃牛, from
// /super_admin/scalpers. notice* on the record follows the latest one sent;
// only Cloud Functions write it (firestore.rules).

import { INVALID_NOTICE_IN_FLIGHT, INVALID_NOTICE_LABELS, isInvalidOrder, shortTime } from './invalidOrders.js'
import { cleanOrderId } from './scalperTips.js'
import { orderStacks, recordedSerials, serialsText } from './ticketSerials.js'

// Keep in sync with SCALPER_NOTICE and SCALPER_NOTICE_STATUSES in
// functions/lib/constants.js: every status but 已排除
export const SCALPER_NOTICE = { label: '黃牛票通知', heading: '黃牛票通知' }
export const SCALPER_NOTICE_STATUSES = ['suspected', 'confirmed']

// the subject a notice sent without one gets. Keep in sync with
// defaultScalperSubject in functions/lib/scalperNotices.js
export const defaultScalperSubject = (orderId = '') =>
  `【建中舞會購票系統】${SCALPER_NOTICE.label}${orderId ? ` - 票券編號：${orderId}` : ''}`

// where the letter names each buyer's own order and ticket numbers
export const NOTICE_PLACEHOLDER = '{訂單}'

// 銷售條款 第七條第七款 (no reselling above the price) and 第四條第六款 (who
// breaks 第七條 may be refused entry, without a refund), as written in
// src/pages/SalesPolicyPage.vue; the footer of the email has the council's
// address. A 疑似黃牛 record's letter says the resale is suspected, not
// confirmed.
export function scalperNoticeTemplate(status = 'confirmed') {
  const found = status === 'suspected'
    ? `本會接獲檢舉，您所購買之建中舞會票券（${NOTICE_PLACEHOLDER}）疑似有加價轉售之情形。`
    : `本會接獲檢舉並查證，您所購買之建中舞會票券（${NOTICE_PLACEHOLDER}）有加價轉售之情形。`
  return [
    '親愛的購票者您好：',
    '',
    found,
    '',
    '依銷售條款第七條第七款，購票人得以所購票種之原價轉售票券，惟不得非法加價轉售（黃牛行為）；違反者，依第四條第六款，本會得拒絕其入場並不退還已付之款項。',
    '',
    '據上，由於您已違反條款之規定，訂單自本信發送之時起失效。如有誤會或需要說明之處，請於 5 日內來信 ckhssc@gl.ck.tp.edu.tw，並附上訂單編號或紙本票號；逾期未說明者，視同放棄說明之權利。',
    '',
    '建國中學班聯會'
  ].join('\n')
}

// "票券編號：CKS…；紙本票號 No. 0124–0125", what the record names
export function orderLine(report) {
  const serials = report?.serials || []
  return [
    report?.orderId ? `票券編號：${report.orderId}` : '',
    serials.length ? `紙本票號 No. ${serialsText(serials)}` : ''
  ].filter(Boolean).join('；')
}

// the letter as this record's buyer gets it
export const fillNotice = (text, report) => String(text || '').replaceAll(NOTICE_PLACEHOLDER, orderLine(report))

// Keep in sync with noticeAddressOf in functions/lib/scalperNotices.js
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export function noticeAddress(report) {
  const email = String(report?.customerEmail || '').trim().toLowerCase()
  if (!email || email.length > 120 || !EMAIL_PATTERN.test(email)) return ''
  return email
}

// a notice can go: the record is 疑似黃牛 or 確認黃牛 and has the buyer's email
export const canNotify = (report) => SCALPER_NOTICE_STATUSES.includes(report?.status) && !!noticeAddress(report)

const isInFlight = (status) => INVALID_NOTICE_IN_FLIGHT.includes(status)
// a notice that went, or may have: not sent again without asking
const reachedBuyer = (status) => status === 'accepted' || status === 'uncertain' || isInFlight(status)

// The latest notice as staff read it: { status, label, inFlight, sent, text }
// or null when none was sent
export function noticeState(report) {
  const status = report?.noticeStatus
  if (!status) return null
  const label = INVALID_NOTICE_LABELS[status] || status
  const inFlight = isInFlight(status)
  const time = shortTime(status === 'accepted' ? report.noticeUpdatedAt : report.noticeRequestedAt)
  const by = report.noticeByName ? `（${report.noticeByName}）` : ''
  // sent to an address the record no longer has
  const to = report.noticeTo && report.noticeTo !== noticeAddress(report) ? `，寄至 ${report.noticeTo}` : ''
  const extra = inFlight
    ? '；約一分鐘內寄出，改為已排除或刪除紀錄可取消'
    : status === 'skipped'
      ? '；寄出前紀錄已改為已排除、刪除或重寄'
      : status === 'uncertain'
        ? '；可能已寄出，請先查證再重寄'
        : ''
  return {
    status,
    label,
    inFlight,
    sent: status === 'accepted',
    text: `${SCALPER_NOTICE.label}：${label}${time ? ` ${time}` : ''}${by}${to}${extra}`
  }
}

// The 疑似黃牛 and 確認黃牛 records by where their notice stands. waiting:
// none sent yet, or the last one failed or was called off
export function noticeCounts(reports) {
  const counts = { sent: 0, inFlight: 0, uncertain: 0, waiting: 0, noEmail: 0 }
  for (const report of reports) {
    if (!SCALPER_NOTICE_STATUSES.includes(report.status)) continue
    const status = report.noticeStatus
    if (status === 'accepted') counts.sent += 1
    else if (isInFlight(status)) counts.inFlight += 1
    else if (status === 'uncertain') counts.uncertain += 1
    else if (!noticeAddress(report)) counts.noEmail += 1
    else counts.waiting += 1
  }
  return counts
}

// whether sending to this record again asks first: one went, or may have
export const wasNotified = (report) => reachedBuyer(report?.noticeStatus)

// the orders whose tickets caughtTickets counts: those the 疑似黃牛 and
// 確認黃牛 records link, each once
export const caughtOrderIds = (reports) => [
  ...new Set(
    reports
      .filter((report) => SCALPER_NOTICE_STATUSES.includes(report?.status))
      .map((report) => cleanOrderId(report.orderId))
      .filter(Boolean)
  )
]

// 抓到的黃牛票: the tickets of the 疑似黃牛 and 確認黃牛 records, each counted
// once. A record whose order was found (ordersById: caughtOrderIds' orders,
// cancelled ones with cancelled: true) counts that order's tickets; one
// without counts its paper ticket numbers, those of a counted order aside.
//   tickets    every ticket caught
//   confirmed  those on a 確認黃牛 record
//   invalid    those whose order was made invalid or was cancelled
//   orders     the orders counted
//   unknown    records counting nothing: the order is gone, no numbers noted
// Keep in sync with functions/lib/scalperStats.js, which publishes the count
// for everyone on /scalpers
export function caughtTickets(reports, ordersById = new Map()) {
  const caught = reports.filter((report) => SCALPER_NOTICE_STATUSES.includes(report?.status))
  const orderOf = (report) => ordersById.get(cleanOrderId(report.orderId))

  // order id → { count, confirmed, invalid }
  const orders = new Map()
  const onOrders = new Set()
  for (const report of caught) {
    const order = orderOf(report)
    if (!order) continue
    const entry = orders.get(order.id) || {
      count: orderStacks(order).reduce((total, stack) => total + stack.count, 0),
      confirmed: false,
      invalid: isInvalidOrder(order) || !!order.cancelled
    }
    entry.confirmed ||= report.status === 'confirmed'
    orders.set(order.id, entry)
    for (const group of recordedSerials(order)) group.serials.forEach((serial) => onOrders.add(serial))
    for (const serial of report.serials || []) onOrders.add(serial)
  }

  // paper ticket number → on a 確認黃牛 record
  const loose = new Map()
  let unknown = 0
  for (const report of caught) {
    if (orderOf(report)) continue
    const serials = (report.serials || []).filter((serial) => !onOrders.has(serial))
    if (!report.serials?.length) unknown += 1
    for (const serial of serials) loose.set(serial, loose.get(serial) || report.status === 'confirmed')
  }

  const result = { tickets: loose.size, confirmed: 0, invalid: 0, orders: orders.size, unknown }
  for (const entry of orders.values()) {
    result.tickets += entry.count
    if (entry.confirmed) result.confirmed += entry.count
    if (entry.invalid) result.invalid += entry.count
  }
  for (const confirmed of loose.values()) if (confirmed) result.confirmed += 1
  return result
}
