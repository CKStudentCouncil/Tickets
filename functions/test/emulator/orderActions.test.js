import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { PROJECT_ID, db, fft, isEmulator } from './setup.js'
import { updateOrderDelivery, updateOrderPayment, updateOrderSerials } from '../../lib/orderActions.js'
import { findStudentOrders } from '../../lib/studentCards.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')

const deliver = fft.wrap(updateOrderDelivery)
const pay = fft.wrap(updateOrderPayment)
const setSerials = fft.wrap(updateOrderSerials)
const findByCard = fft.wrap(findStudentOrders)
const ORDER_ID = 'CKS20261105ABC234'
const TICKET_CODE = 'valid-code-12'
const ref = () => db.doc(`orders/${ORDER_ID}`)
const as = (uid) => ({ auth: { uid, token: { name: 'Token Name', email: `${uid}@example.com`, email_verified: true } } })
const collect = (extra = {}) => ({ orderId: ORDER_ID, delivered: true, expectedDelivered: false, ticketCode: TICKET_CODE, ...extra })

after(() => fft.cleanup())
beforeEach(async () => {
  const response = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  assert.ok(response.ok)
  const batch = db.batch()
  batch.set(db.doc('users/manager1'), { role: 'manager', name: 'Door One' })
  batch.set(db.doc('users/manager2'), { role: 'manager', name: 'Door Two' })
  batch.set(db.doc('users/admin'), { role: 'admin', name: 'Administrator' })
  batch.set(ref(), {
    userId: 'buyer', delivered: false, paid: true, ticketCode: TICKET_CODE, finalTotal: 700,
    customerEmail: 'ck1130524@gl.ck.tp.edu.tw', customerName: '王小明', items: [{ name: '一階票', quantity: 1 }]
  })
  await batch.commit()
})

describe('atomic delivery', () => {
  test('concurrent scans collect once and preserve the first actor and one audit record', async () => {
    const results = await Promise.allSettled([deliver(collect(), as('manager1')), deliver(collect(), as('manager2'))])
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
    const conflict = results.find((result) => result.status === 'rejected').reason
    assert.equal(conflict.code, 'already-exists')

    const saved = (await ref().get()).data()
    const history = await ref().collection('history').get()
    assert.equal(saved.delivered, true)
    assert.equal(history.size, 1)
    assert.equal(history.docs[0].data().actorUid, saved.deliveryUpdatedByUid)
    assert.equal(conflict.details.deliveryUpdatedByUid, saved.deliveryUpdatedByUid)
    assert.equal(conflict.details.deliveryUpdatedAt, saved.deliveryUpdatedAt.toDate().toISOString())
    assert.equal(history.docs[0].data().codeVerification, 'verified')

    await assert.rejects(deliver(collect(), as('admin')), { code: 'already-exists' })
    assert.deepEqual((await ref().get()).data(), saved)
    assert.equal((await ref().collection('history').get()).size, 1)
  })

  test('manager needs a valid scanned code and cannot reset or override identity', async () => {
    for (const ticketCode of ['', 'wrong-code']) {
      await assert.rejects(deliver(collect({ ticketCode, overrideReason: 'Claimed manual check' }), as('manager1')), { code: 'permission-denied' })
    }
    assert.equal((await ref().collection('history').get()).size, 0)
    await deliver(collect(), as('manager1'))
    await assert.rejects(deliver({ orderId: ORDER_ID, delivered: false, expectedDelivered: true, overrideReason: 'Reset' }, as('manager1')), { code: 'permission-denied' })
    assert.equal((await ref().get()).data().delivered, true)
  })

  test('admin override and reset require recorded reasons; forged staff metadata is ignored', async () => {
    await assert.rejects(deliver(collect({ ticketCode: '' }), as('admin')), { code: 'failed-precondition' })
    await assert.rejects(deliver(collect({ ticketCode: '', overrideReason: 'x'.repeat(501) }), as('admin')), { code: 'failed-precondition' })
    const result = await deliver(collect({
      ticketCode: 'wrong-code', overrideReason: '  Checked original ID  ',
      deliveryUpdatedByUid: 'forged', deliveryUpdatedByName: 'Forged Name', deliveryUpdatedAt: '2000-01-01'
    }), as('admin'))
    assert.equal(result.deliveryUpdatedByUid, 'admin')
    assert.equal(result.deliveryUpdatedByName, 'Administrator')
    assert.match(result.deliveryUpdatedAt, /^\d{4}-\d{2}-\d{2}T/)
    const event = (await ref().collection('history').get()).docs[0].data()
    assert.equal(event.codeVerification, 'admin_override')
    assert.equal(event.overrideReason, 'Checked original ID')
    assert.equal(event.ticketCode, undefined)

    await assert.rejects(deliver({ orderId: ORDER_ID, delivered: false, expectedDelivered: true }, as('admin')), { code: 'failed-precondition' })
    await deliver({ orderId: ORDER_ID, delivered: false, expectedDelivered: true, overrideReason: 'Accidental collection corrected' }, as('admin'))
    assert.equal((await ref().get()).data().delivered, false)
    assert.equal((await ref().collection('history').get()).size, 2)
  })
})

describe('paper ticket numbers', () => {
  const OTHER_ID = 'CKS20261105ABC235'
  const SECOND_ID = 'CKS20261105ABC236'
  const first = (serials) => [{ stack: '一階票', serials }]
  const events = async (id = ORDER_ID) => (await db.collection(`orders/${id}/history`).get()).docs.map((doc) => doc.data())

  beforeEach(async () => {
    const batch = db.batch()
    batch.set(db.doc(`orders/${OTHER_ID}`), {
      userId: 'buyer2', delivered: false, paid: true, ticketCode: 'other-code-1', customerName: '陳大文', items: [{ name: '一階票', quantity: 2 }]
    })
    // 一般二售票 and 友校二售票 come from one stack
    batch.set(db.doc(`orders/${SECOND_ID}`), {
      userId: 'buyer3', delivered: false, paid: true, ticketCode: 'second-code-1', customerName: '林小華',
      items: [{ ticketTypeId: 'second', name: '一般二售票', quantity: 2 }, { ticketTypeId: 'friend', name: '友校二售票', quantity: 1 }]
    })
    await batch.commit()
  })

  test('collecting records the numbers handed over, by stack, on the order and in its history', async () => {
    const result = await deliver(collect({ ticketSerials: first([' ０１２４ ']) }), as('manager1'))
    assert.deepEqual(result.ticketSerials, [{ stack: '一階票', name: '一階票', serials: ['0124'] }])
    assert.deepEqual(result.serialDuplicates, [])
    const saved = (await ref().get()).data()
    assert.deepEqual(saved.ticketSerials, result.ticketSerials)
    assert.deepEqual(saved.serialKeys, ['一階票#0124'])
    const [event] = await events()
    assert.equal(event.action, 'delivery')
    assert.deepEqual(event.ticketSerials, result.ticketSerials)

    const three = await deliver({
      orderId: SECOND_ID, delivered: true, expectedDelivered: false, ticketCode: 'second-code-1',
      ticketSerials: [{ stack: '二售票', serials: ['a-031', 'A-032', 'A-033'] }]
    }, as('manager1'))
    assert.deepEqual(three.ticketSerials, [{ stack: '二售票', name: '二售票', serials: ['A-031', 'A-032', 'A-033'] }])
    assert.deepEqual((await db.doc(`orders/${SECOND_ID}`).get()).data().serialKeys, ['二售票#A-031', '二售票#A-032', '二售票#A-033'])
  })

  test('numbers are never required', async () => {
    const result = await deliver(collect(), as('manager1'))
    assert.deepEqual(result.ticketSerials, [])
    const saved = (await ref().get()).data()
    assert.equal(saved.delivered, true)
    assert.equal(saved.ticketSerials, undefined)
    assert.equal(saved.serialKeys, undefined)
    assert.equal((await events())[0].ticketSerials, undefined)
  })

  test('a number on another order of the same stack is recorded and reported, not refused', async () => {
    await deliver(collect({ ticketSerials: first(['0124']) }), as('manager1'))
    // the same number from another stack is another ticket
    const second = await deliver({
      orderId: SECOND_ID, delivered: true, expectedDelivered: false, ticketCode: 'second-code-1',
      ticketSerials: [{ stack: '二售票', serials: ['0124'] }]
    }, as('manager1'))
    assert.deepEqual(second.serialDuplicates, [])

    const result = await deliver({
      orderId: OTHER_ID, delivered: true, expectedDelivered: false, ticketCode: 'other-code-1', ticketSerials: first(['0124', '0125'])
    }, as('manager2'))
    assert.deepEqual(result.serialDuplicates, [{ stack: '一階票', name: '一階票', serial: '0124', orderId: ORDER_ID, customerName: '王小明' }])
    assert.deepEqual((await db.doc(`orders/${OTHER_ID}`).get()).data().serialKeys, ['一階票#0124', '一階票#0125'])
  })

  test('numbers that cannot be the order\'s are refused and nothing is collected', async () => {
    for (const ticketSerials of [
      first(['01 24!']), first(['0124', '0125']), first(['0124', '0124']), [{ stack: '二售票', serials: ['0124'] }],
      [{ stack: '一階票', serials: ['0124'] }, { stack: '一階票', serials: ['0125'] }], 'oops', [{ stack: '一階票' }]
    ]) {
      await assert.rejects(deliver(collect({ ticketSerials }), as('manager1')), { code: 'invalid-argument' })
    }
    assert.equal((await ref().get()).data().delivered, false)
    assert.equal((await events()).length, 0)
  })

  test('an admin\'s reset forgets the numbers', async () => {
    await deliver(collect({ ticketSerials: first(['0124']) }), as('manager1'))
    await deliver({ orderId: ORDER_ID, delivered: false, expectedDelivered: true, overrideReason: 'Wrong buyer' }, as('admin'))
    const saved = (await ref().get()).data()
    assert.equal(saved.delivered, false)
    assert.equal(saved.ticketSerials, undefined)
    assert.equal(saved.serialKeys, undefined)
    const reset = (await events()).find((event) => event.value === false)
    assert.deepEqual(reset.previousSerials, [{ stack: '一階票', name: '一階票', serials: ['0124'] }])
  })

  test('the numbers are corrected afterwards by whoever collected the order, or an admin', async () => {
    const change = (ticketSerials, expectedSerials, actor) => setSerials({ orderId: ORDER_ID, ticketSerials, expectedSerials }, as(actor))
    await assert.rejects(change(first(['0124']), [], 'manager1'), { code: 'failed-precondition' })
    await deliver(collect({ ticketSerials: first(['0124']) }), as('manager1'))

    await assert.rejects(change(first(['0130']), first(['0124']), 'manager2'), { code: 'permission-denied' })
    await assert.rejects(change(first(['0130']), first(['0124']), 'buyer'), { code: 'permission-denied' })
    await assert.rejects(setSerials({ orderId: ORDER_ID, ticketSerials: first(['0130']), expectedSerials: first(['0124']) }, {}), { code: 'unauthenticated' })
    await assert.rejects(change(first(['0130']), undefined, 'manager1'), { code: 'invalid-argument' })

    // what the screen showed is no longer what is recorded
    await assert.rejects(change(first(['0130']), first(['0999']), 'manager1'), (error) => {
      assert.equal(error.code, 'failed-precondition')
      assert.deepEqual(error.details.ticketSerials, [{ stack: '一階票', name: '一階票', serials: ['0124'] }])
      return true
    })

    const changed = await change(first(['0130']), first(['0124']), 'manager1')
    assert.deepEqual(changed.ticketSerials, [{ stack: '一階票', name: '一階票', serials: ['0130'] }])
    assert.deepEqual((await ref().get()).data().serialKeys, ['一階票#0130'])
    const event = (await events()).find((entry) => entry.action === 'serials')
    assert.deepEqual(event.previousSerials, [{ stack: '一階票', name: '一階票', serials: ['0124'] }])
    assert.deepEqual(event.ticketSerials, changed.ticketSerials)
    assert.equal(event.actorUid, 'manager1')

    // unchanged: nothing more is written
    await change(first(['0130']), first(['0130']), 'admin')
    assert.equal((await events()).length, 2)

    const cleared = await change([], first(['0130']), 'admin')
    assert.deepEqual(cleared.ticketSerials, [])
    const saved = (await ref().get()).data()
    assert.equal(saved.ticketSerials, undefined)
    assert.equal(saved.serialKeys, undefined)
    assert.equal(saved.delivered, true)
    assert.equal((await events()).length, 3)
  })
})

describe('掃描學生證', () => {
  test('managers find the orders of ck{學號}@gl.ck.tp.edu.tw, nothing more', async () => {
    await db.doc('orders/CKS20261105ABC235').set({ customerEmail: 'ck1130525@gl.ck.tp.edu.tw', delivered: false })
    const found = await findByCard({ studentId: '1130524' }, as('manager1'))
    assert.ok(found.emails.includes('ck1130524@gl.ck.tp.edu.tw'))
    assert.deepEqual(found.orders.map((order) => order.id), [ORDER_ID])
    assert.equal(found.orders[0].customerName, '王小明')
    assert.equal(found.orders[0].ticketCode, undefined)
    assert.deepEqual((await findByCard({ studentId: '7654321' }, as('manager1'))).orders, [])
    await assert.rejects(findByCard({ studentId: '1130524' }, as('buyer')), { code: 'permission-denied' })
    await assert.rejects(findByCard({ studentId: '1130524' }, {}), { code: 'unauthenticated' })
    await assert.rejects(findByCard({ studentId: 'ck1130524' }, as('manager1')), { code: 'invalid-argument' })
  })

  test('a 學號 finds the 建中 and 友校 accounts with it, nothing more', async () => {
    await db.doc('orders/CKS20261105ABC236').set({ customerEmail: 'd1130524@gapps.fg.tp.edu.tw', school: '北一女中', delivered: false })
    await db.doc('orders/CKS20261105ABC237').set({ customerEmail: '1130524@cmgsh.tp.edu.tw', school: '景美女中', delivered: false })
    await db.doc('orders/CKS20261105ABC238').set({ customerEmail: '1130524@gmail.com', delivered: false })
    const found = await findByCard({ studentId: '1130524' }, as('manager1'))
    assert.deepEqual(found.orders.map((order) => order.id).sort(), [ORDER_ID, 'CKS20261105ABC236', 'CKS20261105ABC237'].sort())
    assert.equal(found.orders.find((order) => order.id === 'CKS20261105ABC236').school, '北一女中')
  })

  test('staff find a buyer\'s orders by their exact name', async () => {
    const found = await findByCard({ name: ' 王小明 ' }, as('manager1'))
    assert.equal(found.name, '王小明')
    assert.deepEqual(found.orders.map((order) => order.id), [ORDER_ID])
    assert.equal(found.orders[0].ticketCode, undefined)
    assert.deepEqual((await findByCard({ name: '王小' }, as('manager1'))).orders, [])
    await assert.rejects(findByCard({ name: '王小明' }, as('buyer')), { code: 'permission-denied' })
    await assert.rejects(findByCard({ name: '  ' }, as('manager1')), { code: 'invalid-argument' })
  })

  test('staff find a buyer\'s orders by their email, in any case', async () => {
    const found = await findByCard({ email: ' CK1130524@gl.ck.tp.edu.tw ' }, as('manager1'))
    assert.deepEqual(found.orders.map((order) => order.id), [ORDER_ID])
    assert.deepEqual((await findByCard({ email: 'nobody@example.com' }, as('manager1'))).orders, [])
    await assert.rejects(findByCard({ email: 'not-an-email' }, as('manager1')), { code: 'invalid-argument' })
  })

  test('a ticket type for 建中 students needs the student card as well as the QR code', async () => {
    await db.doc('settings/ticketTypes').set({ types: [{ id: 'early', name: '早鳥票', eligibleBuyerIdentity: 'campus_students' }] })
    await ref().update({ items: [{ id: 'early', ticketTypeId: 'early', name: '早鳥票', quantity: 1 }] })
    const card = { studentId: '1130524', studentCardChecked: true }
    // the QR code alone, or with a card that is not this buyer's or not checked
    for (const extra of [{}, { ...card, studentCardChecked: false }, { ...card, studentId: '1130525' }, { overrideReason: 'manager cannot' }]) {
      await assert.rejects(deliver(collect(extra), as('manager1')), { code: 'failed-precondition' }, JSON.stringify(extra))
    }
    // the card alone: a manager still needs the QR code
    await assert.rejects(deliver(collect({ ticketCode: '', ...card }), as('manager1')), { code: 'permission-denied' })
    await assert.rejects(deliver(collect({ ticketCode: '', ...card, skipQr: true }), as('manager1')), { code: 'permission-denied' })
    // other checks: a known method, and a note for 其他
    for (const idCheck of [{ method: 'passport' }, 'kuclass', { method: 'other' }, { method: 'other', note: '   ' }, { method: 'kuclass', note: 'x'.repeat(201) }]) {
      await assert.rejects(deliver(collect({ idCheck }), as('manager1')), (error) => ['invalid-argument', 'failed-precondition'].includes(error.code), JSON.stringify(idCheck))
    }
    assert.equal((await ref().collection('history').get()).size, 0)

    await deliver(collect(card), as('manager1'))
    const event = (await ref().collection('history').get()).docs[0].data()
    assert.equal(event.codeVerification, 'verified')
    assert.equal(event.idVerification, 'student_card')
    assert.equal(event.studentId, '1130524')
  })

  test('staff record another check when the card cannot be scanned', async () => {
    await db.doc('settings/ticketTypes').set({ types: [{ id: 'early', name: '早鳥票', eligibleBuyerIdentity: 'campus_students' }] })
    await ref().update({ items: [{ id: 'early', ticketTypeId: 'early', name: '早鳥票', quantity: 1 }] })
    await deliver(collect({ idCheck: { method: 'other', note: '  學生證補辦中，核對身分證  ' } }), as('manager1'))
    const event = (await ref().collection('history').get()).docs[0].data()
    assert.equal(event.codeVerification, 'verified')
    assert.equal(event.idVerification, 'other')
    assert.equal(event.idNote, '學生證補辦中，核對身分證')
  })

  test('admins: the student card stands in for a forgotten QR code; an override covers both', async () => {
    await db.doc('settings/ticketTypes').set({ types: [{ id: 'early', name: '早鳥票', eligibleBuyerIdentity: 'campus_students' }] })
    await ref().update({ items: [{ id: 'early', ticketTypeId: 'early', name: '早鳥票', quantity: 1 }] })
    const card = { ticketCode: '', studentId: '1130524', studentCardChecked: true }
    // without saying the card stands in, an admin is asked for a reason
    await assert.rejects(deliver(collect(card), as('admin')), { code: 'failed-precondition' })
    await assert.rejects(deliver(collect({ ...card, studentId: '1130525', skipQr: true }), as('admin')), { code: 'failed-precondition' })
    await deliver(collect({ ...card, skipQr: true }), as('admin'))
    let event = (await ref().collection('history').get()).docs[0].data()
    assert.equal(event.codeVerification, 'student_card')
    assert.equal(event.idVerification, 'student_card')

    await deliver({ orderId: ORDER_ID, delivered: false, expectedDelivered: true, overrideReason: 'Reset' }, as('admin'))
    await deliver(collect({ ticketCode: '', overrideReason: '核對身分證' }), as('admin'))
    const history = await ref().collection('history').orderBy('occurredAt', 'desc').limit(1).get()
    event = history.docs[0].data()
    assert.equal(event.codeVerification, 'admin_override')
    assert.equal(event.idVerification, 'admin_override')
  })

  test('other orders: the QR code is enough; a manager\'s student card no longer replaces it', async () => {
    await db.doc('settings/ticketTypes').set({ types: [{ id: 'open', name: '一階票', eligibleBuyerIdentity: 'all' }] })
    await ref().update({ items: [{ id: 'open', ticketTypeId: 'open', name: '一階票', quantity: 1 }] })
    await assert.rejects(deliver(collect({ ticketCode: '', studentId: '1130524', studentCardChecked: true }), as('manager1')), { code: 'permission-denied' })
    await deliver(collect(), as('manager1'))
    const event = (await ref().collection('history').get()).docs[0].data()
    assert.equal(event.codeVerification, 'verified')
    assert.equal(event.idVerification, undefined)
  })
})

describe('atomic payment and input authority', () => {
  test('an unpaid order is not collected until it is marked paid, whoever asks', async () => {
    await ref().update({ paid: false })
    await assert.rejects(deliver(collect(), as('manager1')), { code: 'failed-precondition', message: /尚未付款/ })
    await assert.rejects(deliver(collect({ overrideReason: '現場收款' }), as('admin')), { code: 'failed-precondition', message: /尚未付款/ })
    assert.equal((await ref().collection('history').get()).size, 0)
    await pay({ orderId: ORDER_ID, paid: true, expectedPaid: false }, as('admin'))
    assert.equal((await deliver(collect(), as('manager1'))).delivered, true)
  })

  test('unpaid: the ticket QR code with the buyer\'s own student card collects it and marks it paid, door staff too', async () => {
    await ref().update({ paid: false })
    const card = { studentId: '1130524', studentCardChecked: true }
    // both the code and the card, and asked for
    await assert.rejects(deliver(collect({ markPaid: true }), as('manager1')), { code: 'failed-precondition', message: /尚未付款/ })
    await assert.rejects(deliver(collect({ ...card, markPaid: true, ticketCode: 'wrong-code' }), as('manager1')), { code: 'failed-precondition', message: /尚未付款/ })
    await assert.rejects(deliver(collect({ ...card, studentId: '1139999', markPaid: true }), as('manager1')), { code: 'failed-precondition', message: /尚未付款/ })
    await assert.rejects(deliver(collect({ ...card, studentCardChecked: false, markPaid: true }), as('manager1')), { code: 'failed-precondition', message: /尚未付款/ })
    await assert.rejects(deliver(collect({ ...card, ticketCode: '', skipQr: true, markPaid: true }), as('admin')), { code: 'failed-precondition', message: /尚未付款/ })
    await assert.rejects(deliver(collect(card), as('manager1')), { code: 'failed-precondition', message: /尚未付款/ })
    assert.equal((await ref().collection('history').get()).size, 0)

    const result = await deliver(collect({ ...card, markPaid: true }), as('manager1'))
    assert.equal(result.delivered, true)
    assert.equal(result.paid, true)
    assert.equal(result.paymentUpdatedByUid, 'manager1')
    assert.equal(result.paymentUpdatedAt, result.deliveryUpdatedAt)
    const saved = (await ref().get()).data()
    assert.equal(saved.paid, true)
    assert.equal(saved.delivered, true)
    assert.equal(saved.paymentUpdatedByName, 'Door One')

    const events = (await ref().collection('history').get()).docs.map((doc) => doc.data())
    assert.equal(events.length, 2)
    const payment = events.find((event) => event.action === 'payment')
    const delivery = events.find((event) => event.action === 'delivery')
    assert.deepEqual(
      [payment.previousValue, payment.value, payment.paymentVerification, payment.actorUid],
      [false, true, 'pickup_scan', 'manager1']
    )
    assert.deepEqual([delivery.codeVerification, delivery.idVerification, delivery.studentId], ['verified', 'student_card', '1130524'])
    assert.equal(delivery.alsoPaid, undefined)
  })

  test('a 友校 student\'s own card does the same for their order', async () => {
    await ref().update({ paid: false, customerEmail: 'd11312345@gapps.fg.tp.edu.tw', school: '北一女中' })
    const card = { studentId: '11312345', studentCardChecked: true, markPaid: true }
    // another student's card
    await assert.rejects(deliver(collect({ ...card, studentId: '11312346' }), as('manager1')), { code: 'failed-precondition', message: /尚未付款/ })
    // 北一女中's accounts are d{學號}: this one is not that student's
    await ref().update({ customerEmail: '11312345@gapps.fg.tp.edu.tw' })
    await assert.rejects(deliver(collect(card), as('manager1')), { code: 'failed-precondition', message: /尚未付款/ })
    await ref().update({ customerEmail: 'd11312345@gapps.fg.tp.edu.tw' })
    const result = await deliver(collect(card), as('manager1'))
    assert.equal(result.paid, true)
    assert.equal(result.delivered, true)
  })

  test('the card matches the order\'s email whatever its case, as on the pickup screen', async () => {
    await ref().update({ paid: false, customerEmail: ' CK1130524@GL.CK.TP.EDU.TW ' })
    const result = await deliver(collect({ studentId: '1130524', studentCardChecked: true, markPaid: true }), as('manager1'))
    assert.equal(result.paid, true)
    assert.equal(result.delivered, true)
  })

  test('a paid order collected with markPaid is not paid again', async () => {
    const result = await deliver(collect({ studentId: '1130524', studentCardChecked: true, markPaid: true }), as('manager1'))
    assert.equal(result.delivered, true)
    assert.equal('paid' in result, false)
    assert.deepEqual((await ref().collection('history').get()).docs.map((doc) => doc.data().action), ['delivery'])
  })

  test('a complimentary order needs no payment', async () => {
    await ref().update({ paid: false, complimentary: true })
    assert.equal((await deliver(collect(), as('manager1'))).delivered, true)
  })

  test('only admins can change payment, with canonical metadata and immutable audit per transition', async () => {
    await ref().update({ paid: false })
    const input = { orderId: ORDER_ID, paid: true, expectedPaid: false, paymentUpdatedByName: 'Forged' }
    await assert.rejects(pay(input, as('manager1')), { code: 'permission-denied' })
    const result = await pay(input, as('admin'))
    assert.equal(result.paid, true)
    assert.equal(result.paymentUpdatedByName, 'Administrator')
    assert.equal(result.paymentUpdatedByUid, 'admin')
    assert.equal(result.paymentUpdatedAt, (await ref().get()).data().paymentUpdatedAt.toDate().toISOString())
    await assert.rejects(pay(input, as('admin')), { code: 'failed-precondition' })
    assert.equal((await ref().collection('history').get()).size, 1)
    await pay({ orderId: ORDER_ID, paid: false, expectedPaid: true }, as('admin'))
    assert.equal((await ref().collection('history').get()).size, 2)
  })

  test('rejects anonymous, nonstaff, missing orders and invalid states before any audit writes', async () => {
    await assert.rejects(deliver(collect(), {}), { code: 'unauthenticated' })
    await assert.rejects(deliver(collect(), as('buyer')), { code: 'permission-denied' })
    await assert.rejects(deliver(collect({ delivered: 'yes' }), as('manager1')), { code: 'invalid-argument' })
    await assert.rejects(deliver(collect({ expectedDelivered: undefined }), as('manager1')), { code: 'invalid-argument' })
    await assert.rejects(deliver(collect({ orderId: '../users/admin' }), as('manager1')), { code: 'invalid-argument' })
    await assert.rejects(deliver(collect({ orderId: 'CKS20261105XYZ234' }), as('manager1')), { code: 'not-found' })
    assert.equal((await ref().collection('history').get()).size, 0)
  })
})
