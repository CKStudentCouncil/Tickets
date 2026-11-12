// 紙本票號: the numbers printed on the paper tickets handed over at the
// desk (functions/lib/ticketSerials.js keeps them on the order). Paper
// tickets come in stacks (疊), each numbered on its own: one per ticket
// type, except that every type named …二售票… shares one stack. A desk
// hands them out in order, so the station offers the number after the last
// one it gave out, per stack, and staff only type when the stack says
// otherwise.

// SERIAL_PATTERN in functions/lib/ticketSerials.js
export const SERIAL_PATTERN = /^[A-Z0-9](?:[A-Z0-9-]{0,10}[A-Z0-9])?$/
export const SERIAL_MAX = 12
// every ticket type with this in its name is handed out from one stack
export const SHARED_STACK = '二售票'

// what staff typed, as it is kept: '' when it is not a ticket number
export function cleanSerial(value) {
  const serial = String(value ?? '').normalize('NFKC').toUpperCase().replace(/\s+/g, '').replace(/^(?:NO\.?|#|№)/, '')
  return SERIAL_PATTERN.test(serial) ? serial : ''
}

// Ticket numbers as typed, with spaces, commas or 、 between them: the
// numbers, each once, and the pieces that are not one
export function parseSerialList(text) {
  const serials = []
  const invalid = []
  for (const piece of String(text ?? '').split(/[\s,，、;；]+/).filter(Boolean)) {
    const serial = cleanSerial(piece)
    if (!serial) invalid.push(piece)
    else if (!serials.includes(serial)) serials.push(serial)
  }
  return { serials, invalid }
}

// the number `step` after this one on the stack: its last run of digits
// counted up, as wide as printed (0099 → 0100, A-099 → A-100); '' when it
// has no digits to count, or would grow too long
export function nextSerial(serial, step = 1) {
  const match = /^(.*?)(\d+)$/.exec(cleanSerial(serial))
  if (!match) return ''
  const [, prefix, digits] = match
  const next = `${prefix}${String(BigInt(digits) + BigInt(step)).padStart(digits.length, '0')}`
  return next.length <= SERIAL_MAX ? next : ''
}

// `count` numbers in a row from `first`; shorter when they cannot be counted
export function serialRun(first, count) {
  const run = []
  let serial = cleanSerial(first)
  while (serial && run.length < count) {
    run.push(serial)
    serial = nextSerial(serial)
  }
  return run
}

// ['0124', '0125', '0126', '0130'] → ['0124–0126', '0130']: numbers in a row
// read as one range
export function serialRanges(serials) {
  const ranges = []
  let from = ''
  let last = ''
  for (const serial of serials) {
    if (last && nextSerial(last) === serial) {
      last = serial
      continue
    }
    if (from) ranges.push(from === last ? from : `${from}–${last}`)
    from = last = serial
  }
  if (from) ranges.push(from === last ? from : `${from}–${last}`)
  return ranges
}

export const serialsText = (serials) => serialRanges(serials).join('、')

// the stack an order item's paper tickets come from; stackOf in
// functions/lib/ticketSerials.js
export function stackOf(item) {
  const name = typeof item?.name === 'string' ? item.name.trim() : ''
  if (name.includes(SHARED_STACK)) return { stack: SHARED_STACK, name: SHARED_STACK }
  const id = String(item?.ticketTypeId || item?.id || name || 'ticket')
  return { stack: id, name: name || id }
}

// [{ stack, name, count }]: the stacks an order's tickets come from, in the
// order of its items, and how many from each
export function orderStacks(order) {
  const stacks = new Map()
  for (const item of Array.isArray(order?.items) ? order.items : []) {
    const quantity = Number.isInteger(item?.quantity) && item.quantity > 0 ? item.quantity : 0
    if (!quantity) continue
    const { stack, name } = stackOf(item)
    const entry = stacks.get(stack) || { stack, name, count: 0 }
    entry.count += quantity
    stacks.set(stack, entry)
  }
  return [...stacks.values()]
}

// the numbers recorded on an order, [{ stack, name, serials }]; [] when none
export function recordedSerials(order) {
  if (!Array.isArray(order?.ticketSerials)) return []
  return order.ticketSerials
    .filter((group) => typeof group?.stack === 'string' && Array.isArray(group.serials) && group.serials.length)
    .map((group) => ({ stack: group.stack, name: group.name || group.stack, serials: group.serials.map(String) }))
}

// 二售票 0124–0125、一售票 0031: an order's numbers on one line (lists, Excel)
export function recordedSerialsText(order) {
  const groups = recordedSerials(order)
  return groups.map((group) => `${groups.length > 1 ? `${group.name} ` : ''}${serialsText(group.serials)}`).join('、')
}

// The numbers to hand over for an order, one row per stack:
// [{ stack, name, count, serials, source }]
//   next       { stack: number } the desk gives out next (its stacks)
//   overrides  { stack: [numbers] } staff typed for this order; [] records none
//   source     typed | next (offered from the stack) | none
export function plannedSerials(order, next = {}, overrides = {}) {
  return orderStacks(order).map((entry) => {
    const typed = overrides[entry.stack]
    if (Array.isArray(typed)) return { ...entry, serials: typed.slice(0, entry.count), source: typed.length ? 'typed' : 'none' }
    const serials = serialRun(next[entry.stack], entry.count)
    return { ...entry, serials, source: serials.length ? 'next' : 'none' }
  })
}

// the rows of an order already collected: what is recorded for each of its
// stacks, [] where nothing is
export function savedSerialRows(order) {
  const groups = recordedSerials(order)
  return orderStacks(order).map((entry) => ({
    ...entry,
    serials: groups.find((group) => group.stack === entry.stack)?.serials || [],
    source: 'saved'
  }))
}

// what updateOrderDelivery / updateOrderSerials take: [{ stack, serials }]
export const serialsRequest = (rows) => rows.filter((row) => row.serials.length).map(({ stack, serials }) => ({ stack, serials }))

// the desk's stacks after these numbers were handed over: each goes on
// from the last one given
export function advanceStacks(next, groups) {
  const result = { ...next }
  for (const group of groups) {
    const following = nextSerial(group.serials.at(-1) || '')
    if (following) result[group.stack] = following
  }
  return result
}

// 一售票 No. 0124 也記在王小明的訂單: numbers that are on another order too
export function duplicatesText(duplicates = []) {
  if (!duplicates.length) return ''
  const several = new Set(duplicates.map((entry) => entry.stack)).size > 1
  const parts = duplicates.map((entry) => `${several ? `${entry.name} ` : ''}No. ${entry.serial} 也記在${entry.customerName ? ` ${entry.customerName} 的訂單` : `訂單 ${entry.orderId}`}`)
  return `${[...new Set(parts)].join('；')}。請看一下手上的票，號碼不對就改`
}
