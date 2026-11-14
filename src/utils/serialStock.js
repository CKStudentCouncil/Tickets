// 票號清點 (/super_admin/serialstock): the paper tickets as printed, in ranges a
// super admin types (301-500 早鳥, 北一 1153～1256), set against the numbers
// the desk recorded on the orders it handed them out on (ticketSerials.js).
// It tells which number went to whom, which are still in the box, and which
// look wrong: a number on two orders, or on an order its range is not for
// (an 一售 number on an 早鳥 order, a 北一 number on a 中山 buyer's).
//
// Numbers are compared as numbers: the desk keeps what was typed, so one
// ticket may be recorded as 0302 and the next as 461.

import { SCHOOLS } from '../data/schools.js'
import { isInvalidOrder } from './invalidOrders.js'
import { orderStacks, recordedSerials, stackOf } from './ticketSerials.js'

export const RANGE_TEXT_MAX = 2000

// What 票號清點 starts from until a list is saved, and what 入場驗票 takes
// for the print run until then: this year's
export const DEFAULT_RANGES_TEXT = `301-500 早鳥
501-1100 一售
師大附中 1101～1152
北一 1153～1256
中山 1257～1366
景美 1367～1469
成功 1470～1526`
export const RANGE_LINES_MAX = 40
export const RANGE_SIZE_MAX = 5000
const NUMBER_DIGITS_MAX = 9

// one number to another; NFKC has already made ～ and － into ~ and -
const SPAN = /(\d+)\s*(?:-|~|〜|–|—|−|至|到)\s*(\d+)/
const SINGLE = /\d+/
// what is left around the numbers that is not part of the label
const EDGES = /^[\s:：,，.、;；()[\]（）【】「」~-]+|[\s:：,，.、;；()[\]（）【】「」~-]+$/g

// The ranges as typed, one a line, the label before or after the numbers
// (301-500早鳥, 師大附中 1101～1152, 1527 補印):
// { ranges: [{ line, from, to, label }], errors: [{ line, text, message }] }
export function parseSerialRanges(text) {
  const ranges = []
  const errors = []
  String(text ?? '').split(/\r?\n/).forEach((raw, index) => {
    const line = raw.normalize('NFKC').trim()
    if (!line) return
    const fail = (message) => errors.push({ line: index + 1, text: raw.trim(), message })
    const match = SPAN.exec(line) || SINGLE.exec(line)
    if (!match) return fail('這行要有號碼，例如 301-500 早鳥')
    const first = match[1] ?? match[0]
    const last = match[2] ?? match[0]
    if (first.length > NUMBER_DIGITS_MAX || last.length > NUMBER_DIGITS_MAX) return fail('號碼太長')
    const from = Number(first)
    const to = Number(last)
    const label = `${line.slice(0, match.index)} ${line.slice(match.index + match[0].length)}`
      .replace(EDGES, '')
      .replace(/\s+/g, ' ')
    if (from > to) return fail('起號比迄號大')
    if (to - from + 1 > RANGE_SIZE_MAX) return fail(`一段最多 ${RANGE_SIZE_MAX} 張`)
    const overlap = ranges.find((range) => from <= range.to && range.from <= to)
    if (overlap) return fail(`和第 ${overlap.line} 行的 ${overlap.from}–${overlap.to} 重疊`)
    if (ranges.length >= RANGE_LINES_MAX) return fail(`最多 ${RANGE_LINES_MAX} 段`)
    ranges.push({ line: index + 1, from, to, label })
  })
  return { ranges, errors }
}

// the short names a range may give a school by
const SCHOOL_NICKNAMES = {
  建國中學: ['建中'],
  北一女中: ['北一'],
  中山女高: ['中山'],
  景美女中: ['景美'],
  成功高中: ['成功'],
  師大附中: ['附中'],
  其他學校或社會人士: ['社會人士']
}

// The values of the candidates named in the label, by any of their names.
// Of two found at the same words (建中 inside 建中老師), only the longer
function named(label, candidates) {
  const found = []
  for (const { value, names } of candidates) {
    const hit = names.filter((name) => label.includes(name)).sort((a, b) => b.length - a.length)[0]
    if (hit) found.push({ value, hit })
  }
  return found
    .filter((entry) => !found.some((other) => other.hit.length > entry.hit.length && other.hit.includes(entry.hit)))
    .map((entry) => entry.value)
}

// What a range's label says its tickets are for:
//   stacks   [{ stack, name }] the ticket types (stacks, ticketSerials.js)
//   schools  the buyers' schools
// Either is empty when the label names none: any is fine. A stack is named
// by its name with or without the last 票 (早鳥, 一售票, 二售)
export function rangeTargets(label, ticketTypes = []) {
  const stacks = new Map()
  for (const type of ticketTypes) {
    const { stack, name } = stackOf(type)
    if (stacks.has(stack)) continue
    const names = [name, name.replace(/票$/, '')].filter((entry) => entry.length >= 2)
    stacks.set(stack, { value: { stack, name }, names })
  }
  const schools = SCHOOLS.map((school) => ({ value: school, names: [school, ...(SCHOOL_NICKNAMES[school] || [])] }))
  const text = String(label ?? '')
  return { stacks: named(text, [...stacks.values()]), schools: named(text, schools) }
}

// 早鳥票・全部學校: what a range is for, as people read it
export function targetsText(targets) {
  const stacks = targets.stacks.length ? targets.stacks.map((entry) => entry.name).join('、') : '全部票種'
  const schools = targets.schools.length ? targets.schools.join('、') : '全部學校'
  return `${stacks}・${schools}`
}

const hasTargets = (targets) => targets.stacks.length > 0 || targets.schools.length > 0

// the number printed on the ticket: 0302 and 302 are one; null for one with
// letters (A-0124), which has no place in a range
export function serialNumber(serial) {
  const text = String(serial ?? '').trim()
  return /^\d+$/.test(text) && text.length <= NUMBER_DIGITS_MAX ? Number(text) : null
}

// [315, 316, 317, 333] → ['315–317', '333']
export function numberRanges(numbers) {
  const ranges = []
  let from = null
  let last = null
  const close = () => {
    if (from !== null) ranges.push(from === last ? String(from) : `${from}–${last}`)
  }
  for (const number of numbers) {
    if (last !== null && number === last + 1) {
      last = number
      continue
    }
    close()
    from = last = number
  }
  close()
  return ranges
}

export const numbersText = (numbers) => numberRanges(numbers).join('、')

// A ticket whose order was cancelled or made invalid (無效訂單): handed out,
// but not to be let in
export const isVoidOrder = (order) => !!order?.cancelled || isInvalidOrder(order)

// The states a number is in, in the order the page shows them
export const SERIAL_STATES = {
  out: '已發出',
  void: '訂單無效',
  check: '待確認',
  left: '未發出'
}

// why a record does not belong in a range for these targets: [] when it does
function misfits(record, targets) {
  const reasons = []
  if (targets.stacks.length && !targets.stacks.some((entry) => entry.stack === record.stack)) {
    reasons.push(`記在${record.name}的訂單`)
  }
  if (targets.schools.length && !targets.schools.includes(record.order.school)) {
    reasons.push(`買家是${record.order.school || '沒填學校的人'}`)
  }
  return reasons
}

// The reasons a number in a range needs a look ([] when none) and its state
export function numberState(records, targets) {
  if (!records.length) return { state: 'left', reasons: [] }
  const reasons = []
  if (records.length > 1) reasons.push(`記在 ${records.length} 筆訂單`)
  for (const record of records) reasons.push(...misfits(record, targets))
  if (reasons.length) return { state: 'check', reasons: [...new Set(reasons)] }
  return { state: isVoidOrder(records[0].order) ? 'void' : 'out', reasons }
}

// A range's own orders, those its targets name: how many tickets they took,
// how many were collected or are still to be, and the collected ones whose
// numbers were not all recorded, which is where the numbers still in the
// box but not in hand went. missing holds those per order and stack, so the
// total over ranges that share orders counts each ticket once
function salesOf(orders, targets) {
  const sales = { sold: 0, delivered: 0, waiting: 0, blocked: 0, unrecordedTickets: 0, unrecorded: [], missing: [] }
  for (const order of orders) {
    if (order.cancelled) continue
    if (targets.schools.length && !targets.schools.includes(order.school)) continue
    const stacks = orderStacks(order)
      .filter((entry) => !targets.stacks.length || targets.stacks.some((target) => target.stack === entry.stack))
    const count = stacks.reduce((total, entry) => total + entry.count, 0)
    if (!count) continue
    sales.sold += count
    if (order.delivered === true) {
      sales.delivered += count
      const groups = recordedSerials(order)
      const recorded = groups
        .filter((group) => stacks.some((entry) => entry.stack === group.stack))
        .reduce((total, group) => total + group.serials.length, 0)
      for (const entry of stacks) {
        const typed = groups
          .filter((group) => group.stack === entry.stack)
          .reduce((total, group) => total + group.serials.length, 0)
        if (typed < entry.count) sales.missing.push({ key: `${order.id}|${entry.stack}`, count: entry.count - typed })
      }
      if (recorded < count) {
        sales.unrecorded.push({ order, count, recorded })
        sales.unrecordedTickets += count - recorded
      }
    } else if (isInvalidOrder(order)) {
      sales.blocked += count
    } else {
      sales.waiting += count
    }
  }
  return sales
}

const emptyCounts = () => Object.fromEntries(Object.keys(SERIAL_STATES).map((state) => [state, 0]))

// Every range against the orders (cancelled ones with cancelled: true):
//   records   Map number → [{ order, stack, name, serial }], every recorded
//             number, in a range or not
//   sections  per range: { …range, targets, size, states (one per number,
//             from `from` on), counts, left, voided (the numbers on void
//             orders), checks: [{ number, records, reasons }], foreign
//             (how many checks are on no order the range is for), sales
//             (null when the label names nothing) }
//   outside   [{ number, records }] recorded numbers in no range
//   lettered  records whose number has letters
//   totals    counts over every range, size, and unrecorded: the tickets
//             collected without their number, each once
export function serialStock(ranges, orders, ticketTypes = []) {
  const records = new Map()
  const lettered = []
  for (const order of orders) {
    for (const group of recordedSerials(order)) {
      for (const serial of group.serials) {
        const record = { order, stack: group.stack, name: group.name, serial }
        const number = serialNumber(serial)
        if (number === null) {
          lettered.push(record)
          continue
        }
        if (!records.has(number)) records.set(number, [])
        records.get(number).push(record)
      }
    }
  }

  const totals = { size: 0, unrecorded: 0, ...emptyCounts() }
  const sections = ranges.map((range) => {
    const targets = rangeTargets(range.label, ticketTypes)
    const counts = emptyCounts()
    const states = []
    const left = []
    const voided = []
    const checks = []
    // numbers recorded only on orders the range is not for
    let foreign = 0
    for (let number = range.from; number <= range.to; number++) {
      const found = records.get(number) || []
      const { state, reasons } = numberState(found, targets)
      states.push(state)
      counts[state] += 1
      if (state === 'left') left.push(number)
      if (state === 'void') voided.push(number)
      if (state === 'check') {
        checks.push({ number, records: found, reasons })
        if (found.every((record) => misfits(record, targets).length)) foreign += 1
      }
    }
    const size = range.to - range.from + 1
    totals.size += size
    for (const state of Object.keys(counts)) totals[state] += counts[state]
    return {
      ...range,
      targets,
      size,
      states,
      counts,
      left,
      voided,
      checks,
      foreign,
      sales: hasTargets(targets) ? salesOf(orders, targets) : null
    }
  })

  const missing = new Map()
  for (const section of sections) {
    for (const entry of section.sales?.missing || []) missing.set(entry.key, entry.count)
  }
  totals.unrecorded = [...missing.values()].reduce((total, count) => total + count, 0)

  const inRange = (number) => ranges.some((range) => number >= range.from && number <= range.to)
  const outside = [...records.entries()]
    .filter(([number]) => !inRange(number))
    .sort(([a], [b]) => a - b)
    .map(([number, found]) => ({ number, records: found }))

  return { records, sections, outside, lettered, totals }
}

// The section a number is in, or null
export const sectionOf = (stock, number) =>
  stock.sections.find((section) => number >= section.from && number <= section.to) || null

// Why a range's numbers are still in the box, as terms that add up to
// left: [{ key, label, count, sign }]; null when the range has no sales to
// compare, or the numbers don't add up (more recorded than its orders hold).
//   waiting     its orders not collected yet
//   blocked     its 無效訂單 not collected, which never will be
//   unrecorded  collected without the number recorded
//   unsold      no order holds them
//   foreign     taken away: its numbers recorded on other ranges' orders,
//               so out of the box though no order of its own holds them
//   misplaced   what is left: a ticket handed out but recorded twice, or
//               under another number
export function leftBreakdown(section) {
  const { sales } = section
  if (!sales) return null
  const terms = [
    { key: 'waiting', label: '未領', count: sales.waiting },
    { key: 'blocked', label: '無效訂單未領', count: sales.blocked },
    { key: 'unrecorded', label: '已領沒記票號', count: sales.unrecordedTickets },
    { key: 'unsold', label: '沒賣出', count: Math.max(0, section.size - sales.sold) }
  ]
  const foreign = section.foreign || 0
  const misplaced = section.left.length - terms.reduce((total, term) => total + term.count, 0) + foreign
  if (misplaced < 0) return null
  terms.push({ key: 'misplaced', label: '記錯或重複', count: misplaced })
  terms.push({ key: 'foreign', label: '記在別段的訂單', count: foreign, sign: -1 })
  return terms.filter((term) => term.count > 0).map((term) => ({ sign: 1, ...term }))
}
