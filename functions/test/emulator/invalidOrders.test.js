// 無效訂單 (functions/lib/invalidOrders.js) and the 無效訂單通知 that makes an
// order invalid (buyerMessages.js, mailQueueCore.js), against the Firestore
// emulator: `yarn test:emulator` (needs Java).
import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { PROJECT_ID, db, fft, functions, isEmulator, withSerials } from './setup.js'
import { createMailQueue } from '../../lib/mailQueueCore.js'
import { buildMessage } from '../../lib/mailQueue.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')

const sendMessage = fft.wrap(functions.sendBuyerMessage)
const setInvalid = fft.wrap(functions.setInvalidOrder)
const deliver = withSerials(fft.wrap(functions.updateOrderDelivery))

const ORDER_ID = 'CKS20261105ABC234'
const TICKET_CODE = 'valid-code-12'
const ref = () => db.doc(`orders/${ORDER_ID}`)
const orderNow = async () => (await ref().get()).data()
const as = (uid) => ({ auth: { uid, token: { name: 'Token Name', email: `${uid}@example.com`, email_verified: true } } })
const SUPER = as('super')
const notice = (requestId) => ({ orderId: ORDER_ID, kind: 'invalid', message: '經比對，您的訂單無效', requestId })
const collect = (extra = {}) => ({ orderId: ORDER_ID, delivered: true, expectedDelivered: false, ticketCode: TICKET_CODE, ...extra })
const jobOf = (requestId) => `buyerMessage_${ORDER_ID}_${requestId}`
const historyActions = async () =>
  (await ref().collection('history').get()).docs.map((doc) => doc.data()).sort((a, b) => a.occurredAt.toMillis() - b.occurredAt.toMillis()).map((entry) => entry.action)

// the mail worker with a fake sender (as orderCancel.test.js)
const worker = () => {
  const sent = []
  let clock = Date.now()
  const queue = createMailQueue({ db, buildMessage, now: () => clock, sleep: async (ms) => { clock += ms },
    send: async (message) => { sent.push(message); return { response: `ses-${sent.length}` } } })
  return { queue, sent }
}

after(() => fft.cleanup())
beforeEach(async () => {
  const response = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  assert.ok(response.ok)
  const batch = db.batch()
  batch.set(db.doc('users/manager1'), { role: 'manager', name: '門口' })
  batch.set(db.doc('users/admin'), { role: 'admin', name: '管理員' })
  batch.set(db.doc('users/super'), { role: 'super_admin', name: '總召' })
  batch.set(ref(), {
    userId: 'buyer', delivered: false, paid: true, ticketCode: TICKET_CODE, finalTotal: 700,
    customerEmail: 'buyer@example.com', customerName: '王小明', items: [{ name: '一階票', quantity: 1 }]
  })
  await batch.commit()
})

describe('無效訂單通知', () => {
  test('makes the order invalid once it is sent; then nothing collects it', async () => {
    await assert.rejects(sendMessage(notice('request-id-0000001'), as('admin')), { code: 'permission-denied' })

    const result = await sendMessage(notice('request-id-0000001'), SUPER)
    assert.equal(result.status, 'queued')
    assert.equal(result.invalidNoticeStatus, 'queued')
    // a retry of the same send queues nothing more
    await sendMessage(notice('request-id-0000001'), SUPER)
    assert.equal((await db.collection('mailQueue').where('invalidOrderId', '==', ORDER_ID).get()).size, 1)

    let order = await orderNow()
    assert.equal(order.invalidNoticeJobId, jobOf('request-id-0000001'))
    assert.equal(order.invalidNoticeStatus, 'queued')
    assert.equal(order.invalidNoticeByName, '總召')
    // not invalid until the buyer has been told
    assert.equal(order.invalid, undefined)

    const { queue, sent } = worker()
    await queue.runWorker()
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, 'buyer@example.com')
    assert.match(sent[0].subject, /無效訂單通知/)
    assert.match(sent[0].html, /無效訂單通知/)
    assert.match(sent[0].html, new RegExp(ORDER_ID))

    order = await orderNow()
    assert.equal(order.invalidNoticeStatus, 'accepted')
    assert.equal(order.invalid.via, 'mail')
    assert.equal(order.invalid.jobId, jobOf('request-id-0000001'))
    assert.equal(order.invalid.byName, '總召')

    // a valid QR code, door staff or an admin's override: all refused
    await assert.rejects(deliver(collect(), as('manager1')), { code: 'failed-precondition', message: /無效訂單/ })
    await assert.rejects(deliver(collect({ ticketCode: '', overrideReason: '人工核對' }), as('admin')), { code: 'failed-precondition' })
    assert.equal((await orderNow()).delivered, false)
    assert.deepEqual(await historyActions(), ['invalid_notice'])
  })

  test('a notice cleared before it is sent leaves the order valid; a resend keeps the first time', async () => {
    await sendMessage(notice('request-id-0000001'), SUPER)
    await setInvalid({ orderId: ORDER_ID, invalid: false }, SUPER)
    let order = await orderNow()
    assert.equal(order.invalidNoticeJobId, undefined)
    // called off: the buyer is not told their order is void
    const cleared = worker()
    await cleared.queue.runWorker()
    assert.equal(cleared.sent.length, 0)
    assert.equal((await db.doc(`mailQueue/${jobOf('request-id-0000001')}`).get()).data().status, 'skipped')
    order = await orderNow()
    assert.equal(order.invalid, undefined)
    assert.equal(order.invalidNoticeStatus, undefined)

    await sendMessage(notice('request-id-0000002'), SUPER)
    await worker().queue.runWorker()
    const first = (await orderNow()).invalid
    assert.equal(first.jobId, jobOf('request-id-0000002'))

    // sent again: still invalid while it waits, and after
    await sendMessage(notice('request-id-0000003'), SUPER)
    order = await orderNow()
    assert.equal(order.invalidNoticeStatus, 'queued')
    assert.ok(order.invalid)
    await assert.rejects(deliver(collect(), as('manager1')), { code: 'failed-precondition' })
    await worker().queue.runWorker()
    order = await orderNow()
    assert.equal(order.invalidNoticeStatus, 'accepted')
    assert.equal(order.invalid.jobId, jobOf('request-id-0000002'))
    assert.equal(order.invalid.at.toMillis(), first.at.toMillis())
  })
})

test('a notice replaced by a newer one before it went out is not sent', async () => {
  await sendMessage(notice('request-id-0000001'), SUPER)
  await sendMessage(notice('request-id-0000002'), SUPER)
  const { queue, sent } = worker()
  await queue.runWorker()
  assert.equal(sent.length, 1)
  assert.equal((await db.doc(`mailQueue/${jobOf('request-id-0000001')}`).get()).data().status, 'skipped')
  assert.equal((await orderNow()).invalid.jobId, jobOf('request-id-0000002'))
})

describe('setInvalidOrder', () => {
  test('a super admin records a notice sent some other way, and clears it; then the tickets are collected', async () => {
    await assert.rejects(setInvalid({ orderId: ORDER_ID, invalid: true }, as('admin')), { code: 'permission-denied' })

    const marked = await setInvalid({ orderId: ORDER_ID, invalid: true, note: '已用 Gmail 寄出' }, SUPER)
    assert.equal(marked.changed, true)
    assert.equal(marked.invalid.via, 'manual')
    assert.equal(marked.invalid.byName, '總召')
    assert.equal(marked.invalid.note, '已用 Gmail 寄出')
    assert.equal((await setInvalid({ orderId: ORDER_ID, invalid: true }, SUPER)).changed, false)
    assert.equal((await orderNow()).invalid.via, 'manual')

    await assert.rejects(deliver(collect(), as('manager1')), { code: 'failed-precondition', message: /無效訂單/ })

    const cleared = await setInvalid({ orderId: ORDER_ID, invalid: false }, SUPER)
    assert.deepEqual(cleared, { invalid: null, changed: true })
    assert.equal((await orderNow()).invalid, undefined)
    assert.deepEqual(await setInvalid({ orderId: ORDER_ID, invalid: false }, SUPER), { invalid: null, changed: false })

    await deliver(collect(), as('manager1'))
    assert.equal((await orderNow()).delivered, true)
    const actions = await historyActions()
    assert.deepEqual(actions.slice(0, 2), ['invalid_marked', 'invalid_cleared'])
  })

  test('refuses what it cannot read', async () => {
    await assert.rejects(setInvalid({ orderId: 'orders/x', invalid: true }, SUPER), { code: 'invalid-argument' })
    await assert.rejects(setInvalid({ orderId: ORDER_ID }, SUPER), { code: 'invalid-argument' })
    await assert.rejects(setInvalid({ orderId: ORDER_ID, invalid: true, note: 'x'.repeat(201) }, SUPER), { code: 'invalid-argument' })
    await assert.rejects(setInvalid({ orderId: 'CKS20261105ZZZ999', invalid: true }, SUPER), { code: 'not-found' })
  })
})
