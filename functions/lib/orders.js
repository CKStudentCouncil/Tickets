import * as functions from 'firebase-functions/v1'
import { onCall } from 'firebase-functions/v2/https'
import { FieldValue } from 'firebase-admin/firestore'
import { randomBytes, randomInt } from 'node:crypto'

import { db, HttpsError, assertRole, getRoleRank } from './common.js'
import { REGION, SCHOOL_CODES, SHOP_OPEN_AT } from './constants.js'
import { getTaiwanDateKey, parseTaipeiDateTime } from './time.js'
import {
  ORDER_ID_PATTERN,
  SHARD_COUNT,
  TICKET_TYPE_ID_PATTERN,
  allocateStock,
  checkSaleOpen,
  checkExcludedTypes,
  checkTicketType,
  getBuyerType,
  isAdminOnlyType,
  isEduAccount,
  getStudentOnlyUntil,
  generateOrderId,
  getAvailable,
  getBuyerKey,
  getCurrentCaps,
  getPersonKey,
  getStockLimit,
  isValidRequestId,
  planShardCaps,
  planShards,
  sanitizeOrderInput,
  sharesPersonWithOtherAccount
} from './orderValidation.js'
import { CREATE_ORDER_MIN_INSTANCES, GATE_PASS, ORDER_LIMIT_PER_ACCOUNT } from './params.js'
import { CHECKOUT_ACTION, TURNSTILE_SECRET, checkTurnstile } from './turnstile.js'
import { enqueueOrderConfirmation, enqueueManualOrderResend } from './mailQueue.js'
import {
  STOCK_GATE_SECRETS, admitToStock, giveBackToStock, resetStockGate, seedStockGate, settleHold, stockGateOn
} from './stockGate.js'
import { GatePassError, sameQuantities, verifyGatePass } from './gatePass.js'
import { gateOutcome, withCheckoutLog } from './checkoutLog.js'

const ORDER_ID_ATTEMPTS = 3
// other accounts' orders one order lists under its name and birthday (一人一帳號)
const SAME_PERSON_LIMIT = 20
// Tries at the stock before giving up, each after a fresh look at the shards:
// when the locked shards filled up meanwhile or another checkout won the lock
const STOCK_ATTEMPTS = 8
// The first ones are one transaction attempt each, after a short random wait
// (up to 100, 200, 400 ms...). Firestore's own retries wait 1 s, 1.5 s,
// 2.3 s... on the same shards, but keep the checkout's place in the lock
// queue, so the later tries use them and a checkout that keeps losing still
// gets through.
const FAST_STOCK_ATTEMPTS = 4
const FAST_RETRY_MS = 25
const LATE_TX_ATTEMPTS = 5
// No new try after this long, well within the function timeout
const STOCK_RETRY_MS = 20 * 1000
const RATE_WINDOW_MS = 10 * 60 * 1000
// How long a passed Turnstile check covers retries of the same checkout
const TURNSTILE_PASS_MS = 10 * 60 * 1000
const DEFINITE_ORDER_ERRORS = new Set(['invalid-argument', 'failed-precondition', 'permission-denied', 'resource-exhausted'])

// Documents written only by these functions (denied to clients by the rules):
//   ticketSales/{ticketTypeId}/shards/{k}  { sold } — stock counters, see SHARD_COUNT
//   ticketSales/{ticketTypeId}      { sold, shardCaps } — legacy counter of orders
//                                   placed before the shards (still counts against
//                                   stock) and how many each shard may sell
//   buyerPurchases/{sha256(email)}  { quantities: { [ticketTypeId]: n } }, per account email
//   personPurchases/{sha256(姓名|生日)}  { accounts: { [buyerKey]: { [ticketTypeId]: n } } } —
//                                   which accounts hold tickets under one name and
//                                   birthday (一人一帳號, sharesPersonWithOtherAccount)
//   orderRequests/{requestId}       { userId, orderId } or owned rejection — checkout recovery
//   rateLimits/{uid}_{slot}         { count }  — only when ORDER_LIMIT_PER_ACCOUNT > 0
//   turnstilePasses/{requestId}     { uid } — only when ENFORCE_TURNSTILE is on
//   stockReleases/{orderId}         marks a deleted order as already released
//   settings/ticketSoldOut          { [ticketTypeId]: stock } — staff only,
//                                   the limited types found sold out at that stock,
//                                   for the 售罄 label (settings/storefront has it
//                                   for the public, storefront.js); a release
//                                   clears its types, a stock change makes the
//                                   entry stale

class OrderIdTaken extends Error {}
// The shards chosen from the unlocked look filled up before they were locked
class ShardsTaken extends Error {}

function rejectedRequestError(request, account) {
  if (request.userId !== account.uid) {
    return new HttpsError('invalid-argument', '訂單請求無效，請重新送出')
  }
  const code = DEFINITE_ORDER_ERRORS.has(request.errorCode) ? request.errorCode : 'failed-precondition'
  return new HttpsError(code, request.errorMessage || '這次訂單未成立，請重新送出', { checkoutRejected: true })
}

function missingRequestOrderError(request, account) {
  return request.userId === account.uid
    ? new HttpsError('not-found', '原訂單已取消，請重新建立訂單', { checkoutRejected: true })
    : new HttpsError('invalid-argument', '訂單請求無效，請重新送出')
}

// A final logical rejection must also fence any in-flight checkout with this
// request ID. Resolve a committed order first; otherwise the tombstone and the
// checkout compete on the same transaction read, so only one can commit.
async function finishRejectedRequest(requestRef, account, error) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(requestRef)
    const request = snap.data() || {}
    if (request.status === 'rejected') return { error: rejectedRequestError(request, account) }
    if (request.userId && request.userId !== account.uid) {
      return { error: new HttpsError('invalid-argument', '訂單請求無效，請重新送出') }
    }
    if (request.orderId) {
      const previous = await tx.get(db.doc(`orders/${request.orderId}`))
      if (previous.exists) {
        return previous.data().userId === account.uid
          ? { result: { status: 200, id: previous.id } }
          : { error: new HttpsError('invalid-argument', '訂單請求無效，請重新送出') }
      }
      // A deleted order resolves this checkout as cancelled. Keep its marker
      // so an old retry cannot resurrect it, even after stock is available.
      return { error: missingRequestOrderError(request, account) }
    }
    const rejected = {
      userId: account.uid,
      status: 'rejected',
      errorCode: error.code,
      errorMessage: error.message,
      createdAt: FieldValue.serverTimestamp()
    }
    tx.set(requestRef, rejected)
    return { error: rejectedRequestError(rejected, account) }
  })
}
// Firestore aborted the transaction: another one held the locks it needed
export const isContention = (error) => error?.code === 10 || error?.code === 'aborted'
// Firestore could not be reached for this attempt (gRPC UNAVAILABLE)
export const isUnavailable = (error) => error?.code === 14

const ALL_SHARDS = Array.from({ length: SHARD_COUNT }, (_, k) => k)
// also used by seller registrations (sellers.js), which take from the same stock
export const settingsRef = db.doc('settings/ticketTypes')
export const legacyRef = (ticketTypeId) => db.doc(`ticketSales/${ticketTypeId}`)
export const shardRef = (ticketTypeId, k) => db.doc(`ticketSales/${ticketTypeId}/shards/${k}`)
export const soldOutRef = db.doc('settings/ticketSoldOut')
const soldOf = (snap) => Number(snap.data()?.sold || 0)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function ticketTypesOf(settingsSnap) {
  return new Map(
    (settingsSnap.data()?.types || [])
      .filter((type) => type?.id)
      .map((type) => [String(type.id), type])
  )
}

export function ticketTypeOf(ticketTypes, id) {
  const ticketType = ticketTypes.get(id)
  if (!ticketType) throw new HttpsError('invalid-argument', `無效的票種：${id}`)
  return ticketType
}

// `soldOut` (not sent to the buyer) keeps the stock gate's tickets taken:
// a checkout turned away for lack of stock does not give them back
const soldOutError = (ticketType) =>
  Object.assign(new HttpsError('resource-exhausted', `${ticketType.name}剩餘票量不足`), { soldOut: true })
// the stock gate counted too few left; it knows no ticket type names
const gateSoldOutError = () => Object.assign(new HttpsError('resource-exhausted', '所選票種剩餘票量不足'), { soldOut: true })

// Shared with the stock gate Worker (/worker), which signs the passes
export const GATE_PASS_SECRET = 'GATE_PASS_SECRET'

// With GATE_PASS on, the Worker has already taken this checkout's tickets
// from the counts in Redis; its pass stands in for admitToStock's answer.
// Without a pass the browser was told 售完 by the Worker (it calls
// createOrder without one only to recover a checkout that may have
// committed, which the requestId lookup before this answers), so it is
// turned away as sold out. A pass is only good for its own account,
// checkout and quantities.
export async function admitByPass(token, { account, requestId, quantities }) {
  if (!token) throw gateSoldOutError()
  let claims
  try {
    claims = await verifyGatePass(token, process.env[GATE_PASS_SECRET])
  } catch (error) {
    if (!(error instanceof GatePassError)) throw error
    console.warn('[createOrder] gate pass refused:', error.message)
    throw new HttpsError('permission-denied', '購票憑證無效或已過期，請重新送出')
  }
  if (claims.sub !== account.uid || !requestId || claims.rid !== requestId ||
      !sameQuantities(claims.q, Object.fromEntries(quantities))) {
    throw new HttpsError('permission-denied', '購票憑證與這筆訂單不符，請重新送出')
  }
  if (!claims.held) return null
  const missing = claims.miss && typeof claims.miss === 'object' ? claims.miss : {}
  return { admitted: true, holdId: claims.rid, missing: Object.keys(missing), generations: missing }
}

// Records types ({ id, stock }) as sold out at their stock. Best effort: if it
// fails, the storefront keeps saying 販售中 and createOrder still turns buyers away.
async function markSoldOut(types) {
  if (types.length === 0) return
  try {
    await soldOutRef.set(Object.fromEntries(types.map(({ id, stock }) => [id, stock])), { merge: true })
  } catch (error) {
    console.error('[createOrder] could not mark sold out:', error)
  }
}

// Released tickets put these types back on sale
export function clearSoldOut(tx, ticketTypeIds) {
  if (ticketTypeIds.length === 0) return
  tx.set(soldOutRef, Object.fromEntries(ticketTypeIds.map((id) => [id, FieldValue.delete()])), { merge: true })
}

// The stored shard caps of a limited type, or null when they must be planned again
function currentCapsOf(legacySnap, stock) {
  return getCurrentCaps(legacySnap.data()?.shardCaps, getAvailable(stock, soldOf(legacySnap)))
}

// Plans the caps of every limited type whose stored ones are out of date.
// Simultaneous calls race on the same documents; Firestore's own retries keep
// each one's place, and once one has planned the caps the others find nothing
// to do.
function planStaleCaps() {
  return db.runTransaction(async (tx) => {
    const limited = [...ticketTypesOf(await tx.get(settingsRef))]
      .filter(([id, ticketType]) => TICKET_TYPE_ID_PATTERN.test(id) && getStockLimit(ticketType) !== null)
    if (limited.length === 0) return

    const legacySnaps = await tx.getAll(...limited.map(([id]) => legacyRef(id)))
    const stale = limited
      .map(([id, ticketType], i) => ({ id, stock: getStockLimit(ticketType), legacySnap: legacySnaps[i] }))
      .filter(({ stock, legacySnap }) => !currentCapsOf(legacySnap, stock))
    if (stale.length === 0) return

    const shardSnaps = await tx.getAll(...stale.flatMap(({ id }) => ALL_SHARDS.map((k) => shardRef(id, k))))
    stale.forEach(({ stock, legacySnap }, i) => {
      const available = getAvailable(stock, soldOf(legacySnap))
      const sold = shardSnaps.slice(i * SHARD_COUNT, (i + 1) * SHARD_COUNT).map(soldOf)
      tx.set(legacySnap.ref, { shardCaps: { available, caps: planShardCaps(available, sold) } }, { merge: true })
    })
  })
}

// The buyer's staff rank, read only when the order has a 測試票 (only staff
// may buy one), so other checkouts read nothing more. `getRank` reads it
// once per checkout.
async function roleRankFor(ticketTypes, ticketTypeIds, getRank) {
  return ticketTypeIds.some((id) => isAdminOnlyType(ticketTypes.get(id))) ? getRank() : 0
}

// Unlocked look before the transaction, so a sold-out type turns buyers away
// without opening one and the transaction locks only shards with room.
// Returns null when this requestId was already resolved (the transaction
// returns the order or rejection), otherwise { chosen, emptied }: chosen is
// { [ticketTypeId]: shards to lock } for the limited types, emptied the types
// ({ id, stock }) this order takes the last tickets of, to mark sold out once
// it commits. Throws the errors the transaction would for unknown types,
// types not on sale or not for this buyer, and sold-out types (marking those
// with nothing left). Caps that are out of date are planned first: the
// transaction would otherwise lock every shard to plan them, and every
// checkout at once would fight over all of them. `seed` maps the types the
// stock gate has no count for to the generation it reported; their counts are
// set from this look (once), unless the type was reset since.
async function chooseShards({ ticketTypeIds, quantities, requestRef, order, account, getRank, seed, planned = false }) {
  const refs = [settingsRef, soldOutRef, ...ticketTypeIds.map(legacyRef), ...(requestRef ? [requestRef] : [])]
  const [settingsSnap, soldOutSnap, ...snaps] = await db.getAll(...refs)
  const legacySnaps = snaps.slice(0, ticketTypeIds.length)
  if (requestRef && snaps.at(-1).exists) return null

  const ticketTypes = ticketTypesOf(settingsSnap)
  const roleRank = await roleRankFor(ticketTypes, ticketTypeIds, getRank)
  const now = new Date()
  const limited = []

  ticketTypeIds.forEach((id, i) => {
    const ticketType = ticketTypeOf(ticketTypes, id)
    checkSaleOpen(ticketType, {
      now,
      school: order.school,
      email: account.email,
      studentConfirmed: order.studentConfirmed,
      studentDeclared: order.studentDeclared,
      roleRank
    })
    const stock = getStockLimit(ticketType)
    if (stock !== null) limited.push({ id, ticketType, stock, legacySnap: legacySnaps[i] })
  })
  if (limited.length === 0) return { chosen: {}, emptied: [] }
  if (!planned && limited.some(({ stock, legacySnap }) => !currentCapsOf(legacySnap, stock))) {
    await planStaleCaps()
    return chooseShards({ ticketTypeIds, quantities, requestRef, order, account, getRank, seed, planned: true })
  }

  const shardSnaps = await db.getAll(...limited.flatMap(({ id }) => ALL_SHARDS.map((k) => shardRef(id, k))))

  const looks = limited.map(({ id, ticketType, stock, legacySnap }, i) => {
    const sold = shardSnaps.slice(i * SHARD_COUNT, (i + 1) * SHARD_COUNT).map(soldOf)
    const caps = currentCapsOf(legacySnap, stock) || planShardCaps(getAvailable(stock, soldOf(legacySnap)), sold)
    const left = caps.reduce((sum, cap, k) => sum + Math.max(0, cap - sold[k]), 0)
    const shards = planShards({ caps, sold, quantity: quantities.get(id), random: randomInt })
    return { id, ticketType, stock, left, shards }
  })
  const unseeded = looks
    .filter(({ id }) => seed?.has(id))
    .map(({ id, left }) => ({ id, left, generation: seed.get(id) }))
  if (unseeded.length > 0) {
    unseeded.forEach(({ id }) => seed.delete(id))
    await seedStockGate(unseeded)
  }

  const marked = soldOutSnap.data() || {}
  const unmarked = looks.filter(({ id, stock, left }) => left <= quantities.get(id) && marked[id] !== stock)

  const short = looks.find(({ shards }) => !shards)
  if (short) {
    await markSoldOut(unmarked.filter(({ left }) => left === 0))
    throw soldOutError(short.ticketType)
  }

  return { chosen: Object.fromEntries(looks.map(({ id, shards }) => [id, shards])), emptied: unmarked }
}

// Counts each item's tickets in its shards; returns { [ticketTypeId]: { [k]: n } }.
// A limited type locks only the shards chooseShards picked and sells each up
// to its cap in ticketSales/{id}.shardCaps, throwing ShardsTaken when they
// filled up meanwhile. When the caps are missing or were planned for another
// stock, every shard is locked and the caps planned again from what each has
// sold; so is a type chooseShards did not plan. Locking every shard makes
// "sold out" final. Unlimited types read nothing: they add to a random shard,
// which makes stored caps out of date, so those are dropped.
export async function reserveStock(tx, items, ticketTypes, legacySnaps, chosen) {
  const plans = items.map((item, index) => {
    const legacySnap = legacySnaps[index]
    const ticketType = ticketTypes.get(item.id)
    const stock = getStockLimit(ticketType)
    if (stock === null) return { item, legacySnap, allocation: { [randomInt(SHARD_COUNT)]: item.quantity } }

    const caps = currentCapsOf(legacySnap, stock)
    const shards = caps && chosen[item.id] ? chosen[item.id] : ALL_SHARDS
    return { item, legacySnap, ticketType, available: getAvailable(stock, soldOf(legacySnap)), caps, shards }
  })
  const limited = plans.filter((plan) => !plan.allocation)
  const refs = limited.flatMap((plan) => plan.shards.map((k) => shardRef(plan.item.id, k)))
  const snaps = refs.length > 0 ? await tx.getAll(...refs) : []

  let next = 0
  for (const plan of limited) {
    const sold = plan.shards.map(() => soldOf(snaps[next++]))
    if (!plan.caps) {
      plan.caps = planShardCaps(plan.available, sold)
      tx.set(plan.legacySnap.ref, { shardCaps: { available: plan.available, caps: plan.caps } }, { merge: true })
    }

    plan.allocation = allocateStock({ caps: plan.caps, shards: plan.shards, sold, quantity: plan.item.quantity })
    if (!plan.allocation) {
      throw plan.shards.length === SHARD_COUNT ? soldOutError(plan.ticketType) : new ShardsTaken()
    }
  }

  plans
    .filter((plan) => !plan.ticketType && plan.legacySnap.data()?.shardCaps)
    .forEach((plan) => tx.set(plan.legacySnap.ref, { shardCaps: FieldValue.delete() }, { merge: true }))

  return Object.fromEntries(plans.map((plan) => [plan.item.id, plan.allocation]))
}

// Turnstile tokens are single-use, but orderService retries a checkout with
// the same token and requestId when the server was busy or the response was
// lost. The first pass is remembered per requestId, so such a retry gets
// through while a token replayed on another checkout does not.
//
// The token must also have been solved after the sale of every type in the
// checkout opened (less TURNSTILE_SALE_GRACE_MS for the page's clock): a page
// left open on a device whose clock runs ahead shows the order form early,
// and its widget keeps a fresh token ready for the opening second. Such a
// checkout is refused once; the page solves a new token and sends again.
async function assertTurnstile(data, context, account, requestId, ticketTypeIds) {
  const passed = await checkTurnstile(data, context, CHECKOUT_ACTION, {
    issuedAfter: () => latestSaleStart(ticketTypeIds)
  })
  if (passed === undefined) return

  const passRef = requestId ? db.doc(`turnstilePasses/${requestId}`) : null

  if (passed) {
    if (passRef) {
      await passRef.set({ uid: account.uid, expiresAt: new Date(Date.now() + TURNSTILE_PASS_MS) })
    }
    return
  }

  const pass = passRef ? (await passRef.get()).data() : null
  if (pass?.uid !== account.uid || pass.expiresAt.toMillis() < Date.now()) {
    throw new HttpsError('permission-denied', '人機驗證已過期，請重新驗證後再送出')
  }
}

// Before this the storefront could not have shown the order form yet
// (src/utils/serverClock.js keeps it to about half a second)
export const TURNSTILE_SALE_GRACE_MS = 5000

// When the last of these types' sales opened, less TURNSTILE_SALE_GRACE_MS;
// null when none has a start (the sale check refuses those anyway)
async function latestSaleStart(ticketTypeIds) {
  const ticketTypes = ticketTypesOf(await settingsRef.get())
  const starts = ticketTypeIds
    .map((id) => parseTaipeiDateTime(ticketTypes.get(id)?.salesStartTime)?.getTime())
    .filter(Number.isFinite)
  return starts.length ? new Date(Math.max(...starts) - TURNSTILE_SALE_GRACE_MS) : null
}

// Buyers must be signed in; the order email is the account's verified email.
// Sellers (sellers.js) too.
export function getBuyerAccount(context) {
  const token = context.auth?.token

  if (!context.auth?.uid) {
    throw new HttpsError('unauthenticated', '請先登入再購票')
  }
  if (!token?.email || token.email_verified !== true) {
    throw new HttpsError('failed-precondition', '此帳號的 Email 尚未驗證，請改用 Google 帳號登入')
  }

  return { uid: context.auth.uid, email: String(token.email).toLowerCase() }
}

// The site's opening time (settings/shop, set on the management page). The
// /comingsoon page only hides the shop in the browser, so the same gate is
// enforced here; staff may order before it, as they may browse the shop.
async function assertShopOpen(account) {
  const snap = await db.doc('settings/shop').get()
  const openAt = parseTaipeiDateTime(snap.data()?.openAt) || SHOP_OPEN_AT

  if (new Date() < openAt && (await getRoleRank(account.uid)) === 0) {
    throw new HttpsError('failed-precondition', '尚未開賣')
  }
}

async function enforceAccountLimit(account) {
  const limit = ORDER_LIMIT_PER_ACCOUNT.value()
  if (!limit) return

  const slot = Math.floor(Date.now() / RATE_WINDOW_MS)
  const ref = db.doc(`rateLimits/${account.uid}_${slot}`)

  await db.runTransaction(async (tx) => {
    const count = Number((await tx.get(ref)).data()?.count || 0)
    if (count >= limit) {
      throw new HttpsError('resource-exhausted', '下單次數過多，請稍後再試')
    }
    tx.set(ref, { count: count + 1, expiresAt: new Date((slot + 2) * RATE_WINDOW_MS) })
  })
}

// A checkout that kept losing the race for stock gives up; say so clearly
// instead of the generic "internal" error.
function toHttpsError(error) {
  if (error instanceof HttpsError) return error
  if (error instanceof ShardsTaken || isContention(error) || isUnavailable(error)) {
    return new HttpsError('aborted', '目前購票人數眾多，請稍後再試一次')
  }
  console.error('[createOrder] unexpected error:', error)
  return new HttpsError('internal', '訂單送出失敗，請稍後再試')
}

// Prices, names, sale windows, stock and per-person limits all come from
// settings/ticketTypes; nothing price-related is trusted from the client.
// Everything runs in one transaction so simultaneous checkouts cannot
// oversell or exceed the per-person limit. Buyers read their orders back
// straight from Firestore (the rules allow the account in `userId`).
// 2nd gen, so one instance serves many checkouts at once: a 1st gen instance
// takes one request at a time, and a sale opening would start one per buyer.
// `context` is the callable request (auth and rawRequest as in 1st gen).
// Every call writes one log line of how it ended and where the time went
// (lib/checkoutLog.js), for the sale opening's dashboard.
export const createOrder = onCall(
  {
    region: REGION,
    concurrency: 250,
    cpu: 1,
    // 250 checkouts at once on one instance do not fit in the default 256 MiB
    // next to firebase-admin; an instance killed for memory fails them all
    memory: '512MiB',
    timeoutSeconds: 60,
    minInstances: CREATE_ORDER_MIN_INSTANCES,
    secrets: [TURNSTILE_SECRET, GATE_PASS_SECRET, ...STOCK_GATE_SECRETS]
  },
  withCheckoutLog(async (context, log) => {
    const { data } = context
    const account = getBuyerAccount(context)

    const requestId = isValidRequestId(data?.requestId) ? data.requestId : null
    const requestRef = requestId ? db.doc(`orderRequests/${requestId}`) : null

    // A committed checkout remains recoverable even if the shop is later
    // closed or throttling starts. The transaction below also checks this
    // marker, protecting simultaneous calls before either has committed.
    if (requestId) {
      const request = await requestRef.get()
      if (request.exists) {
        if (request.data().status === 'rejected') throw rejectedRequestError(request.data(), account)
        if (request.data().userId && request.data().userId !== account.uid) {
          throw new HttpsError('invalid-argument', '訂單請求無效，請重新送出')
        }
        const previous = await db.doc(`orders/${request.data().orderId}`).get()
        if (previous.exists) {
          if (previous.data().userId !== account.uid) {
            throw new HttpsError('invalid-argument', '訂單請求無效，請重新送出')
          }
          return { status: 200, id: previous.id }
        }
        throw missingRequestOrderError(request.data(), account)
      }
    }

    const { order, quantities } = sanitizeOrderInput(data?.orderPayload, account.email)

    const dateKey = getTaiwanDateKey()
    const schoolCode = SCHOOL_CODES[order.school]
    const ticketTypeIds = [...quantities.keys()]

    const buyerKey = getBuyerKey(order.customerEmail)
    const buyerRef = db.doc(`buyerPurchases/${buyerKey}`)
    const personKey = getPersonKey(order.customerName, order.customerBirthday)
    const personRef = db.doc(`personPurchases/${personKey}`)
    const legacyRefs = ticketTypeIds.map(legacyRef)
    // types the gate has no count for -> its generation when this checkout was let through
    const seed = new Map()
    let rankRead = null
    const getRank = () => (rankRead ??= getRoleRank(account.uid))
    const choose = () => log.time('lookMs', () => chooseShards({ ticketTypeIds, quantities, requestRef, order, account, getRank, seed }))
    let idAttempt = 1
    let stockAttempt = 1
    let admission = null

    try {
      // the stock gate (or the Worker's pass for it), then the stock look,
      // run alongside the checks before them; their errors come first. Only checkouts that pass Turnstile
      // count against the rate limit. Turned away by the gate, a checkout
      // reads no stock at all.
      const [checks, look] = await Promise.allSettled([
        log.time('checksMs', () =>
          Promise.all([assertTurnstile(data, context, account, requestId, ticketTypeIds), assertShopOpen(account)])
            .then(() => enforceAccountLimit(account))),
        log.time('gateMs', () => GATE_PASS.value()
          ? admitByPass(data?.gatePass, { account, requestId, quantities })
          : admitToStock(requestId, Object.fromEntries(quantities))).then((answer) => {
          admission = answer
          log.set({ gate: gateOutcome(answer, stockGateOn()), ...(GATE_PASS.value() ? { gatePass: true } : {}) })
          if (answer && !answer.admitted) throw gateSoldOutError()
          answer?.missing.forEach((id) => seed.set(id, answer.generations?.[id]))
          return choose()
        })
      ])
      if (checks.status === 'rejected') throw checks.reason
      if (look.status === 'rejected') throw look.reason
      let stockLook = look.value
      const retryUntil = Date.now() + STOCK_RETRY_MS

      for (;;) {
        const orderRef = db.doc(`orders/${generateOrderId(schoolCode, dateKey)}`)

        try {
          const maxAttempts = stockAttempt <= FAST_STOCK_ATTEMPTS ? 1 : LATE_TX_ATTEMPTS
          log.count('txAttempts')
          const result = await log.time('txMs', () => db.runTransaction(async (tx) => {
            const refs = [settingsRef, buyerRef, personRef, orderRef, ...(requestRef ? [requestRef] : []), ...legacyRefs]
            const snaps = await tx.getAll(...refs)
            const [settingsSnap, buyerSnap, personSnap, orderSnap] = snaps
            const requestSnap = requestRef ? snaps[4] : null
            const legacySnaps = snaps.slice(requestRef ? 5 : 4)

            // the same checkout was already committed (e.g. the response was lost)
            if (requestSnap?.exists) {
              const request = requestSnap.data()
              if (request.status === 'rejected') throw rejectedRequestError(request, account)
              if (request.userId && request.userId !== account.uid) {
                throw new HttpsError('invalid-argument', '訂單請求無效，請重新送出')
              }
              const previous = await tx.get(db.doc(`orders/${requestSnap.data().orderId}`))
              if (previous.exists && previous.data().userId === account.uid) {
                return { status: 200, id: previous.id }
              }
              if (previous.exists) {
                throw new HttpsError('invalid-argument', '訂單請求無效，請重新送出')
              }
              throw missingRequestOrderError(request, account)
            }

            if (orderSnap.exists) throw new OrderIdTaken()

            const ticketTypes = ticketTypesOf(settingsSnap)
            const roleRank = await roleRankFor(ticketTypes, ticketTypeIds, getRank)

            const now = new Date()
            const bought = buyerSnap.data()?.quantities || {}
            // the accounts holding tickets under this name and birthday
            const accounts = personSnap.data()?.accounts || {}
            let sharedPerson = false
            const items = ticketTypeIds.map((id) => {
              const ticketType = ticketTypeOf(ticketTypes, id)
              const quantity = quantities.get(id)

              checkTicketType(ticketType, quantity, {
                now,
                school: order.school,
                email: account.email,
                studentConfirmed: order.studentConfirmed,
                studentDeclared: order.studentDeclared,
                roleRank,
                alreadyBought: Number(bought[id] || 0)
              })
              // 一人一帳號: another account bought it, or a type it excludes,
              // under the same name and birthday. Not refused; marked below
              if (sharesPersonWithOtherAccount(ticketType, { accounts, buyerKey })) sharedPerson = true
              // 排斥票種: not for buyers who have (or are buying) a type it excludes
              checkExcludedTypes(ticketType, { ticketTypes, bought, quantities })

              return {
                id,
                ticketTypeId: id,
                name: String(ticketType.name || ''),
                price: Number(ticketType.price) || 0,
                quantity,
                // door staff check the student ID of 學生 buyers when
                // collecting types sold to students first
                ...(getStudentOnlyUntil(ticketType) ? { checkId: true } : {})
              }
            })

            // 一人一帳號: the orders other accounts placed under this name and
            // birthday (cancelled ones have left `orders`). Read before any
            // write; personRef, written below, keeps two such checkouts at
            // once from missing each other
            const samePersonRefs = sharedPerson
              ? (await tx.get(db.collection('orders').where('personKey', '==', personKey).limit(SAME_PERSON_LIMIT))).docs
                .filter((doc) => getBuyerKey(doc.data().customerEmail) !== buyerKey)
                .map((doc) => doc.ref)
              : []

            // Stock, the buyer allowance and the person's account commit
            // together with the new order.
            const stockShards = await reserveStock(tx, items, ticketTypes, legacySnaps, stockLook?.chosen || {})

            Object.entries(stockShards).forEach(([id, allocation]) => {
              Object.entries(allocation).forEach(([k, n]) => {
                tx.set(shardRef(id, k), { sold: FieldValue.increment(n) }, { merge: true })
              })
            })

            tx.set(
              buyerRef,
              {
                quantities: Object.fromEntries(
                  items.map((item) => [item.id, Number(bought[item.id] || 0) + item.quantity])
                ),
                updatedAt: FieldValue.serverTimestamp()
              },
              { merge: true }
            )

            tx.set(
              personRef,
              {
                accounts: {
                  [buyerKey]: Object.fromEntries(
                    items.map((item) => [item.id, Number(accounts[buyerKey]?.[item.id] || 0) + item.quantity])
                  )
                },
                updatedAt: FieldValue.serverTimestamp()
              },
              { merge: true }
            )

            const finalTotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0)
            // the 切結書 counts only for a non-school account buying a type
            // sold to students first
            const studentDeclared =
              order.studentDeclared === true && !isEduAccount(account.email) && items.some((item) => item.checkId)
            const { studentDeclaration: declarationDetails, ...orderFields } = order

            tx.create(orderRef, {
              ...orderFields,
              studentDeclared,
              ...(studentDeclared && declarationDetails
                ? { studentDeclaration: { ...declarationDetails, signedAt: FieldValue.serverTimestamp() } }
                : {}),
              buyerType: getBuyerType(account.email, studentDeclared), // 學生 / 社會人士, staff only
              items,
              originalTotal: finalTotal,
              finalTotal,
              userId: account.uid, // the buyer's key to read the order (firestore.rules)
              personKey, // personPurchases' document, given back by releaseOrderStock
              // 一人一帳號: other accounts' orders under this name and birthday,
              // shown to door staff (src/components/PickupStation.vue)
              ...(samePersonRefs.length ? { samePersonOrderIds: samePersonRefs.map((ref) => ref.id) } : {}),
              ticketCode: randomBytes(9).toString('base64url'),
              stockCounted: true, // releaseOrderStock only refunds orders that were counted
              stockShards, // { [ticketTypeId]: { [shard]: n } }, refunded by releaseOrderStock
              delivered: false,
              paid: false,
              emailStatus: 'pending',
              createdAt: FieldValue.serverTimestamp()
            })

            // and each of them lists this one
            samePersonRefs.forEach((ref) => tx.update(ref, { samePersonOrderIds: FieldValue.arrayUnion(orderRef.id) }))

            if (requestRef) {
              tx.set(requestRef, { userId: account.uid, orderId: orderRef.id, createdAt: FieldValue.serverTimestamp() })
            }

            return { status: 201, id: orderRef.id }
          }, { maxAttempts }))

          if (result.status === 201) {
            await Promise.all([
              markSoldOut(stockLook?.emptied || []),
              GATE_PASS.value() && admission?.admitted ? settleHold(admission.holdId) : null
            ])
          }
          return result
        } catch (error) {
          if (error instanceof OrderIdTaken && idAttempt++ < ORDER_ID_ATTEMPTS) continue
          const lostRace = error instanceof ShardsTaken || isContention(error) || isUnavailable(error)
          if (!lostRace || stockAttempt++ >= STOCK_ATTEMPTS || Date.now() > retryUntil) {
            // the last tickets are fought over until the tries run out; if
            // they are gone by then, say sold out rather than "try again"
            if (lostRace) await choose()
            throw error
          }
          // others took those shards: back off a random while that grows with
          // each loss, so the losers do not all come back at once, then look again
          if (stockAttempt <= FAST_STOCK_ATTEMPTS) {
            await log.time('backoffMs', () => sleep(randomInt(FAST_RETRY_MS * 2 ** stockAttempt)))
          }
          stockLook = await choose()
        }
      }
    } catch (error) {
      log.fail(error)
      if (requestRef && error instanceof HttpsError && DEFINITE_ORDER_ERRORS.has(error.code)) {
        let outcome
        try {
          outcome = await finishRejectedRequest(requestRef, account, error)
        } catch (markerError) {
          console.error('[createOrder] could not resolve rejected checkout:', markerError)
        }
        if (outcome?.result) return outcome.result
        if (outcome?.error) {
          // decided by what turned this checkout away, not by its marker
          await giveBack(admission, error)
          throw outcome.error
        }
      }
      await giveBack(admission, error)
      throw toHttpsError(error)
    }
  })
)

// A checkout the stock gate let through gives its tickets back whenever this
// call ends without selling them, unless for lack of stock. That includes
// "try again": its retry (same requestId) is let through again and takes them
// anew, so nothing is counted twice, while a buyer who gives up instead takes
// nothing with them. Should this call have sold them after all (an error
// after the commit), the gate is that much too high, which is harmless.
async function giveBack(admission, error) {
  if (!admission?.admitted || error?.soldOut) return
  await giveBackToStock(admission.holdId)
}

export const stockReleaseRef = (orderId) => db.doc(`stockReleases/${orderId}`)

// What deleting an order gives back to the stock, to the buyer's per-person
// allowance and to the person's account (一人一帳號), or null when it gives
// back nothing.
export function stockReleaseOf(order) {
  // orders created before the counters existed were never counted
  if (order?.stockCounted !== true) return null

  const quantities = new Map()

  ;(Array.isArray(order.items) ? order.items : []).forEach((item) => {
    const id = String(item?.ticketTypeId || item?.id || '')
    const quantity = Number(item?.quantity)
    if (id && Number.isInteger(quantity) && quantity > 0) {
      quantities.set(id, (quantities.get(id) || 0) + quantity)
    }
  })

  if (quantities.size === 0) return null

  return {
    quantities,
    // orders placed before the shards were counted in the legacy counter
    stockShards: order.stockShards && typeof order.stockShards === 'object' ? order.stockShards : null,
    buyerKey: order.customerEmail ? getBuyerKey(order.customerEmail) : null,
    // orders placed before birthdays were asked for have none
    personKey: order.customerEmail && typeof order.personKey === 'string' && order.personKey ? order.personKey : null
  }
}

// Writes the releases of one or more deleted orders in a transaction, adding
// them up first so each counter is written once (purgeOrders releases many
// orders together). The caller checks and creates their stockReleases markers.
export function applyStockReleases(tx, releases) {
  const shardSold = new Map() // ticketTypeId -> Map(shard -> tickets)
  const legacy = new Map() // ticketTypeId -> { sold, dropCaps }
  const buyers = new Map() // buyerKey -> Map(ticketTypeId -> tickets)
  const persons = new Map() // personKey -> Map(buyerKey -> Map(ticketTypeId -> tickets))
  const legacyOf = (id) => legacy.get(id) || legacy.set(id, { sold: 0, dropCaps: false }).get(id)

  releases.forEach(({ quantities, stockShards, buyerKey, personKey }) => {
    if (stockShards) {
      Object.entries(stockShards).forEach(([id, allocation]) => {
        const sold = shardSold.get(id) || shardSold.set(id, new Map()).get(id)
        Object.entries(allocation || {}).forEach(([k, n]) => {
          if (Number.isInteger(n) && n > 0) sold.set(k, (sold.get(k) || 0) + n)
        })
        // Caps can exceed the configured stock when it was lowered below
        // existing sales. Reusing a refunded cap would then sell tickets
        // above that limit; recalculate against the remaining sales first.
        legacyOf(id).dropCaps = true
      })
    } else {
      // this changes the stock left for the shards, so their caps are planned again
      quantities.forEach((quantity, id) => {
        legacyOf(id).sold += quantity
      })
    }

    if (buyerKey) {
      const bought = buyers.get(buyerKey) || buyers.set(buyerKey, new Map()).get(buyerKey)
      quantities.forEach((quantity, id) => bought.set(id, (bought.get(id) || 0) + quantity))
    }

    if (personKey && buyerKey) {
      const accounts = persons.get(personKey) || persons.set(personKey, new Map()).get(personKey)
      const bought = accounts.get(buyerKey) || accounts.set(buyerKey, new Map()).get(buyerKey)
      quantities.forEach((quantity, id) => bought.set(id, (bought.get(id) || 0) + quantity))
    }
  })

  shardSold.forEach((sold, id) => {
    sold.forEach((n, k) => tx.set(shardRef(id, k), { sold: FieldValue.increment(-n) }, { merge: true }))
  })

  legacy.forEach(({ sold, dropCaps }, id) => {
    tx.set(legacyRef(id), {
      ...(sold ? { sold: FieldValue.increment(-sold) } : {}),
      ...(dropCaps ? { shardCaps: FieldValue.delete() } : {})
    }, { merge: true })
  })
  clearSoldOut(tx, [...legacy.keys()])

  buyers.forEach((bought, buyerKey) => {
    tx.set(
      db.doc(`buyerPurchases/${buyerKey}`),
      {
        quantities: Object.fromEntries([...bought].map(([id, quantity]) => [id, FieldValue.increment(-quantity)])),
        updatedAt: FieldValue.serverTimestamp()
      },
      { merge: true }
    )
  })

  persons.forEach((accounts, personKey) => {
    tx.set(
      db.doc(`personPurchases/${personKey}`),
      {
        accounts: Object.fromEntries([...accounts].map(([buyerKey, bought]) => [
          buyerKey,
          Object.fromEntries([...bought].map(([id, quantity]) => [id, FieldValue.increment(-quantity)]))
        ])),
        updatedAt: FieldValue.serverTimestamp()
      },
      { merge: true }
    )
  })
}

// When an admin deletes an order, give its tickets back to the stock, to
// the buyer's per-person allowance and to the person's account. The marker document makes this safe if
// the trigger is delivered more than once, and lets purgeOrders release the
// orders it deletes itself. Either way the tickets are back, so the stock
// gate counts them again from the shards.
export const releaseOrderStock = functions
  .region(REGION)
  // retried on failure; the marker keeps it idempotent
  .runWith({ failurePolicy: true, secrets: STOCK_GATE_SECRETS })
  .firestore.document('orders/{orderId}')
  .onDelete(async (snap, context) => {
    const release = stockReleaseOf(snap.data())
    if (!release) return

    const markerRef = stockReleaseRef(context.params.orderId)

    await db.runTransaction(async (tx) => {
      if ((await tx.get(markerRef)).exists) return
      applyStockReleases(tx, [release])
      tx.create(markerRef, { releasedAt: FieldValue.serverTimestamp() })
    })
    // thrown when Redis cannot be reached, so the trigger is retried (the
    // marker skips the release itself)
    await resetStockGate([...release.quantities.keys()], { throwOnError: true })
  })

// Plans the shard caps of every limited type as soon as the ticket types are
// saved, so the first checkouts after a stock change need not each lock all
// shards to do it (createOrder plans them first too, if this has not run yet).
// The stock may have changed, so the stock gate counts every type again.
export const planStockShards = functions
  .region(REGION)
  // retried on failure (a reset that did not reach Redis); every step can run again
  .runWith({ failurePolicy: true, secrets: STOCK_GATE_SECRETS })
  .firestore.document('settings/ticketTypes')
  .onWrite(async (change) => {
    await planStaleCaps()
    await refreshSoldOut()
    const typeIds = (snap) => (snap?.data()?.types || []).map((type) => String(type?.id || ''))
    await resetStockGate([...typeIds(change.before), ...typeIds(change.after)], { throwOnError: true })
  })

// Marks every limited type with nothing left as sold out at its stock and
// clears the others, counting from the stock counters, so a type that sold
// out without createOrder marking it (e.g. before it did) gets its 售罄 label
// when the ticket types are next saved
async function refreshSoldOut() {
  const limited = [...ticketTypesOf(await settingsRef.get())]
    .filter(([id, ticketType]) => TICKET_TYPE_ID_PATTERN.test(id) && getStockLimit(ticketType) !== null)
  if (limited.length === 0) return

  const snaps = await db.getAll(...limited.flatMap(([id]) => [legacyRef(id), ...ALL_SHARDS.map((k) => shardRef(id, k))]))
  const marks = limited.map(([id, ticketType], i) => {
    const [legacySnap, ...shardSnaps] = snaps.slice(i * (SHARD_COUNT + 1), (i + 1) * (SHARD_COUNT + 1))
    const stock = getStockLimit(ticketType)
    const left = getAvailable(stock, soldOf(legacySnap)) - shardSnaps.reduce((sum, snap) => sum + soldOf(snap), 0)
    return [id, left <= 0 ? stock : FieldValue.delete()]
  })
  await soldOutRef.set(Object.fromEntries(marks), { merge: true })
}

/* ---------- confirmation email queue ---------- */

// The deterministic queue ID makes duplicate trigger deliveries harmless.
// Provider sends and retry / uncertain outcomes are handled by the mail worker.
export const sendOrderQRCode = functions
  .region(REGION)
  .runWith({ failurePolicy: true })
  .firestore.document('orders/{orderId}')
  .onCreate(async (snap, context) => {
    const orderId = context.params.orderId
    const current = await snap.ref.get()

    if (!current.exists || current.data().emailStatus === 'sent') return

    await enqueueOrderConfirmation(orderId, current.data())
  })

// Staff can resend the confirmation from the admin order list
export const resendOrderEmail = functions
  .region(REGION)
  .https.onCall(async (data, context) => {
    await assertRole(context, 'admin')

    const orderId = String(data?.orderId || '')
    if (!ORDER_ID_PATTERN.test(orderId)) {
      throw new HttpsError('invalid-argument', '訂單編號無效')
    }

    const ref = db.doc(`orders/${orderId}`)
    const snap = await ref.get()

    if (!snap.exists) throw new HttpsError('not-found', '找不到訂單')
    if (!snap.data().customerEmail) throw new HttpsError('failed-precondition', '訂單沒有 Email')

    return enqueueManualOrderResend(orderId, snap.data(), context.auth.uid, { requestId: data?.requestId })
  })
