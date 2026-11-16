// What collecting one order needs, worked out from what was scanned at the
// desk: the rows the check-in station shows, whether the one button may be
// pressed, what it says, and what is sent to updateOrderDelivery
// (functions/lib/orderActions.js checks the same).
//
// A scan only ever ticks its own row. Nothing is skipped by itself: a
// forgotten QR code, a missing student card or an admin's override is a
// choice staff make with a button (an "exception"), shown in yellow. A
// student card staff look at (not required, not read by the camera) is
// ticked the same way: they say how they confirmed it is the buyer.
//
// Every check done (`auto`): the station collects by itself, as staff were
// found to leave a buyer checked with 酷課雲 and the QR code but never
// collected. Not when money is taken at the desk without the buyer's own
// QR code and student card (staff press 收款，領票 once they have it), nor
// when only the birthday was read off an ID card (the button says staff
// looked at the name).
//
// 紙本票號: every paper ticket handed over is recorded (`serials`, the rows
// the station plans to hand over); nothing collects before each has its
// number, not even an admin's 強制領票.
//
// An unpaid order is paid at the desk with the same one button that
// collects it (staff take the cash, the button says 收款 NT$…，領票), never
// marked paid on its own: a buyer was otherwise left paid but not collected
// when staff stopped after marking the payment. Any staff when the QR code
// and the buyer's own card both match; otherwise only an admin.
//
// 身分證／健保卡 (ticket types ticked 領票須查驗身分證或健保卡): staff compare the
// card's name, birthday and photo with the order and the person, then press
// 已核對證件 in that row; nothing collects before that, except an admin's
// 強制領票. A camera at the desk reads the card too (src/utils/idCardOcr.js):
// the order's birthday on it ticks the row, and says whether the name was
// read as well.
import { LOOK_CHECK_METHODS } from '../data/pickup.js'
import { STUDENT_ACCOUNT_SCHOOLS, accountStudentId, cleanStudentId, studentAccountEmail } from '../data/schools.js'
import { getIdCheck, requiresIdCard, requiresStudentCard } from './buyerIdentity.js'
import { isInvalidOrder } from './invalidOrders.js'

// what a camera's read of an ID card or NHI card found (src/utils/idCardOcr.js);
// ID_CARD_READS in functions/lib/orderActions.js
const ID_CARD_READS = ['name_birthday', 'birthday', 'name']

// complimentary tickets (guests) cost nothing and are never marked paid
export const isUnpaid = (order) => !!order && order.paid !== true && order.complimentary !== true

// the 學號 on a student card belongs to the order's school account (建中 or
// a 友校)
export function cardMatches(order, studentId) {
  const id = cleanStudentId(studentId)
  const email = String(order?.customerEmail || '').trim().toLowerCase()
  return !!id && STUDENT_ACCOUNT_SCHOOLS.some((school) => email === studentAccountEmail(id, school))
}

const methodShort = (method) => LOOK_CHECK_METHODS.find((entry) => entry.value === method)?.short || ''

// [{ stack, name, missing }]: the rows of plannedSerials (ticketSerials.js)
// still short of a number per ticket; missingSerials in
// functions/lib/ticketSerials.js
export const missingSerials = (rows = []) => rows
  .map((row) => ({ stack: row.stack, name: row.name, missing: Math.max(0, (row.count || 0) - (row.serials?.length || 0)) }))
  .filter((row) => row.missing > 0)

// ' NT$ 700', or '' when the order has no total
export function amountText(order) {
  const amount = Number(order?.finalTotal)
  return Number.isFinite(amount) && amount > 0 ? ` NT$ ${amount.toLocaleString('en-US')}` : ''
}

// `scans`: { code, studentId, cardCarried } read at the desk for this order;
// cardCarried: the card was read for the same student's last order (several
// orders, one card), not again for this one
// `exceptions`: { qr: null | { byCard: true } | { reason }, id: null | { method, note }
//   (the student card required: ID_CHECK_METHODS; looked at: LOOK_CHECK_METHODS),
//   idcard: null | { checked: true, read? } (staff looked at the ID card or NHI
//   card; `read`: the camera read it, 'name_birthday' | 'birthday' | 'name') }
// `idCardCamera`: this desk's camera reads ID cards (the row says so)
// `serials`: the paper tickets to hand over (plannedSerials), each needing
// its number; null when the caller does not record them
// row.state: wait (still to scan) | look (staff look at an ID and say how
// with the row's button) | done | excepted | bad
export function pickupChecks(order, { ticketTypes = [], scans = {}, exceptions = {}, isAdmin = false, idCardCamera = false, serials = null } = {}) {
  if (!order) return null
  const code = String(scans.code || '')
  // 無效訂單 (invalidOrders.js): nothing to check and nothing collects it;
  // updateOrderDelivery refuses it too
  const invalid = isInvalidOrder(order)
  if (invalid && !order.delivered) {
    return {
      rows: [], invalid, needsCard: false, needsIdCard: false, cardOk: false, unpaid: isUnpaid(order),
      autoPay: false, auto: false, money: amountText(order), canCollect: false, serialsMissing: [], label: '無效訂單，不得領票',
      need: { qr: false, card: false, done: '' }, request: { ticketCode: code, expectedDelivered: false }
    }
  }
  const studentId = cleanStudentId(scans.studentId)
  const cardOk = cardMatches(order, studentId)
  const cardText = `學號 ${studentId} 相符${scans.cardCarried ? '（剛才已掃，不用再掃）' : ''}`
  const needsCard = requiresStudentCard(order, ticketTypes)
  const idCheck = getIdCheck(order)
  const lookAtId = !needsCard && !!idCheck?.student
  // the card stands in for the QR code only while it matches
  const qrException = exceptions.qr?.byCard && !cardOk ? null : exceptions.qr || null
  // a looked-at card is confirmed with a LOOK_CHECK_METHODS way, card_seen too
  const idException = (needsCard || lookAtId) && !cardOk && exceptions.id?.method && (lookAtId || exceptions.id.method !== 'card_seen')
    ? exceptions.id
    : null
  const rows = []

  const codeOk = !!code && code === order.ticketCode
  // the order belongs to a 建中 or 友校 student account, so a student card can match it
  const cardPossible = !!accountStudentId(order.customerEmail)
  const unpaid = isUnpaid(order)
  // paid at the desk as it is collected: the QR code and the card prove it
  // is the buyer (any staff), or an admin takes it
  const autoPay = unpaid && !order.delivered && ((codeOk && cardOk) || isAdmin)
  const money = amountText(order)
  if (unpaid && !order.delivered) {
    // collecting money here is part of the job, not a problem
    const pay = { key: 'paid', title: '付款', state: 'pay' }
    if (autoPay) pay.text = `收款${money}；按領票時會一併標記已付款`
    else if (!cardPossible) pay.text = `尚未付款：請管理員登入，收款${money}後按「收款，領票」`
    // no card scanned but checked another way (酷課雲 etc.): only an admin
    // takes the money, so say so instead of waiting for a card that is not here
    else if (idException) {
      pay.text = `尚未付款，又沒掃到學生證：請管理員收款${money}並領票（或請對方出示學生證掃描，就能自己收款領票）`
    } else pay.text = `尚未付款：QR Code 和學生證都掃到後，收款${money}就會一併標記付款並領票；其他情況請管理員處理`
    rows.push(pay)
  }

  // the ticket
  const qr = { key: 'qr', title: '票券 QR Code' }
  if (codeOk) Object.assign(qr, { state: 'done', text: '驗證碼相符' })
  else if (qrException?.byCard) Object.assign(qr, { state: 'excepted', text: '沒帶 QR Code：以學生證代替（管理員）' })
  else if (qrException?.reason) Object.assign(qr, { state: 'excepted', text: `沒帶 QR Code（管理員）：${qrException.reason}` })
  else if (code) Object.assign(qr, { state: 'bad', text: '驗證碼不符，可能是偽造或舊的 QR Code。請對方重新出示，或請管理員處理' })
  else if (!order.ticketCode) Object.assign(qr, { state: 'bad', text: '這筆訂單沒有 QR 驗證碼，請管理員處理' })
  else Object.assign(qr, { state: 'wait', text: '等待掃描 QR Code…' })
  if (qr.state === 'wait' || qr.state === 'bad') qr.action = { kind: 'qr', label: '沒帶 QR Code？', allowed: isAdmin }
  rows.push(qr)

  // who collects
  if (needsCard) {
    const id = { key: 'id', title: '建中學生證' }
    if (cardOk) Object.assign(id, { state: 'done', text: cardText })
    else if (idException) Object.assign(id, { state: 'excepted', text: `沒帶學生證：已用${methodShort(idException.method)}查驗${idException.note ? `（${idException.note}）` : ''}` })
    else Object.assign(id, { state: 'wait', text: '等待掃描建中學生證…', action: { kind: 'id', label: '沒帶學生證？', allowed: true } })
    rows.push(id)
  } else if (lookAtId) {
    const id = { key: 'id', title: '學生證' }
    if (cardOk) Object.assign(id, { state: 'done', text: cardText })
    else if (idException) Object.assign(id, { state: 'excepted', text: `已確認是本人：${methodShort(idException.method)}${idException.note ? `（${idException.note}）` : ''}` })
    else {
      Object.assign(id, {
        state: 'look',
        text: '看學生證（背面有本學期註冊章）或酷課雲，確認是本人',
        hint: idCheck.campus ? '學生證放進相機，會自動比對學號；看過的話按右邊的按鈕說怎麼確認的' : '看過後按右邊的按鈕說怎麼確認的',
        action: { kind: 'look', label: '已確認本人…', allowed: true }
      })
    }
    rows.push(id)
  }

  // the ID card or NHI card, looked at by staff
  const needsIdCard = requiresIdCard(order, ticketTypes)
  const idCardChecked = needsIdCard && exceptions.idcard?.checked === true
  const idCardRead = idCardChecked && ID_CARD_READS.includes(exceptions.idcard.read) ? exceptions.idcard.read : ''
  if (needsIdCard) {
    const who = [
      order.customerName ? `姓名 ${order.customerName}` : '',
      order.customerBirthday ? `生日 ${order.customerBirthday}` : ''
    ].filter(Boolean).join('、')
    // orders placed before birthdays were asked for have the name only
    const noBirthday = order.customerBirthday ? '' : '（這筆訂單沒有生日）'
    const card = { key: 'idcard', title: '身分證／健保卡' }
    if (idCardRead) {
      Object.assign(card, {
        state: 'done',
        text: idCardRead === 'birthday'
          ? `相機讀到證件生日 ${order.customerBirthday} 相符；姓名沒讀到，請目視核對是 ${order.customerName || '訂單上的姓名'}`
          : `相機讀到證件，${who} 相符${noBirthday}`,
        hint: '請再看證件照片是不是本人',
        undo: true
      })
    } else if (idCardChecked) Object.assign(card, { state: 'done', text: `已核對證件：${who}${noBirthday}`, undo: true })
    else {
      Object.assign(card, {
        state: 'wait',
        text: `請對方出示身分證或健保卡，核對${who}${noBirthday}`,
        hint: idCardCamera
          ? '證件放進相機框內會自動核對；讀不到就目視核對姓名、生日和照片，再按「已核對證件」'
          : '證件上的姓名、生日要和訂單相同，照片要是本人；不符不得領票',
        action: { kind: 'idcard', label: '已核對證件', allowed: true }
      })
    }
    rows.push(card)
  }

  const qrOk = qr.state === 'done' || qr.state === 'excepted'
  const idRow = rows.find((row) => row.key === 'id')
  const idOk = !idRow || (idRow.state !== 'wait' && idRow.state !== 'look')
  const waitingPay = unpaid && !autoPay
  const idCardOk = !needsIdCard || idCardChecked
  const serialsMissing = Array.isArray(serials) && !order.delivered ? missingSerials(serials) : []
  const checked = !order.delivered && !waitingPay && qrOk && idOk && idCardOk
  const canCollect = checked && !serialsMissing.length
  // collected by itself, no button: every check done, the money (if any)
  // taken on the buyer's own QR code and card, and no name still to look at
  const auto = canCollect && (!autoPay || (codeOk && cardOk)) && idCardRead !== 'birthday'

  let label
  if (order.delivered) label = '已領票'
  else if (waitingPay && !cardPossible) label = '等待收款'
  else if (!qrOk) label = qr.state === 'bad' && code ? 'QR Code 不符，不能領票' : '等待掃描 QR Code'
  else if (waitingPay) label = cardOk ? '等待收款' : idRow?.state === 'excepted' ? '沒掃到學生證，需管理員收款並領票' : '等待掃描學生證'
  else if (!idOk) label = idRow.state === 'look' ? '請確認學生證' : '等待掃描學生證'
  else if (!idCardOk) label = '等待核對身分證或健保卡'
  else if (serialsMissing.length) label = '請登記紙本票號'
  else {
    // one button: the money (if any) and the tickets together
    const action = autoPay ? `收款${money}，領票` : '領票'
    if (idCardRead === 'birthday') label = `已看過證件姓名，${action}`
    else if (idRow?.state === 'excepted') label = `已用${methodShort(idException.method)}查驗，${action}`
    else label = action
  }

  // what a phone scanning for this order is asked for; an unpaid order a
  // card can match wants the card too, to be paid at the desk
  const need = {
    qr: qr.state === 'wait' || qr.state === 'bad',
    card: (needsCard && idRow?.state === 'wait') || (waitingPay && cardPossible && !cardOk)
  }
  // one of the two scanned and the other still wanted: the camera says so
  need.done = need.qr && !need.card && cardOk ? 'card' : need.card && !need.qr && qr.state === 'done' ? 'qr' : ''

  // updateOrderDelivery's options; `overrideReason` is added by an admin's
  // 強制領票 (the station's dialog)
  const request = {
    ticketCode: code,
    expectedDelivered: !!order.delivered,
    ...(qrException?.reason ? { overrideReason: qrException.reason } : {}),
    ...(cardOk ? { studentId, studentCardChecked: true } : {}),
    ...(qrException?.byCard ? { skipQr: true } : {}),
    ...(idException ? { idCheck: { method: idException.method, note: idException.note || '' } } : {}),
    ...(idCardChecked ? { idCardChecked: true, ...(idCardRead ? { idCardRead } : {}) } : {}),
    ...(autoPay ? { markPaid: true } : {})
  }

  return { rows, invalid, needsCard, needsIdCard, cardOk, unpaid, autoPay, auto, money, canCollect, serialsMissing, label, need, request }
}

// rows an admin's 強制領票 skips (listed in its dialog)
export const unfinishedRows = (checks) => (checks?.rows || []).filter((row) => row.key !== 'paid' && ['wait', 'bad', 'look'].includes(row.state))

// 一售票還差 1 張、二售票還差 2 張
export const serialsMissingText = (missing = []) => missing.map((row) => `${row.name}還差 ${row.missing} 張`).join('、')
