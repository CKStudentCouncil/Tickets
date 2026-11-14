// 紙本票號: the numbers printed on the paper tickets handed over when an
// order is collected, kept on the order so a ticket found later (a
// scalper's) leads back to who collected it. Staff record them at the desk
// (orderActions.js). Collecting needs one for every ticket handed over
// (missingSerials), and a number already on another order is recorded all
// the same and reported back: staff are told what is in their hand, not
// the other way round.
//
// Paper tickets come in stacks (疊), each numbered on its own: one per
// ticket type, except that every type named …二售票… shares one stack.
//
//   orders/{id}.ticketSerials  [{ stack, name, serials: ['0124', '0125'] }]
//                              one entry per stack the order took from
//   orders/{id}.serialKeys     ['{stack}#0124', …] of the same numbers, for
//                              finding the orders a number is recorded on
import { db, HttpsError } from './common.js'
import { MAX_TICKETS_PER_ORDER } from './orderValidation.js'

// SERIAL_PATTERN in src/utils/ticketSerials.js: digits, with letters and
// hyphens for a printed prefix (A-0124)
export const SERIAL_PATTERN = /^[A-Z0-9](?:[A-Z0-9-]{0,10}[A-Z0-9])?$/
// every ticket type with this in its name is handed out from one stack
export const SHARED_STACK = '二售票'

// the stack an order item's paper tickets come from; stackOf in
// src/utils/ticketSerials.js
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

// the order's recorded numbers as [{ stack, name, serials }], [] when none
export function serialsOf(order) {
  if (!Array.isArray(order?.ticketSerials)) return []
  return order.ticketSerials
    .filter((group) => typeof group?.stack === 'string' && Array.isArray(group.serials) && group.serials.length)
    .map((group) => ({
      stack: group.stack,
      name: typeof group.name === 'string' ? group.name : group.stack,
      serials: group.serials.filter((serial) => typeof serial === 'string')
    }))
}

export const serialKeysOf = (groups) => groups.flatMap((group) => group.serials.map((serial) => `${group.stack}#${serial}`))

// two lists of recorded numbers are the same (names aside)
export const sameSerials = (a, b) =>
  JSON.stringify(a.map(({ stack, serials }) => [stack, serials])) === JSON.stringify(b.map(({ stack, serials }) => [stack, serials]))

const INVALID = '票號資料無效，請重新整理後再試'

// data.ticketSerials as staff sent it, [{ stack, serials }]: null when not
// given, else the numbers by stack (the order's own stacks, at most one
// number per ticket, none twice in a stack); [] records none
export function serialsInput(value, order) {
  if (value === undefined || value === null) return null
  if (!Array.isArray(value) || value.length > MAX_TICKETS_PER_ORDER) throw new HttpsError('invalid-argument', INVALID)
  const given = new Map()
  for (const group of value) {
    if (typeof group?.stack !== 'string' || !Array.isArray(group.serials) || given.has(group.stack)) {
      throw new HttpsError('invalid-argument', INVALID)
    }
    const serials = group.serials.map((serial) => (typeof serial === 'string' ? serial.normalize('NFKC').trim().toUpperCase() : ''))
    if (serials.some((serial) => !SERIAL_PATTERN.test(serial))) {
      throw new HttpsError('invalid-argument', '票號格式不正確：請輸入票上的號碼（最多 12 個英數字）')
    }
    if (new Set(serials).size !== serials.length) throw new HttpsError('invalid-argument', '同一疊的票號不能重複')
    given.set(group.stack, serials)
  }
  const groups = []
  for (const { stack, name, count } of orderStacks(order)) {
    const serials = given.get(stack)
    given.delete(stack)
    if (!serials?.length) continue
    if (serials.length > count) throw new HttpsError('invalid-argument', `${name}的票號比這筆訂單的張數多`)
    groups.push({ stack, name, serials })
  }
  // a stack the order has no ticket from
  if ([...given.values()].some((serials) => serials.length)) throw new HttpsError('invalid-argument', INVALID)
  return groups
}

// [{ stack, name, missing }]: the stacks of the order with fewer numbers in
// `groups` (serialsInput's) than tickets; [] when every ticket has one
export function missingSerials(order, groups = []) {
  return orderStacks(order)
    .map(({ stack, name, count }) => ({ stack, name, missing: count - (groups.find((group) => group.stack === stack)?.serials.length || 0) }))
    .filter((entry) => entry.missing > 0)
}

// [{ stack, name, serial, orderId, customerName }]: other orders these
// numbers are already recorded on. Read in the caller's transaction, before
// its writes
export async function serialDuplicates(tx, groups, orderId) {
  const keys = serialKeysOf(groups)
  if (!keys.length) return []
  const wanted = new Set(keys)
  const found = new Map()
  // array-contains-any takes 30 values at most
  for (let from = 0; from < keys.length; from += 30) {
    const part = keys.slice(from, from + 30)
    const snapshot = await tx.get(db.collection('orders').where('serialKeys', 'array-contains-any', part).limit(part.length + 1))
    snapshot.docs.forEach((doc) => found.set(doc.id, doc))
  }
  return [...found.values()]
    .filter((doc) => doc.id !== orderId)
    .flatMap((doc) => {
      const order = doc.data()
      return serialsOf(order).flatMap((group) => group.serials
        .filter((serial) => wanted.has(`${group.stack}#${serial}`))
        .map((serial) => ({
          stack: group.stack,
          name: group.name,
          serial,
          orderId: doc.id,
          customerName: typeof order.customerName === 'string' ? order.customerName : ''
        })))
    })
}
