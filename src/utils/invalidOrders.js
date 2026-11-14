// 無效訂單 (functions/lib/invalidOrders.js): an order whose buyer was sent a
// 無效訂單通知 or a 黃牛票通知. Its `invalid`
// { at, via: 'mail' | 'manual' | 'scalper', byName, note?, jobId? } is set
// once the notice was accepted by the mail service, or when a super admin
// recorded one sent some other way; its tickets then cannot be collected.
// invalidNotice* follows the latest 無效訂單通知 sent from here while it is
// on its way. Only Cloud Functions write either (firestore.rules).

// the notice that made the order invalid, as people read it
const noticeName = (invalid) => (invalid?.via === 'scalper' ? '黃牛票通知' : '無效訂單通知')

import { parseDate } from './datetime.js'
import { EMAIL_STATUS_GROUPS } from '../data/emailStatus.js'

// Keep in sync with functions/lib/orderValidation.js
export function isInvalidOrder(order) {
  return !!order?.invalid && typeof order.invalid === 'object'
}

export const INVALID_NOTICE_LABELS = {
  queued: '寄送中',
  pending: '寄送中',
  retry: '重試中',
  sending: '寄送中',
  accepted: '已寄出',
  failed: '寄送失敗',
  uncertain: '寄送結果待查',
  skipped: '未寄出'
}
// a notice not yet sent or given up on: another one is not sent meanwhile
export const INVALID_NOTICE_IN_FLIGHT = EMAIL_STATUS_GROUPS.pending

// the order's latest 無效訂單通知, forgotten when the mark is cleared.
// Keep in sync with functions/lib/invalidOrders.js
export const INVALID_NOTICE_FIELDS = [
  'invalidNoticeJobId', 'invalidNoticeStatus', 'invalidNoticeUpdatedAt', 'invalidNoticeError',
  'invalidNoticeProviderMessageId', 'invalidNoticeRequestedAt', 'invalidNoticeByUid', 'invalidNoticeByName'
]

// built from parts: ICU's own patterns put other spaces in, and differ
// between browsers
const TAIPEI_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
})

function taipeiParts(value) {
  const date = parseDate(value)
  return date ? Object.fromEntries(TAIPEI_PARTS.formatToParts(date).map((part) => [part.type, part.value])) : null
}

// "11/12 18:30" in Taiwan
export function shortTime(value) {
  const parts = taipeiParts(value)
  return parts ? `${parts.month}/${parts.day} ${parts.hour}:${parts.minute}` : ''
}

// "11/12 18:30 已寄出無效訂單通知（總召）", for staff; '' when not invalid
export function invalidText(order) {
  if (!isInvalidOrder(order)) return ''
  const { at, via, byName, note } = order.invalid
  const what = via === 'manual' ? '已另行寄出無效訂單通知' : `已寄出${noticeName(order.invalid)}`
  const extra = [byName, note].filter(Boolean).join('：')
  return `${[shortTime(at), what].filter(Boolean).join(' ')}${extra ? `（${extra}）` : ''}`
}

// "11 月 12 日" in Taiwan, as the site writes dates
function dateText(value) {
  const parts = taipeiParts(value)
  return parts ? `${parts.month} 月 ${parts.day} 日` : ''
}

// what the buyer is told on their own pages; '' when not invalid
export function buyerInvalidText(order) {
  if (!isInvalidOrder(order)) return ''
  const date = dateText(order.invalid.at)
  return `本會已${date ? `於 ${date}` : ''}寄出${noticeName(order.invalid)}，這筆訂單無法領票；如有疑問，請來信 ckhssc@gl.ck.tp.edu.tw 並附上訂單編號`
}

// the latest notice's state while it does not make the order invalid:
// { status, label, inFlight } or null
export function pendingNotice(order) {
  const status = order?.invalidNoticeStatus
  if (!status || (status === 'accepted' && isInvalidOrder(order))) return null
  return { status, label: INVALID_NOTICE_LABELS[status] || status, inFlight: INVALID_NOTICE_IN_FLIGHT.includes(status) }
}
