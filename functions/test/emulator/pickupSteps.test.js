// 領票步驟紀錄 (functions/lib/pickupSteps.js) and the 紙本票號 a collect
// needs (orderActions.js), against the Firestore emulator: `yarn test:emulator`
import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { PROJECT_ID, db, fft, functions, isEmulator } from './setup.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')

const logStep = fft.wrap(functions.logPickupStep)
const deliver = fft.wrap(functions.updateOrderDelivery)
const editSerials = fft.wrap(functions.updateOrderSerials)
const ORDER_ID = 'CKS20261105ABC234'
const TICKET_CODE = 'valid-code-12'
const ref = () => db.doc(`orders/${ORDER_ID}`)
const as = (uid) => ({ auth: { uid, token: { name: 'Token Name', email: `${uid}@example.com`, email_verified: true } } })
const steps = async () => (await ref().collection('history').get()).docs.map((doc) => doc.data()).filter((event) => event.action === 'pickup_step')
const collect = (extra = {}) => ({ orderId: ORDER_ID, delivered: true, expectedDelivered: false, ticketCode: TICKET_CODE, ...extra })

after(() => fft.cleanup())
beforeEach(async () => {
  const response = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  assert.ok(response.ok)
  const batch = db.batch()
  batch.set(db.doc('users/manager1'), { role: 'manager', name: 'Door One' })
  batch.set(db.doc('users/admin'), { role: 'admin', name: 'Administrator' })
  batch.set(ref(), {
    userId: 'buyer', delivered: false, paid: true, ticketCode: TICKET_CODE, finalTotal: 1400,
    customerEmail: 'ck1130524@gl.ck.tp.edu.tw', customerName: '王小明',
    items: [{ ticketTypeId: 'open', name: '一階票', quantity: 2 }]
  })
  await batch.commit()
})

describe('logPickupStep', () => {
  test('each step is kept in the order\'s history with who did it, never the ticket code', async () => {
    await logStep({ orderId: ORDER_ID, step: 'qr', ticketCode: TICKET_CODE, via: 'phone' }, as('manager1'))
    await logStep({ orderId: ORDER_ID, step: 'qr', ticketCode: 'forged' }, as('manager1'))
    await logStep({ orderId: ORDER_ID, step: 'student_card', studentId: '1130524', via: 'camera' }, as('manager1'))
    await logStep({ orderId: ORDER_ID, step: 'student_card', studentId: '1139999' }, as('manager1'))
    await logStep({ orderId: ORDER_ID, step: 'id_check', method: 'kuclass', note: ' 手機沒電 ' }, as('manager1'))
    await logStep({ orderId: ORDER_ID, step: 'qr_skipped', reason: '核對身分證' }, as('admin'))
    await logStep({ orderId: ORDER_ID, step: 'id_card', read: 'checked' }, as('manager1'))
    await logStep({ orderId: ORDER_ID, step: 'undo', key: 'id' }, as('manager1'))
    await logStep({ orderId: ORDER_ID, step: 'serials', ticketSerials: [{ stack: 'open', serials: ['0124', '0125'] }] }, as('manager1'))
    await logStep({ orderId: ORDER_ID, step: 'auto_stopped' }, as('manager1'))

    const events = (await steps()).sort((a, b) => a.occurredAt.toMillis() - b.occurredAt.toMillis())
    const plain = events.map(({ occurredAt, ...rest }) => {
      assert.ok(occurredAt.toMillis() > 0)
      return rest
    })
    const by = (uid, name) => ({ action: 'pickup_step', actorUid: uid, actorName: name })
    const door = by('manager1', 'Door One')
    assert.deepEqual(plain, [
      { ...door, step: 'qr', codeMatches: true, via: 'phone' },
      { ...door, step: 'qr', codeMatches: false },
      { ...door, step: 'student_card', studentId: '1130524', cardMatches: true, via: 'camera' },
      { ...door, step: 'student_card', studentId: '1139999', cardMatches: false },
      { ...door, step: 'id_check', method: 'kuclass', note: '手機沒電' },
      { ...by('admin', 'Administrator'), step: 'qr_skipped', reason: '核對身分證' },
      { ...door, step: 'id_card', read: 'checked' },
      { ...door, step: 'undo', key: 'id' },
      { ...door, step: 'serials', ticketSerials: [{ stack: 'open', name: '一階票', serials: ['0124', '0125'] }] },
      { ...door, step: 'auto_stopped' }
    ])
    // the order itself is not touched
    assert.equal((await ref().get()).data().delivered, false)
  })

  test('staff only, real orders, known steps', async () => {
    await assert.rejects(logStep({ orderId: ORDER_ID, step: 'qr', ticketCode: TICKET_CODE }, {}), { code: 'unauthenticated' })
    await assert.rejects(logStep({ orderId: ORDER_ID, step: 'qr', ticketCode: TICKET_CODE }, as('buyer')), { code: 'permission-denied' })
    await assert.rejects(logStep({ orderId: '../users/admin', step: 'qr', ticketCode: TICKET_CODE }, as('manager1')), { code: 'invalid-argument' })
    await assert.rejects(logStep({ orderId: 'CKS20261105XYZ234', step: 'qr', ticketCode: TICKET_CODE }, as('manager1')), { code: 'not-found' })
    for (const data of [
      { step: 'delivered' }, { step: 'qr' }, { step: 'student_card', studentId: 'abc' }, { step: 'id_check', method: 'hacked' },
      { step: 'id_card', read: 'x' }, { step: 'qr_skipped' }, { step: 'undo', key: 'paid' },
      { step: 'serials', ticketSerials: [{ stack: 'other', serials: ['1'] }] }
    ]) {
      await assert.rejects(logStep({ orderId: ORDER_ID, ...data }, as('manager1')), { code: 'invalid-argument' }, JSON.stringify(data))
    }
    assert.deepEqual(await steps(), [])
  })
})

describe('紙本票號 are required to collect', () => {
  test('a collect without a number for every ticket is refused', async () => {
    await assert.rejects(deliver(collect(), as('manager1')), { code: 'failed-precondition', message: /一階票還差 2 張/ })
    await assert.rejects(deliver(collect({ ticketSerials: [{ stack: 'open', serials: ['0124'] }] }), as('manager1')), { code: 'failed-precondition', message: /還差 1 張/ })
    // not even an admin's override skips them
    await assert.rejects(deliver(collect({ ticketCode: '', overrideReason: '核對身分證' }), as('admin')), { code: 'failed-precondition', message: /紙本票號/ })
    assert.equal((await ref().get()).data().delivered, false)
    assert.equal((await ref().collection('history').get()).size, 0)

    await deliver(collect({ ticketSerials: [{ stack: 'open', serials: ['0124', '0125'] }] }), as('manager1'))
    const saved = (await ref().get()).data()
    assert.equal(saved.delivered, true)
    assert.deepEqual(saved.ticketSerials, [{ stack: 'open', name: '一階票', serials: ['0124', '0125'] }])
  })

  test('numbers recorded at the desk are corrected, never taken off', async () => {
    await deliver(collect({ ticketSerials: [{ stack: 'open', serials: ['0124', '0125'] }] }), as('manager1'))
    const expectedSerials = [{ stack: 'open', serials: ['0124', '0125'] }]
    await assert.rejects(editSerials({ orderId: ORDER_ID, ticketSerials: [], expectedSerials }, as('admin')), { code: 'failed-precondition', message: /不能刪除/ })
    await assert.rejects(editSerials({ orderId: ORDER_ID, ticketSerials: [{ stack: 'open', serials: ['0124'] }], expectedSerials }, as('admin')), { code: 'failed-precondition' })
    const result = await editSerials({ orderId: ORDER_ID, ticketSerials: [{ stack: 'open', serials: ['0130', '0131'] }], expectedSerials }, as('manager1'))
    assert.deepEqual(result.ticketSerials, [{ stack: 'open', name: '一階票', serials: ['0130', '0131'] }])
  })

  test('a student card looked at, not required, keeps how staff checked it', async () => {
    await ref().update({ customerEmail: 'friend@gmail.com', school: '北一女中', buyerType: 'student', items: [{ ticketTypeId: 'open', name: '一階票', quantity: 1, checkId: true }] })
    await deliver(collect({ idCheck: { method: 'card_seen', note: '' }, ticketSerials: [{ stack: 'open', serials: ['0200'] }] }), as('manager1'))
    const delivery = (await ref().collection('history').get()).docs.map((doc) => doc.data()).find((event) => event.action === 'delivery')
    assert.equal(delivery.idVerification, 'card_seen')
  })
})
