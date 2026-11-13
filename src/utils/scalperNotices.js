// 黃牛票通知 (functions/lib/scalperNotices.js): the mail a super admin sends
// the buyer of a 黃牛紀錄 marked 確認黃牛, from /super_admin/scalpers.
// notice* on the record follows the latest one sent; only Cloud Functions
// write it (firestore.rules).

import { INVALID_NOTICE_IN_FLIGHT, INVALID_NOTICE_LABELS, shortTime } from './invalidOrders.js'
import { serialsText } from './ticketSerials.js'

// Keep in sync with SCALPER_NOTICE in functions/lib/constants.js
export const SCALPER_NOTICE = { label: '黃牛票通知', heading: '黃牛票通知' }

// the subject a notice sent without one gets. Keep in sync with
// defaultScalperSubject in functions/lib/scalperNotices.js
export const defaultScalperSubject = (orderId = '') =>
  `【建中舞會購票系統】${SCALPER_NOTICE.label}${orderId ? ` - 票券編號：${orderId}` : ''}`

// where the letter names each buyer's own order and ticket numbers
export const NOTICE_PLACEHOLDER = '{訂單}'

// 銷售條款 第七條第七款 (no reselling above the price) and 第四條第六款 (who
// breaks 第七條 may be refused entry, without a refund), as written in
// src/pages/SalesPolicyPage.vue; the footer of the email has the council's
// address
export function scalperNoticeTemplate() {
  return [
    '親愛的購票者您好：',
    '',
    `本會接獲檢舉並查證，您所購買之建中舞會票券（${NOTICE_PLACEHOLDER}）有加價轉售之情形。`,
    '',
    '依銷售條款第七條第七款，購票人得以所購票種之原價轉售票券，惟不得非法加價轉售（黃牛行為）；違反者，依第四條第六款，本會得拒絕其入場並不退還已付之款項。',
    '',
    '請立即停止加價轉售並移除相關貼文。如有誤會或需要說明之處，請於 5 日內來信 ckhssc@gl.ck.tp.edu.tw，並附上票券編號或紙本票號；逾期未說明者，本會將依前述條款辦理。',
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

// a notice can go: the record is 確認黃牛 and has the buyer's email
export const canNotify = (report) => report?.status === 'confirmed' && !!noticeAddress(report)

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
    ? '；約一分鐘內寄出，改為其他狀態或刪除紀錄可取消'
    : status === 'skipped'
      ? '；寄出前紀錄已改為其他狀態、刪除或重寄'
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

// one buyer's one sale: two records on the same order are one notice
const saleKey = (report) => report.orderId || `${noticeAddress(report)}|${(report.serials || []).join(',')}`

// The records 寄送黃牛票通知 sends to: 確認黃牛 with an email, never sent (or
// failed / called off), and not on an order another record already told or
// is telling its buyer about. In the order given.
export function noticeTargets(reports) {
  const told = new Set(reports.filter((report) => reachedBuyer(report.noticeStatus)).map(saleKey))
  const targets = []
  for (const report of reports) {
    if (!canNotify(report) || reachedBuyer(report.noticeStatus)) continue
    const key = saleKey(report)
    if (told.has(key)) continue
    told.add(key)
    targets.push(report)
  }
  return targets
}

// The 確認黃牛 records by where their notice stands. waiting: what
// noticeTargets sends to; sameSale: not sent to, as another record on the
// same order already was or will be
export function noticeCounts(reports) {
  const counts = { sent: 0, inFlight: 0, uncertain: 0, waiting: noticeTargets(reports).length, sameSale: 0, noEmail: 0 }
  let unsent = 0
  for (const report of reports) {
    if (report.status !== 'confirmed') continue
    const status = report.noticeStatus
    if (status === 'accepted') counts.sent += 1
    else if (isInFlight(status)) counts.inFlight += 1
    else if (status === 'uncertain') counts.uncertain += 1
    else if (!noticeAddress(report)) counts.noEmail += 1
    else unsent += 1
  }
  counts.sameSale = unsent - counts.waiting
  return counts
}

// whether sending to this record again asks first: one went, or may have
export const wasNotified = (report) => reachedBuyer(report?.noticeStatus)
