// 入場驗票 (/admin/entry, functions/lib/ticketEntries.js): what the door page
// makes of a lookup, and when the camera's reads of a ticket number are sure
// enough to look it up. Pure, tested in tests/ticketEntries.test.js.

import { readKey } from './ticketSerialOcr.js'

// the stack of an entry whose number is on no order; NO_STACK in
// functions/lib/ticketEntries.js
export const NO_STACK = '_'
// numbers one lookup may ask for; MAX_LOOKUP_SERIALS there
export const MAX_LOOKUP_SERIALS = 3
// an undo's note; REASON_MAX there
export const REASON_MAX = 200

// What staff are told of a ticket, by its status (ticketStatus in
// functions/lib/ticketEntries.js). tone: ok | warn | stop
export const ENTRY_STATUS = {
  ok: { label: '可入場', tone: 'ok', note: '核對票上的號碼與票種，再按確認入場' },
  unregistered: { label: '票號未登記', tone: 'warn', note: '這個號碼沒有記在任何訂單上；確定票券是真的，再按仍要入場' },
  entered: { label: '已入場過', tone: 'stop', note: '同一張票不能再入場；可能是影印或轉交的票，請查證' },
  scalper: { label: '黃牛票，不得入場', tone: 'stop', note: '這張票有黃牛紀錄；有疑問請持票人聯絡舞會總副召' },
  cancelled: { label: '訂單已取消，不得入場', tone: 'stop', note: '這張票的訂單已取消' },
  invalid: { label: '訂單已失效，不得入場', tone: 'stop', note: '這張票的訂單已被標為無效訂單' },
  unpaid: { label: '尚未付款，不得入場', tone: 'stop', note: '這張票的訂單還沒付款' }
}

// SCALPER_STATUSES in src/services/scalperService.js
export const SCALPER_LABELS = { suspected: '疑似黃牛', confirmed: '確認黃牛' }

export const statusOf = (ticket) => ENTRY_STATUS[ticket?.status] || ENTRY_STATUS.unregistered

// let in with one press (ok), or once staff confirm the ticket (unregistered)
export const canEnter = (ticket) => ticket?.status === 'ok' || ticket?.status === 'unregistered'

// whether a lookup knows anything of a number: on an order, entered, or on
// a 黃牛紀錄. A misread or upside-down number is usually none of these
const isKnown = (ticket) => ticket.status !== 'unregistered' || !!ticket.entry?.active || !!ticket.scalper

// The lookup of a number and the others it may be (lookupTicketEntry's
// results, the read first) as the page shows it:
//   { kind: 'tickets', serial, tickets, others }  the number's tickets (one
//        per stack it is in; several to pick from by the ticket's type);
//        `others`: numbers it may also be, none of them known
//   { kind: 'numbers', serials }  more than one of them is a ticket: staff
//        look at the ticket and pick
export function resolveLookup(results) {
  const list = Array.isArray(results) ? results.filter((result) => Array.isArray(result?.tickets) && result.tickets.length) : []
  if (!list.length) return null
  const known = list.filter((result) => result.tickets.some(isKnown))
  if (known.length > 1) return { kind: 'numbers', serials: known.map((result) => result.serial) }
  const [shown] = known.length ? known : list
  return {
    kind: 'tickets',
    serial: shown.serial,
    tickets: shown.tickets,
    others: known.length ? [] : list.filter((result) => result !== shown).map((result) => result.serial)
  }
}

// 一售票 No. 0620
export const ticketTitle = (ticket) => `${ticket?.name || '票種不明'} No. ${ticket?.serial || ''}`

export const itemsText = (order) =>
  (order?.items || []).filter((item) => item.quantity > 0).map((item) => `${item.name} × ${item.quantity}`).join('、')

const taipei = (at, options) => new Date(at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, ...options })

// 20:13 today (Taipei), 11/14 20:13 on another day; '' for none
export function entryTime(at, now = Date.now()) {
  const time = Date.parse(at ?? '')
  if (Number.isNaN(time)) return ''
  const clock = taipei(time, { hour: '2-digit', minute: '2-digit' })
  const day = (value) => taipei(value, { year: 'numeric', month: 'numeric', day: 'numeric' })
  return day(time) === day(now) ? clock : `${taipei(time, { month: 'numeric', day: 'numeric' })} ${clock}`
}

// 20:13 由 王小明 驗票
export const enteredText = (entry, now) => (entry ? `${entryTime(entry.enteredAt, now)} 由 ${entry.enteredByName || '工作人員'} 放行` : '')

// ---------- the camera's reads ----------

// A read is taken at once when this sure; otherwise a second read of the
// same ticket (either way up) must come within AGREE_MS
export const SURE_CONFIDENCE = 90
export const AGREE_MS = 4000
// the ticket just dealt with is not taken again for this long, while staff
// hand it back
export const REPEAT_MS = 5000

// Reads ({ serial, confidence, alternatives }) one by one, as add(read, now);
// returns the read to look up once it is sure, else null. skip(serial, now)
// leaves a ticket alone for REPEAT_MS (the one just dealt with);
// reset() forgets the reads so far.
export function createReadTracker({ sure = SURE_CONFIDENCE, agreeMs = AGREE_MS, repeatMs = REPEAT_MS } = {}) {
  let recent = []
  let skipped = { key: '', until: 0 }

  return {
    add(read, now = Date.now()) {
      if (!read?.serial) return null
      const key = readKey(read.serial)
      if (key === skipped.key && now < skipped.until) return null
      recent = recent.filter((item) => now - item.at <= agreeMs)
      const agreed = recent.find((item) => item.key === key)
      recent.push({ key, at: now, read })
      if (read.confidence < sure && !agreed) return null
      recent = []
      // of the two, the surer read says which way up
      return agreed && agreed.read.confidence > read.confidence ? agreed.read : read
    },
    skip(serial, now = Date.now()) {
      skipped = { key: readKey(serial), until: now + repeatMs }
      recent = []
    },
    reset() {
      recent = []
    }
  }
}

// the numbers to look a read up by: the read, then the others it may be
export const lookupSerials = (read) => [read.serial, ...(read.alternatives || [])].filter(Boolean).slice(0, MAX_LOOKUP_SERIALS)
