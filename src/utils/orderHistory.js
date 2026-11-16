// 訂單歷史: an order's audit records (orders/{id}/history, fetchOrderHistory)
// as lines for the staff order page, oldest first. Each says who did what;
// `tone` colours it: status (領票、付款), step (a check at the desk,
// functions/lib/pickupSteps.js), warn (an exception or override), bad (無效、
// 黃牛) or plain. Pure, so tests/orderHistory.test.js runs it with node.
import { LOOK_CHECK_METHODS } from '../data/pickup.js'
import { ORDER_DETAIL_LABELS } from './orderDetails.js'
import { parseDate } from './datetime.js'
import { serialsText } from './ticketSerials.js'

const methodLabel = (method) => LOOK_CHECK_METHODS.find((entry) => entry.value === method)?.short || method || '其他方式'
const VIA = { phone: '用手機', camera: '' }
const ID_CARD_READ = {
  name_birthday: '相機讀到身分證／健保卡，姓名和生日相符',
  birthday: '相機讀到身分證／健保卡的生日（姓名請目視）',
  name: '相機讀到身分證／健保卡的姓名',
  checked: '目視核對了身分證／健保卡'
}
const UNDO_KEYS = { qr: 'QR Code 與學生證', id: 'QR Code 與學生證', idcard: '身分證／健保卡的核對' }
const CODE_VERIFICATION = {
  verified: 'QR Code 相符',
  student_card: '以學生證代替 QR Code',
  admin_override: '管理員略過 QR Code',
  paper_ticket: '路宣紙本票'
}
const ID_VERIFICATION = { student_card: '學生證' }
const ID_CARD_VERIFICATION = {
  checked: '目視核對身分證／健保卡',
  scanned_name_birthday: '掃描身分證／健保卡（姓名與生日）',
  scanned_birthday: '掃描身分證／健保卡（生日）',
  scanned_name: '掃描身分證／健保卡（姓名）',
  admin_override: '管理員略過身分證／健保卡'
}
const PAYMENT_VERIFICATION = { pickup_scan: '領票時現場收款', pickup_admin: '領票時現場收款（例外處理）' }

// 一售票 No. 0124–0125、二售票 No. 0031
export function serialGroupsText(groups) {
  if (!Array.isArray(groups) || !groups.length) return ''
  const several = groups.length > 1
  return groups
    .filter((group) => Array.isArray(group?.serials) && group.serials.length)
    .map((group) => `${several || group.name ? `${group.name || group.stack} ` : ''}No. ${serialsText(group.serials.map(String))}`)
    .join('、')
}

const join = (...parts) => parts.filter(Boolean).join('・')

function pickupStep(event) {
  const via = VIA[event.via] || ''
  switch (event.step) {
    case 'qr':
      return event.codeMatches
        ? { title: `${via}掃描了 QR Code`, detail: '驗證碼相符', tone: 'step' }
        : { title: `${via}掃描了 QR Code`, detail: '驗證碼不符（可能是偽造或舊的 QR Code）', tone: 'bad' }
    case 'student_card':
      return {
        title: event.carried ? '沿用剛才掃過的學生證' : `${via}掃描了學生證`,
        detail: `學號 ${event.studentId || '—'}${event.cardMatches ? ' 與訂單相符' : ' 與訂單不符'}`,
        tone: event.cardMatches ? 'step' : 'bad'
      }
    case 'id_card':
      return { title: '核對了身分證／健保卡', detail: ID_CARD_READ[event.read] || '', tone: 'step' }
    case 'id_check':
      return {
        title: event.method === 'card_seen' ? '看過學生證，確認是本人' : '使用替代方式驗證學生證',
        detail: join(`方式：${methodLabel(event.method)}`, event.note ? `說明：${event.note}` : ''),
        tone: 'warn'
      }
    case 'qr_skipped':
      return {
        title: '略過 QR Code（管理員）',
        detail: event.byCard ? '以學生證代替 QR Code' : `原因：${event.reason || '—'}`,
        tone: 'warn'
      }
    case 'undo':
      return { title: '撤銷了檢查', detail: `${UNDO_KEYS[event.key] || '檢查'}要重新來過`, tone: 'plain' }
    case 'serials':
      return { title: '登記了要交付的紙本票號', detail: serialGroupsText(event.ticketSerials) || '清除了票號', tone: 'step' }
    case 'auto_stopped':
      return { title: '取消了自動領票', detail: '改按按鈕領票', tone: 'plain' }
    default:
      return { title: `領票步驟：${event.step || '未知'}`, detail: '', tone: 'plain' }
  }
}

function delivery(event) {
  if (event.value === false) {
    return { title: '改回未領票', detail: join(event.overrideReason ? `原因：${event.overrideReason}` : '', serialGroupsText(event.previousSerials) ? `原票號 ${serialGroupsText(event.previousSerials)}` : ''), tone: 'warn' }
  }
  const id = event.idVerification
    ? event.idVerification === 'admin_override'
      ? '管理員略過學生證'
      : `身分：${ID_VERIFICATION[event.idVerification] || methodLabel(event.idVerification)}${event.studentId ? ` ${event.studentId}` : ''}${event.idNote ? `（${event.idNote}）` : ''}`
    : ''
  const override = event.codeVerification === 'admin_override' || event.idVerification === 'admin_override' || event.idCardVerification === 'admin_override'
  return {
    title: '領票',
    detail: join(
      CODE_VERIFICATION[event.codeVerification] || '',
      id,
      ID_CARD_VERIFICATION[event.idCardVerification] || '',
      event.overrideReason ? `原因：${event.overrideReason}` : '',
      serialGroupsText(event.ticketSerials)
    ),
    tone: override ? 'warn' : 'status'
  }
}

function details(event) {
  const before = event.previousDetails || {}
  const after = event.details || {}
  const changes = Object.keys(after).map((field) => `${ORDER_DETAIL_LABELS[field] || field}：${before[field] || '（空白）'} → ${after[field] || '（空白）'}`)
  return { title: '修改購票資訊', detail: join(...changes, event.note ? `說明：${event.note}` : ''), tone: 'plain' }
}

// { id, at (Date | null), actor, title, detail, tone } of one record
export function historyLine(event) {
  const base = { id: event?.id || '', at: parseDate(event?.occurredAt), actor: event?.actorName || '' }
  let line
  switch (event?.action) {
    case 'pickup_step':
      line = pickupStep(event)
      if (event.afterDelivered) line.detail = join(line.detail, '（已領票之後）')
      break
    case 'delivery':
      line = delivery(event)
      break
    case 'payment':
      line = event.value === false
        ? { title: '改回未付款', detail: '', tone: 'warn' }
        : { title: '標記已付款', detail: PAYMENT_VERIFICATION[event.paymentVerification] || '', tone: 'status' }
      break
    case 'serials':
      line = {
        title: '修改紙本票號',
        detail: `${serialGroupsText(event.previousSerials) || '（未記錄）'} → ${serialGroupsText(event.ticketSerials) || '（未記錄）'}`,
        tone: 'plain'
      }
      break
    case 'entry':
      line = event.value === false
        ? { title: '撤銷入場', detail: join(event.ticketSerial ? `No. ${event.ticketSerial}` : '', event.overrideReason ? `原因：${event.overrideReason}` : ''), tone: 'warn' }
        : { title: '入場', detail: event.ticketSerial ? `No. ${event.ticketSerial}` : '', tone: 'status' }
      break
    case 'details':
      line = details(event)
      break
    case 'invalid_marked':
      line = { title: '標記為無效訂單', detail: event.note ? `說明：${event.note}` : '', tone: 'bad' }
      break
    case 'invalid_cleared':
      line = { title: '解除無效訂單', detail: event.note ? `說明：${event.note}` : '', tone: 'plain' }
      break
    case 'invalid_notice':
      line = { title: '寄出無效訂單通知', detail: event.subject || '', tone: 'bad' }
      break
    case 'scalper_notice':
      line = { title: '寄出黃牛票通知', detail: join(event.subject || '', event.to || ''), tone: 'bad' }
      break
    default:
      line = { title: event?.action || '紀錄', detail: '', tone: 'plain' }
  }
  return { ...base, ...line }
}

// the records as lines, oldest first (fetchOrderHistory's order kept, and
// records without a time last)
export function historyLines(events = []) {
  return events
    .map(historyLine)
    .map((line, index) => ({ line, index }))
    .sort((a, b) => (a.line.at?.getTime() ?? Infinity) - (b.line.at?.getTime() ?? Infinity) || a.index - b.index)
    .map(({ line }) => line)
}
