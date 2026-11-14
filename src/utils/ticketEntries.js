// 入場驗票 (/admin/entry, functions/lib/ticketEntries.js): what the door page
// makes of a lookup, its own copy of the tickets to look them up in at once,
// and when the camera's reads of a ticket number are sure enough to look it
// up. Pure, tested in tests/ticketEntries.test.js.

import { SCALPER_NOTICE_STATUSES } from './scalperNotices.js'
import { cleanOrderId } from './scalperTips.js'
import { parseSerialRanges } from './serialStock.js'
import { readKey } from './ticketSerialOcr.js'
import { cleanSerial } from './ticketSerials.js'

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

// ---------- the door's own copy ----------

// numberOf, entryId, scalperStatusOf and ticketStatus are those of
// functions/lib/ticketEntries.js (functions/test/unit/consistency.test.js
// holds them to it)

// One ticket's number however it was typed: 0620 and 620 are the same
export const numberOf = (serial) => (/^\d+$/.test(serial) ? serial.replace(/^0+(?=\d)/, '') : serial)

// the entry document of a ticket
export const entryId = (stack, serial) => `${String(stack).replaceAll('/', '_')}#${numberOf(serial)}`

// The 黃牛紀錄 status covering a ticket, 'confirmed' | 'suspected' | null
export function scalperStatusOf(ticket, reports, missing = new Set()) {
  const orderId = ticket.orderId || ''
  const number = numberOf(ticket.serial)
  let status = null
  for (const report of reports) {
    if (!SCALPER_NOTICE_STATUSES.includes(report?.status)) continue
    const reportOrder = cleanOrderId(report.orderId)
    const byOrder = !!orderId && reportOrder === orderId
    const byNumber = (report.serials || []).some((serial) => typeof serial === 'string' && numberOf(cleanSerial(serial) || serial) === number) &&
      (!reportOrder || !orderId || reportOrder === orderId || missing.has(reportOrder))
    if (!byOrder && !byNumber) continue
    if (report.status === 'confirmed') return 'confirmed'
    status = 'suspected'
  }
  return status
}

// Whether a ticket may come in, in the order staff are told
export function ticketStatus({ scalper, cancelled, invalid, entry, order }) {
  if (scalper) return 'scalper'
  if (cancelled) return 'cancelled'
  if (invalid) return 'invalid'
  if (entry?.active) return 'entered'
  if (!order) return 'unregistered'
  if (order.paid !== true) return 'unpaid'
  return 'ok'
}

// The page's copy of ticketEntryIndex's answer ({ at, orders, reports,
// missing, rangesText }), to look tickets up in without asking:
//   at, orders   when it was made, and how many orders it has
//   known(serial)  'ticket' when the number is on an order, 'printed' when
//                  it is in the print run (`defaultRanges` where none is
//                  saved), '' when neither: most likely a misread
//   lookup(serials, entries)  what lookupTicketEntry would answer, [{ serial,
//                  tickets }], with `entries` the entries now active
//                  (Map of id → entry). As old as the copy: the page asks
//                  the functions as well.
export function createEntryIndex(data, { defaultRanges = '' } = {}) {
  const reports = Array.isArray(data?.reports) ? data.reports : []
  const missing = new Set(Array.isArray(data?.missing) ? data.missing : [])
  const orders = Array.isArray(data?.orders) ? data.orders : []
  // number → the tickets with it
  const byNumber = new Map()
  for (const entry of orders) {
    for (const group of entry.tickets || []) {
      for (const serial of group.serials || []) {
        const number = numberOf(serial)
        const ticket = { stack: group.stack, name: group.name, serial, orderId: entry.id, order: entry.order, cancelled: entry.cancelled === true, invalid: entry.invalid === true }
        if (byNumber.has(number)) byNumber.get(number).push(ticket)
        else byNumber.set(number, [ticket])
      }
    }
  }
  const { ranges } = parseSerialRanges(data?.rangesText || defaultRanges)

  // ticketsOn in the functions: a cancelled order's ticket is left out
  // where a live order has the same one (handed out again)
  const ticketsOf = (serial) => {
    const found = byNumber.get(numberOf(serial)) || []
    return found.filter((ticket) => !ticket.cancelled || !found.some((other) => !other.cancelled && other.stack === ticket.stack))
  }

  function describe(serial, entries) {
    const found = ticketsOf(serial)
    const tickets = found.length ? found : [{ stack: NO_STACK, name: '', serial, orderId: null, order: null, cancelled: false, invalid: false }]
    // an entry of this number while it was on no order counts for its tickets too
    const loose = entries?.get(entryId(NO_STACK, serial))
    return tickets.map((ticket) => {
      const id = entryId(ticket.stack, ticket.serial)
      const own = entries?.get(id)
      const entry = own?.active ? own : loose?.active ? loose : null
      const scalper = scalperStatusOf(ticket, reports, missing)
      return {
        id,
        stack: ticket.stack,
        name: ticket.name,
        serial: ticket.serial,
        status: ticketStatus({ scalper, cancelled: ticket.cancelled, invalid: ticket.invalid, entry, order: ticket.order }),
        scalper,
        cancelled: ticket.cancelled,
        invalid: ticket.invalid,
        order: ticket.order,
        entry
      }
    })
  }

  return {
    at: typeof data?.at === 'string' ? data.at : '',
    orders: orders.length,
    known(serial) {
      const clean = cleanSerial(serial)
      if (!clean) return ''
      if (byNumber.has(numberOf(clean))) return 'ticket'
      const number = /^\d+$/.test(clean) ? Number(clean) : NaN
      return ranges.some((range) => number >= range.from && number <= range.to) ? 'printed' : ''
    },
    lookup(serials, entries = new Map()) {
      return [...new Set((serials || []).map(cleanSerial).filter(Boolean))].map((serial) => ({ serial, tickets: describe(serial, entries) }))
    }
  }
}

// Whether two answers to a lookup say the same of what staff act on: the
// numbers, their tickets, and where each stands
export function sameLookup(a, b) {
  const brief = (results) => JSON.stringify((results || []).map((result) => [
    result.serial,
    (result.tickets || []).map((ticket) => [ticket.id, ticket.status, ticket.scalper || '', ticket.order?.id || '', ticket.entry?.active ? ticket.entry.id : ''])
  ]))
  return brief(a) === brief(b)
}

// ---------- the camera's reads ----------

// A number is looked up once the frames that read it weigh this much
// together, within AGREE_MS: two sure frames. No frame is taken alone, as a
// blurred one may read a wrong number, and the next frame is there a moment
// later.
export const AGREE_WEIGHT = 2
// a number neither on an order nor in the print run is likely a misread:
// one frame more
export const UNKNOWN_WEIGHT = 3
export const AGREE_MS = 2500
// the ticket just dealt with is not taken again for this long, while staff
// hand it back
export const REPEAT_MS = 5000

// How much a frame's read weighs, by Tesseract's confidence in it. On
// photos of real tickets (scripts/measure-ticket-ocr.mjs) all but a few
// right reads had 93 or more, and every wrong one 86 or less: a read below
// 90 counts for little, and none of them is believed without a frame of 90
// or more that reads the same.
export const SURE_CONFIDENCE = 90
export const readWeight = (confidence) => (confidence >= SURE_CONFIDENCE ? 1 : confidence >= 75 ? 0.3 : 0.15)

// Reads ({ serial, confidence, alternatives, wayKnown }) one by one, as
// add(read, now); returns the read to look up once it is sure, else null.
// `known(serial)` says what is known of a number (createEntryIndex's known),
// when anything is. skip(serial, now) leaves a ticket alone for REPEAT_MS
// (the one just dealt with), skips(read, now) says whether a read is of it;
// reset() forgets the reads so far.
export function createReadTracker({ known = null, agreeMs = AGREE_MS, repeatMs = REPEAT_MS } = {}) {
  let recent = []
  let skipped = { serial: '', key: '', until: 0 }
  // a read that does not know which way up it is may be the same ticket the
  // other way up
  const skips = (read, now = Date.now()) =>
    !!read?.serial && now < skipped.until && (read.wayKnown ? read.serial === skipped.serial : readKey(read.serial) === skipped.key)

  return {
    skips,
    add(read, now = Date.now()) {
      if (!read?.serial) return null
      const key = readKey(read.serial)
      if (skips(read, now)) return null
      recent = recent.filter((item) => now - item.at <= agreeMs)
      recent.push({ key, at: now, read, weight: readWeight(read.confidence) })

      const weights = new Map()
      for (const item of recent) weights.set(item.key, (weights.get(item.key) || 0) + item.weight)
      const weight = weights.get(key)
      const need = known && !known(read.serial) ? UNKNOWN_WEIGHT : AGREE_WEIGHT
      if (weight < need) return null
      // frames Tesseract is unsure of only back up one it is sure of
      if (!recent.some((item) => item.key === key && item.read.confidence >= SURE_CONFIDENCE)) return null
      // the frames disagree: another number has half as much behind it
      for (const [other, otherWeight] of weights) if (other !== key && otherWeight >= weight / 2) return null

      // of the frames that read it, one that knows which way up, the surest
      const same = recent.filter((item) => item.key === key).map((item) => item.read)
      const best = same.sort((a, b) => (b.wayKnown ? 1 : 0) - (a.wayKnown ? 1 : 0) || b.confidence - a.confidence)[0]
      recent = []
      return best
    },
    skip(serial, now = Date.now()) {
      skipped = { serial, key: readKey(serial), until: now + repeatMs }
      recent = []
    },
    reset() {
      recent = []
    }
  }
}

// the numbers to look a read up by: the read, then the others it may be
export const lookupSerials = (read) => [read.serial, ...(read.alternatives || [])].filter(Boolean).slice(0, MAX_LOOKUP_SERIALS)
