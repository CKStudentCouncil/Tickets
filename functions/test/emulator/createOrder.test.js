// Runs createOrder / releaseOrderStock / planStockShards against the
// Firestore emulator: `yarn test:emulator` (needs Java).
import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { HOUR, PROJECT_ID, db, fft, functions, iso, soldOf, isEmulator, asOwnPerson } from './setup.js'
import { getBuyerKey } from '../../lib/orderValidation.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')

// createOrder is a 2nd gen callable: one request carries the data and the auth
const wrappedCreate = fft.wrap(functions.createOrder)
const callCreate = (data, context = {}) => wrappedCreate({ data: asOwnPerson(data, context), ...context })
const callRelease = fft.wrap(functions.releaseOrderStock)
const callPlan = fft.wrap(functions.planStockShards)

const TICKET_TYPES = [
  { id: 'open', name: '一階票', price: 900, eligibleBuyerIdentity: 'all_users', salesStartTime: iso(-HOUR), salesEndTime: iso(HOUR), totalTicketQuantity: 100, purchaseLimitPerPerson: 4 },
  { id: 'small', name: '限量票', price: 500, eligibleBuyerIdentity: 'all_users', salesStartTime: iso(-HOUR), salesEndTime: iso(HOUR), totalTicketQuantity: 5, unlimited: true, purchaseLimitPerPerson: null },
  { id: 'campus', name: '校內票', price: 700, eligibleBuyerIdentity: 'campus_students', salesStartTime: iso(-HOUR), salesEndTime: iso(HOUR), unlimitedStock: true, purchaseLimitPerPerson: 2 },
  { id: 'students', name: '二售', price: 800, eligibleBuyerIdentity: 'all_users', studentOnlyUntil: iso(HOUR / 2), salesStartTime: iso(-HOUR), salesEndTime: iso(HOUR), unlimitedStock: true, purchaseLimitPerPerson: 2 },
  { id: 'future', name: '二階票', price: 1200, eligibleBuyerIdentity: 'all_users', salesStartTime: iso(HOUR), salesEndTime: iso(2 * HOUR), totalTicketQuantity: 0, purchaseLimitPerPerson: null }
]

// callable context of a buyer signed in with Google
const as = (email, { uid = `uid-${email}`, verified = true } = {}) => ({
  auth: { uid, token: { email, email_verified: verified } }
})

const buyer = (extra = {}) => ({
  customerName: '測試',
  customerPhone: '0900000000',
  school: '北一女中',
  class: '101',
  number: '1',
  ...extra
})

const order = (items, extra) => ({ orderPayload: { ...buyer(extra), items } })

async function clearFirestore() {
  const host = process.env.FIRESTORE_EMULATOR_HOST
  const res = await fetch(
    `http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' }
  )
  assert.ok(res.ok)
}

async function countOrdersOf(ticketTypeId) {
  const snap = await db.collection('orders').get()
  return snap.docs
    .flatMap((d) => d.data().items)
    .filter((item) => item.id === ticketTypeId)
    .reduce((sum, item) => sum + item.quantity, 0)
}

const soldOutMarks = async () => (await db.doc('settings/ticketSoldOut').get()).data() || {}

const setTypes = (changes) =>
  db.doc('settings/ticketTypes').set({
    types: TICKET_TYPES.map((type) => (changes[type.id] ? { ...type, ...changes[type.id] } : type))
  })

// buys one ticket at a time, one buyer each, until the type is sold out
async function sellOut(ticketTypeId, prefix) {
  for (let i = 0; ; i++) {
    try {
      await callCreate(order([{ id: ticketTypeId, quantity: 1 }]), as(`${prefix}${i}@example.com`))
    } catch (error) {
      assert.equal(error.code, 'resource-exhausted')
      return
    }
  }
}

after(() => fft.cleanup())

beforeEach(async () => {
  await clearFirestore()
  await db.doc('settings/ticketTypes').set({ types: TICKET_TYPES })
  // the shop is open unless a test says otherwise
  await db.doc('settings/shop').set({ openAt: new Date(Date.now() - HOUR) })
})

describe('createOrder', () => {
  test('requires a signed-in account with a verified email', async () => {
    await assert.rejects(callCreate(order([{ id: 'open', quantity: 1 }]), {}), { code: 'unauthenticated' })
    await assert.rejects(
      callCreate(order([{ id: 'open', quantity: 1 }]), as('a@example.com', { verified: false })),
      { code: 'failed-precondition' }
    )
  })

  test('ignores tampered prices, totals, flags, userId and email (PARTY-3)', async () => {
    const result = await callCreate({
      orderPayload: {
        ...buyer(),
        customerEmail: 'victim@example.com',
        items: [{ id: 'open', quantity: 2, price: 0 }],
        finalTotal: 0,
        paid: true,
        delivered: true,
        userId: 'victim',
        isAdminOrder: true
      }
    }, as('A@Example.com', { uid: 'real-uid' }))

    assert.equal(result.status, 201)
    assert.match(result.id, /^TFG\d{8}[A-HJ-NP-Z2-9]{6}$/)
    assert.equal(result.token, undefined)

    const saved = (await db.doc(`orders/${result.id}`).get()).data()
    assert.equal(saved.finalTotal, 1800)
    assert.equal(saved.items[0].price, 900)
    assert.equal(saved.paid, false)
    assert.equal(saved.delivered, false)
    assert.equal(saved.userId, 'real-uid')
    assert.equal(saved.customerEmail, 'a@example.com')
    assert.equal(saved.accessToken, undefined)
    assert.equal(saved.isAdminOrder, undefined)
  })

  test('order ids carry the school code and Taiwan date', async () => {
    const { id } = await callCreate(order([{ id: 'open', quantity: 1 }], { school: '建國中學' }), as('b@example.com'))
    assert.match(id, /^CKS\d{8}[A-HJ-NP-Z2-9]{6}$/)
  })

  test('retrying with the same requestId returns the same order, once (PARTY-20)', async () => {
    const payload = { ...order([{ id: 'open', quantity: 2 }]), requestId: 'req-0123456789abcdef' }
    const first = await callCreate(payload, as('retry@example.com'))
    const second = await callCreate(payload, as('retry@example.com'))

    assert.equal(first.status, 201)
    assert.equal(second.status, 200)
    assert.equal(second.id, first.id)
    assert.equal(await soldOf('open'), 2)

    // another account cannot claim that order with the same requestId
    await assert.rejects(callCreate(payload, as('other@example.com')), { code: 'invalid-argument' })
  })

  test('every order gets a secret ticket code for its QR (PARTY-19)', async () => {
    const { id } = await callCreate(order([{ id: 'open', quantity: 1 }]), as('code@example.com'))
    const saved = (await db.doc(`orders/${id}`).get()).data()
    assert.match(saved.ticketCode, /^[\w-]{12}$/)
    assert.equal(saved.emailStatus, 'pending')
  })

  test('a ticket type without stock or the unlimited switch sells nothing (PARTY-18)', async () => {
    await db.doc('settings/ticketTypes').set({
      types: [{ ...TICKET_TYPES[0], id: 'nostock', totalTicketQuantity: 0 }]
    })
    await assert.rejects(
      callCreate(order([{ id: 'nostock', quantity: 1 }]), as('a@example.com')),
      { code: 'resource-exhausted' }
    )
  })

  test('before the site opens only staff can order, whatever the sale window', async () => {
    const payload = order([{ id: 'open', quantity: 1 }])

    await db.doc('settings/shop').set({ openAt: new Date(Date.now() + HOUR) })
    await assert.rejects(callCreate(payload, as('early@example.com')), { code: 'failed-precondition' })

    await db.doc('users/staff-uid').set({ role: 'manager' })
    await assert.doesNotReject(callCreate(payload, as('staff@example.com', { uid: 'staff-uid' })))

    // a legacy Taiwan-time string is read the same way
    await db.doc('settings/shop').set({ openAt: '2999-01-01T12:00:00+08:00' })
    await assert.rejects(callCreate(payload, as('early@example.com')), { code: 'failed-precondition' })

    await db.doc('settings/shop').set({ openAt: new Date(Date.now() - HOUR) })
    await assert.doesNotReject(callCreate(payload, as('early@example.com')))
  })

  test('rejects unknown and not-yet-on-sale tickets', async () => {
    await assert.rejects(callCreate(order([{ id: 'nope', quantity: 1 }]), as('a@example.com')), { code: 'invalid-argument' })
    await assert.rejects(callCreate(order([{ id: 'future', quantity: 1 }]), as('a@example.com')), { code: 'failed-precondition' })
  })

  test('本校學生 tickets need a @gl.ck.tp.edu.tw account and 建國中學', async () => {
    const campus = [{ id: 'campus', quantity: 1 }]
    const student = as('s1234@gl.ck.tp.edu.tw')

    await assert.rejects(callCreate(order(campus, { school: '建國中學' }), as('s1234@gmail.com')), { code: 'permission-denied' })
    for (const school of ['其他學校或社會人士', '北一女中']) {
      await assert.rejects(callCreate(order(campus, { school }), student), { code: 'permission-denied' })
    }
    await assert.doesNotReject(callCreate(order(campus, { school: '建國中學' }), student))
  })

  test('學生優先購買; orders say 學生 or 社會人士', async () => {
    const students = [{ id: 'students', quantity: 1 }]

    const confirmed = (items) => ({ orderPayload: { ...buyer(), items, studentConfirmed: true } })

    for (const email of ['s1234@gmail.com', 's1234@fakeedu.tw']) {
      await assert.rejects(callCreate(order(students), as(email)), { code: 'permission-denied' })
    }
    // school accounts confirm they are students
    await assert.rejects(callCreate(order(students), as('s1234@gs.fg.tp.edu.tw')), { code: 'failed-precondition' })
    const result = await callCreate(confirmed([...students, { id: 'open', quantity: 1 }]), as('s1234@gs.fg.tp.edu.tw'))
    const saved = (await db.doc(`orders/${result.id}`).get()).data()
    assert.equal(saved.buyerType, 'student')
    assert.equal(saved.studentConfirmed, true)
    assert.deepEqual(saved.items.map((item) => [item.id, item.checkId]), [['students', true], ['open', undefined]])

    const adult = await callCreate(order([{ id: 'open', quantity: 1 }]), as('adult@gmail.com'))
    assert.equal((await db.doc(`orders/${adult.id}`).get()).data().buyerType, 'public')

    // 學生身分切結書: other accounts may buy during 學生優先購買 and count as 學生
    const declaration = { name: '王小明', school: '北一女中', studentId: '112001', reason: 'freshman' }
    const declared = (items) => ({ orderPayload: { ...buyer(), items, studentDeclared: true, studentDeclaration: declaration } })
    // not without the 切結書's details
    await assert.rejects(
      callCreate({ orderPayload: { ...buyer(), items: students, studentDeclared: true } }, as('bare@gmail.com')),
      { code: 'invalid-argument' }
    )
    const signed = await callCreate(declared(students), as('signed@gmail.com'))
    const signedOrder = (await db.doc(`orders/${signed.id}`).get()).data()
    assert.equal(signedOrder.buyerType, 'student')
    assert.equal(signedOrder.studentDeclared, true)
    assert.deepEqual({ ...signedOrder.studentDeclaration, signedAt: undefined }, { ...declaration, signedAt: undefined })
    // it means nothing on other types
    const ignored = await callCreate(declared([{ id: 'open', quantity: 1 }]), as('other@gmail.com'))
    const ignoredOrder = (await db.doc(`orders/${ignored.id}`).get()).data()
    assert.equal(ignoredOrder.buyerType, 'public')
    assert.equal(ignoredOrder.studentDeclared, false)

    // after the priority time everyone may buy
    await db.doc('settings/ticketTypes').set({ types: TICKET_TYPES.map((t) => (t.id === 'students' ? { ...t, studentOnlyUntil: iso(-HOUR / 2) } : t)) })
    await assert.doesNotReject(callCreate(order(students), as('later@gmail.com')))
  })

  test('concurrent checkouts never oversell (PARTY-5)', async (t) => {
    const attempts = 25
    // as the storefront does (orderService.js): a checkout still busy when its
    // time runs out says "try again" (aborted), and is sent again with the same
    // requestId until it ends in an order or sold out
    const checkout = async (i) => {
      const payload = { ...order([{ id: 'small', quantity: 1 }]), requestId: `req-concurrent-${String(i).padStart(4, '0')}` }
      for (let tries = 1; ; tries++) {
        try {
          return await callCreate(payload, as(`buyer${i}@example.com`))
        } catch (error) {
          if (error?.code !== 'aborted' || tries >= 3) throw error
        }
      }
    }
    const results = await Promise.allSettled(Array.from({ length: attempts }, (_, i) => checkout(i)))
    const succeeded = results.filter((r) => r.status === 'fulfilled').length
    const sold = await soldOf('small')
    t.diagnostic(`${succeeded} of ${attempts} concurrent orders succeeded for 5 tickets`)

    const rejectionCodes = new Set(results.filter((r) => r.status === 'rejected').map((r) => r.reason?.code))

    assert.equal(succeeded, 5, 'exactly the 5 available tickets should sell')
    assert.deepEqual([...rejectionCodes], ['resource-exhausted'])
    assert.equal(sold, succeeded)
    assert.equal(await countOrdersOf('small'), succeeded)
  })

  test('concurrent checkouts by one buyer respect the per-person limit (PARTY-5)', async (t) => {
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        callCreate(order([{ id: 'open', quantity: 1 }]), as('same@example.com'))
      )
    )
    const succeeded = results.filter((r) => r.status === 'fulfilled').length

    t.diagnostic(`${succeeded} of 10 concurrent orders succeeded with a limit of 4`)
    assert.ok(succeeded >= 1 && succeeded <= 4, `bought ${succeeded} with a limit of 4`)
    assert.equal(await countOrdersOf('open'), succeeded)
  })

  test('stock is counted in shards and recorded on the order (PARTY-28)', async () => {
    const { id } = await callCreate(order([{ id: 'open', quantity: 3 }]), as('shard@example.com'))
    const { stockShards } = (await db.doc(`orders/${id}`).get()).data()
    const counted = Object.values(stockShards.open).reduce((a, b) => a + b, 0)

    assert.equal(counted, 3)
    assert.equal(await soldOf('open'), 3)
    const legacy = (await db.doc('ticketSales/open').get()).data()
    assert.equal(legacy.sold, undefined, 'the legacy counter is not written')
    assert.equal(legacy.shardCaps.available, 100)
  })

  test('lowering the stock mid-sale never oversells (PARTY-28)', async () => {
    for (let i = 0; i < 40; i++) {
      await callCreate(order([{ id: 'open', quantity: 1 }]), as(`early${i}@example.com`))
    }
    await setTypes({ open: { totalTicketQuantity: 60 } })
    await sellOut('open', 'late')
    assert.equal(await soldOf('open'), 60)

    // lowered to what was sold, nothing more sells
    await setTypes({ open: { totalTicketQuantity: 50 } })
    await assert.rejects(callCreate(order([{ id: 'open', quantity: 1 }]), as('after@example.com')), { code: 'resource-exhausted' })
    assert.equal(await soldOf('open'), 60)
  })

  test('limiting a type that sold unlimited never oversells (PARTY-28)', async () => {
    await setTypes({ open: { unlimitedStock: true, purchaseLimitPerPerson: null } })
    for (let i = 0; i < 30; i++) {
      await callCreate(order([{ id: 'open', quantity: 1 }]), as(`free${i}@example.com`))
    }
    await setTypes({ open: { totalTicketQuantity: 50 } })
    await sellOut('open', 'capped')
    assert.equal(await soldOf('open'), 50)
  })

  test('saving the ticket types plans the shard caps ahead of the first order (PARTY-28)', async () => {
    await db.doc('ticketSales/open').set({ sold: 10 })
    await callPlan(fft.makeChange(null, await db.doc('settings/ticketTypes').get()), {})

    const { shardCaps } = (await db.doc('ticketSales/open').get()).data()
    assert.equal(shardCaps.available, 90)
    assert.equal(shardCaps.caps.reduce((a, b) => a + b, 0), 90)
    assert.equal((await db.doc('ticketSales/campus').get()).exists, false, 'unlimited types get no caps')
  })

  test('saving the ticket types marks the types already sold out, and only those', async () => {
    await db.doc('ticketSales/open').set({ sold: 100 }) // sold out without createOrder marking it
    await db.doc('settings/ticketSoldOut').set({ small: 5 }) // no longer true: nothing of it sold
    await callPlan(fft.makeChange(null, await db.doc('settings/ticketTypes').get()), {})
    // future has a stock of 0, so it sells nothing either
    assert.deepEqual(await soldOutMarks(), { open: 100, future: 0 })

    await setTypes({ open: { totalTicketQuantity: 150 } })
    await callPlan(fft.makeChange(null, await db.doc('settings/ticketTypes').get()), {})
    assert.deepEqual(await soldOutMarks(), { future: 0 })
  })

  test('a retried checkout returns its order even once the type sold out (PARTY-28)', async () => {
    await setTypes({ open: { totalTicketQuantity: 2 } })
    const payload = { ...order([{ id: 'open', quantity: 2 }]), requestId: 'req-soldout-0123456789' }
    const first = await callCreate(payload, as('retry@example.com'))
    const second = await callCreate(payload, as('retry@example.com'))
    assert.equal(second.id, first.id)
  })

  test('a committed checkout can be recovered after the shop is closed', async () => {
    const payload = { ...order([{ id: 'open', quantity: 1 }]), requestId: 'req-closed-0123456789' }
    const first = await callCreate(payload, as('recover@example.com'))
    await db.doc('settings/shop').set({ openAt: new Date(Date.now() + HOUR) })
    await setTypes({ open: { salesEndTime: iso(-1) } })

    const recovered = await callCreate(payload, as('recover@example.com'))
    assert.equal(recovered.status, 200)
    assert.equal(recovered.id, first.id)
    assert.equal(await soldOf('open'), 1)
    assert.equal((await callCreate({ requestId: payload.requestId }, as('recover@example.com'))).id, first.id)
    await assert.rejects(callCreate(payload, as('other@example.com')), { code: 'invalid-argument' })
  })

  test('an authoritative rejected request fences late retries even after stock returns', async () => {
    await setTypes({ open: { totalTicketQuantity: 1 } })
    await callCreate(order([{ id: 'open', quantity: 1 }]), as('first@example.com'))
    const payload = { ...order([{ id: 'open', quantity: 1 }]), requestId: 'req-rejected-0123456789' }
    await assert.rejects(callCreate(payload, as('pending@example.com')), (error) => {
      assert.equal(error.code, 'resource-exhausted')
      assert.equal(error.details.checkoutRejected, true)
      return true
    })
    const marker = (await db.doc(`orderRequests/${payload.requestId}`).get()).data()
    assert.equal(marker.status, 'rejected')
    assert.equal(marker.userId, as('pending@example.com').auth.uid)

    await setTypes({ open: { totalTicketQuantity: 2 } })
    await assert.rejects(callCreate(payload, as('pending@example.com')), (error) => {
      assert.equal(error.code, 'resource-exhausted')
      assert.equal(error.details.checkoutRejected, true)
      return true
    })
    await assert.rejects(callCreate(payload, as('other@example.com')), (error) => {
      assert.equal(error.code, 'invalid-argument')
      assert.equal(error.details?.checkoutRejected, undefined)
      return true
    })
    assert.equal(await soldOf('open'), 1)
    assert.deepEqual((await db.doc(`orderRequests/${payload.requestId}`).get()).data(), marker)
  })

  test('a rejection racing an in-flight checkout resolves one terminal outcome', async () => {
    const requestId = 'req-racing-0123456789'
    const account = as('race-resolution@example.com')
    const results = await Promise.allSettled([
      callCreate({ ...order([{ id: 'open', quantity: 1 }]), requestId }, account),
      callCreate({ ...order([{ id: 'unknown', quantity: 1 }]), requestId }, account)
    ])
    const marker = (await db.doc(`orderRequests/${requestId}`).get()).data()
    const orders = await db.collection('orders').get()
    if (marker.status === 'rejected') {
      assert.equal(orders.size, 0)
      assert.ok(results.every((result) => result.status === 'rejected' && result.reason.details.checkoutRejected === true))
      assert.equal(await soldOf('open'), 0)
    } else {
      assert.equal(orders.size, 1)
      assert.ok(results.every((result) => result.status === 'fulfilled' && result.value.id === marker.orderId))
      assert.equal(await soldOf('open'), 1)
    }
    assert.equal(marker.userId, account.auth.uid)
  })

  test('replaying a cancelled checkout cannot recreate the deleted order', async () => {
    const account = as('cancelled-retry@example.com')
    const payload = { ...order([{ id: 'open', quantity: 1 }]), requestId: 'req-cancelled-0123456789' }
    const first = await callCreate(payload, account)
    const snap = await db.doc(`orders/${first.id}`).get()
    await snap.ref.delete()
    await callRelease(snap, { params: { orderId: first.id }, eventId: 'cancelled-checkout' })

    await assert.rejects(callCreate(payload, account), (error) => {
      assert.equal(error.code, 'not-found')
      assert.equal(error.details.checkoutRejected, true)
      return true
    })
    await assert.rejects(callCreate(payload, as('other@example.com')), (error) => {
      assert.equal(error.code, 'invalid-argument')
      assert.equal(error.details?.checkoutRejected, undefined)
      return true
    })
    assert.equal((await db.collection('orders').get()).size, 0)
    assert.equal(await soldOf('open'), 0)
    assert.equal((await db.doc(`orderRequests/${payload.requestId}`).get()).data().orderId, first.id)
    const fresh = await callCreate({ ...payload, requestId: 'req-new-intent-0123456789' }, account)
    assert.equal(fresh.status, 201)
    assert.notEqual(fresh.id, first.id)
    assert.equal(await soldOf('open'), 1)
  })

  test('tickets counted by the legacy counter are not sold again (PARTY-28)', async () => {
    await db.doc('ticketSales/open').set({ sold: 98 }) // 98 of 100 sold before the shards
    await assert.doesNotReject(callCreate(order([{ id: 'open', quantity: 2 }]), as('last@example.com')))
    await assert.rejects(callCreate(order([{ id: 'open', quantity: 1 }]), as('late@example.com')), { code: 'resource-exhausted' })
    assert.equal(await soldOf('open'), 100)
  })

  test('taking the last tickets marks the type sold out at its stock', async () => {
    await setTypes({ open: { totalTicketQuantity: 2 } })
    await callCreate(order([{ id: 'open', quantity: 1 }]), as('a@example.com'))
    assert.equal((await soldOutMarks()).open, undefined)

    await callCreate(order([{ id: 'open', quantity: 1 }]), as('b@example.com'))
    assert.equal((await soldOutMarks()).open, 2)
  })

  test('a checkout turned away with nothing left marks the type sold out, one asking too many does not', async () => {
    await setTypes({ open: { totalTicketQuantity: 2 } })
    await assert.rejects(callCreate(order([{ id: 'open', quantity: 3 }]), as('a@example.com')), { code: 'resource-exhausted' })
    assert.equal((await soldOutMarks()).open, undefined)

    await db.doc('ticketSales/open').set({ sold: 2 }) // both sold before the shards
    await assert.rejects(callCreate(order([{ id: 'open', quantity: 1 }]), as('b@example.com')), { code: 'resource-exhausted' })
    assert.equal((await soldOutMarks()).open, 2)
  })

  test('many simultaneous buyers all get tickets while stock lasts (PARTY-28)', async (t) => {
    await db.doc('settings/ticketTypes').set({
      types: TICKET_TYPES.map((type) => (type.id === 'open' ? { ...type, totalTicketQuantity: 1000 } : type))
    })
    const buyers = 60
    const results = await Promise.allSettled(
      Array.from({ length: buyers }, (_, i) =>
        callCreate(order([{ id: 'open', quantity: 2 }]), as(`crowd${i}@example.com`))
      )
    )
    const succeeded = results.filter((r) => r.status === 'fulfilled').length
    const rejectionCodes = new Set(results.filter((r) => r.status === 'rejected').map((r) => r.reason?.code))
    t.diagnostic(`${succeeded} of ${buyers} simultaneous buyers succeeded`)

    // the emulator locks more conservatively than production, so a few may
    // be asked to try again; nobody is told it is sold out
    assert.ok(succeeded > 0)
    assert.deepEqual([...rejectionCodes].filter((code) => code !== 'aborted'), [])
    assert.equal(await soldOf('open'), succeeded * 2)
  })

  test('the per-person limit ignores email case', async () => {
    await callCreate(order([{ id: 'open', quantity: 4 }]), as('Case@Example.com'))
    await assert.rejects(
      callCreate(order([{ id: 'open', quantity: 1 }]), as('case@example.com')),
      { code: 'failed-precondition' }
    )
  })
})

describe('一人一帳號: the same name and birthday buys with one account', () => {
  const person = (extra = {}) => ({ customerName: '王小明', customerBirthday: '095/08/17', ...extra })
  const buyAs = (email, extra, items = [{ id: 'open', quantity: 1 }]) => callCreate(order(items, person(extra)), as(email))

  test('every order needs a birthday, kept on it as 民國 yyy/mm/dd', async () => {
    await assert.rejects(
      callCreate(order([{ id: 'open', quantity: 1 }], { customerBirthday: '' }), as('nobirthday@example.com')),
      { code: 'invalid-argument', message: /生日/ }
    )
    const { id } = await buyAs('first@example.com', { customerBirthday: '95/8/17' })
    const saved = (await db.doc(`orders/${id}`).get()).data()
    assert.equal(saved.customerBirthday, '095/08/17')
    assert.match(saved.personKey, /^[0-9a-f]{64}$/)
  })

  // the other accounts' orders an order lists (samePersonOrderIds), sorted
  const marks = async (id) => [...((await db.doc(`orders/${id}`).get()).data().samePersonOrderIds || [])].sort()

  test('a second account is not refused the type the first one bought; both orders list each other', async () => {
    const { id: first } = await buyAs('first@example.com')
    const { id: second } = await buyAs('second@example.com')
    assert.deepEqual(await marks(first), [second])
    assert.deepEqual(await marks(second), [first])

    // typed otherwise, the same person still
    const { id: third } = await buyAs('third@example.com', { customerName: ' 王 小明 ', customerBirthday: '0950817' })
    assert.deepEqual(await marks(third), [first, second].sort())
    assert.deepEqual(await marks(first), [second, third].sort())
    assert.equal(await soldOf('open'), 3)

    // the first account buys on to its own limit; its own orders are not listed
    const { id: more } = await buyAs('first@example.com', {}, [{ id: 'open', quantity: 3 }])
    assert.deepEqual(await marks(more), [second, third].sort())
    await assert.rejects(buyAs('first@example.com'), { code: 'failed-precondition', message: /每人限購 4 張/ })
    assert.equal(await soldOf('open'), 6)
  })

  test('another birthday or another name is another person', async () => {
    await buyAs('first@example.com')
    assert.deepEqual(await marks((await buyAs('twin@example.com', { customerBirthday: '095/08/18' })).id), [])
    assert.deepEqual(await marks((await buyAs('friend@example.com', { customerName: '王大明' })).id), [])
  })

  test('another type is not marked, unless the type excludes it; types without a limit are open', async () => {
    await setTypes({ campus: { eligibleBuyerIdentity: 'all_users', excludedTicketTypeIds: ['open'] } })
    const { id: first } = await buyAs('first@example.com')
    assert.deepEqual(await marks((await buyAs('second@example.com', {}, [{ id: 'small', quantity: 1 }])).id), [])
    assert.deepEqual(await marks((await buyAs('third@example.com', {}, [{ id: 'small', quantity: 1 }])).id), [])
    const { id: campus } = await buyAs('second@example.com', {}, [{ id: 'campus', quantity: 1 }])
    // every other account's order under the name and birthday, the 限量票 ones too
    const thirds = (await db.collection('orders').where('customerEmail', '==', 'third@example.com').get()).docs.map((doc) => doc.id)
    assert.deepEqual(await marks(campus), [first, ...thirds].sort())
    assert.ok((await marks(first)).includes(campus))
  })

  test('two accounts at once: both get the tickets and list each other', async () => {
    const results = await Promise.allSettled([buyAs('race1@example.com'), buyAs('race2@example.com')])
    assert.deepEqual(results.map((result) => result.status), ['fulfilled', 'fulfilled'])
    const [a, b] = results.map((result) => result.value.id)
    assert.deepEqual(await marks(a), [b])
    assert.deepEqual(await marks(b), [a])
    assert.equal(await soldOf('open'), 2)
  })

  test('a deleted order frees the name and birthday for another account', async () => {
    const { id } = await buyAs('first@example.com', {}, [{ id: 'open', quantity: 2 }])

    const snap = await db.doc(`orders/${id}`).get()
    await db.doc(`orders/${id}`).delete()
    await callRelease(snap, { params: { orderId: id }, eventId: 'person-1' })
    await callRelease(snap, { params: { orderId: id }, eventId: 'person-2' }) // duplicate delivery

    const accounts = (await db.doc(`personPurchases/${snap.data().personKey}`).get()).data().accounts
    assert.deepEqual(Object.values(accounts), [{ open: 0 }])
    assert.deepEqual(await marks((await buyAs('second@example.com')).id), [])
  })
})

describe('releaseOrderStock', () => {
  test('released tickets cannot be resold above stock reduced below existing sales', async () => {
    // Seed evenly distributed counted sales to exercise caps planned above a
    // reduced limit without placing sixty unrelated orders in this regression.
    const batch = db.batch()
    for (let k = 0; k < 20; k++) {
      batch.set(db.doc(`ticketSales/open/shards/${k}`), { sold: 3 })
    }
    const ref = db.doc('orders/CKS202601010101')
    batch.set(ref, {
      stockCounted: true,
      stockShards: { open: { 0: 1 } },
      items: [{ id: 'open', quantity: 1 }],
      customerEmail: 'cancel@example.com'
    })
    batch.set(db.doc(`buyerPurchases/${getBuyerKey('cancel@example.com')}`), { quantities: { open: 1 } })
    await batch.commit()
    await setTypes({ open: { totalTicketQuantity: 50 } })
    await callPlan(fft.makeChange(null, await db.doc('settings/ticketTypes').get()), {})
    assert.equal(await soldOf('open'), 60)

    const snap = await ref.get()
    await ref.delete()
    await callRelease(snap, { params: { orderId: ref.id }, eventId: 'lowered-delete' })
    assert.equal(await soldOf('open'), 59)
    assert.equal((await db.doc('ticketSales/open').get()).data().shardCaps, undefined)
    await assert.rejects(callCreate(order([{ id: 'open', quantity: 1 }]), as('after-cancel@example.com')), { code: 'resource-exhausted' })

    // Once enough tickets have been released, only the actual available room
    // may be sold; refunds never resurrect the former sixty-ticket cap.
    const remainingRef = db.doc('orders/CKS202601010102')
    await db.doc(`buyerPurchases/${getBuyerKey('cancel2@example.com')}`).set({ quantities: { open: 10 } })
    await remainingRef.set({
      stockCounted: true,
      stockShards: { open: { 1: 3, 2: 3, 3: 3, 4: 1 } },
      items: [{ id: 'open', quantity: 10 }],
      customerEmail: 'cancel2@example.com'
    })
    const remaining = await remainingRef.get()
    await remainingRef.delete()
    await callRelease(remaining, { params: { orderId: remainingRef.id }, eventId: 'lowered-delete2' })
    assert.equal(await soldOf('open'), 49)
    await assert.doesNotReject(callCreate(order([{ id: 'open', quantity: 1 }]), as('actual-room@example.com')))
    assert.equal(await soldOf('open'), 50)
    await assert.rejects(callCreate(order([{ id: 'open', quantity: 1 }]), as('no-more@example.com')), { code: 'resource-exhausted' })
  })

  test('deleting an order returns stock and the buyer allowance exactly once (PARTY-5)', async () => {
    const { id } = await callCreate(order([{ id: 'open', quantity: 3 }]), as('a@example.com'))
    const snap = await db.doc(`orders/${id}`).get()
    await db.doc(`orders/${id}`).delete()

    await callRelease(snap, { params: { orderId: id }, eventId: 'e1' })
    await callRelease(snap, { params: { orderId: id }, eventId: 'e2' }) // duplicate delivery

    assert.equal(await soldOf('open'), 0)

    // the buyer can buy the full allowance again
    await assert.doesNotReject(callCreate(order([{ id: 'open', quantity: 4 }]), as('a@example.com')))
  })

  test('released tickets put a sold-out type back on sale', async () => {
    await setTypes({ open: { totalTicketQuantity: 2 } })
    const { id } = await callCreate(order([{ id: 'open', quantity: 2 }]), as('a@example.com'))
    assert.equal((await soldOutMarks()).open, 2)

    const snap = await db.doc(`orders/${id}`).get()
    await db.doc(`orders/${id}`).delete()
    await callRelease(snap, { params: { orderId: id }, eventId: 'e-soldout' })
    assert.equal((await soldOutMarks()).open, undefined)
  })

  test('orders created before the counters existed are not refunded', async () => {
    await db.doc('ticketSales/open').set({ sold: 2 })
    const legacy = { items: [{ id: 'open', quantity: 2 }], customerEmail: 'old@example.com' }
    await db.doc('orders/CKS202601010001').set(legacy)
    const snap = await db.doc('orders/CKS202601010001').get()
    await callRelease(snap, { params: { orderId: 'CKS202601010001' }, eventId: 'e3' })
    assert.equal((await db.doc('ticketSales/open').get()).data().sold, 2)
  })

  test('orders counted before the shards are refunded to the legacy counter (PARTY-28)', async () => {
    await db.doc('ticketSales/open').set({ sold: 2 })
    const legacy = { items: [{ id: 'open', quantity: 2 }], customerEmail: 'old@example.com', stockCounted: true }
    await db.doc('orders/CKS202601010002').set(legacy)
    const snap = await db.doc('orders/CKS202601010002').get()
    await callRelease(snap, { params: { orderId: 'CKS202601010002' }, eventId: 'e4' })
    assert.equal((await db.doc('ticketSales/open').get()).data().sold, 0)
  })
  test('a Turnstile token solved before the sale opened is refused, a later one passes', async () => {
    const setEnv = (values) => Object.entries(values).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    })
    // 一階票 opened an hour ago: solved 70 minutes ago is too early, 50 minutes ago is fine
    let solvedAt = iso(-HOUR - 10 * 60 * 1000)
    setEnv({ ENFORCE_TURNSTILE: 'true', TURNSTILE_SECRET: 'test-secret', TURNSTILE_HOSTNAMES: 'tickets.cksc.tw' })
    const realFetch = globalThis.fetch
    globalThis.fetch = (url, options) =>
      String(url).startsWith('https://challenges.cloudflare.com/')
        ? Promise.resolve({ ok: true, status: 200, json: async () => ({ success: true, action: 'checkout', hostname: 'tickets.cksc.tw', challenge_ts: solvedAt }) })
        : realFetch(url, options)
    try {
      const early = { ...order([{ id: 'open', quantity: 1 }]), requestId: 'req-early-0123456789', turnstileToken: 'token' }
      await assert.rejects(callCreate(early, as('early@example.com')), (error) => error.code === 'permission-denied' && /開賣後/.test(error.message))
      assert.equal((await db.doc('turnstilePasses/req-early-0123456789').get()).exists, false, 'no pass for a retry to use')
      assert.equal(await soldOf('open'), 0)

      solvedAt = iso(-HOUR + 10 * 60 * 1000)
      const later = { ...order([{ id: 'open', quantity: 1 }]), requestId: 'req-later-0123456789', turnstileToken: 'token' }
      const { id } = await callCreate(later, as('early@example.com'))
      assert.ok(id)
      assert.equal(await soldOf('open'), 1)
    } finally {
      globalThis.fetch = realFetch
      setEnv({ ENFORCE_TURNSTILE: 'false' })
    }
  })
})
