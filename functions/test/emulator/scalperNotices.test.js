// 黃牛票通知 (functions/lib/scalperNotices.js) through the mail worker
// (mailQueue.js, mailQueueCore.js), against the Firestore emulator:
// `yarn test:emulator` (needs Java).
import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { PROJECT_ID, db, fft, functions, isEmulator, withSerials } from './setup.js'
import { createMailQueue } from '../../lib/mailQueueCore.js'
import { buildMessage } from '../../lib/mailQueue.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')

const sendNotice = fft.wrap(functions.sendScalperNotice)
const deliver = withSerials(fft.wrap(functions.updateOrderDelivery))
const setInvalid = fft.wrap(functions.setInvalidOrder)

const ORDER_ID = 'CKS20261105ABC234'
const TICKET_CODE = 'valid-code-12'
const orderNow = async () => (await db.doc(`orders/${ORDER_ID}`).get()).data()
const collect = () => ({ orderId: ORDER_ID, delivered: true, expectedDelivered: false, ticketCode: TICKET_CODE })
const REPORT_ID = 'report1'
const reportRef = () => db.doc(`scalperReports/${REPORT_ID}`)
const reportNow = async () => (await reportRef().get()).data()
const as = (uid) => ({ auth: { uid, token: { name: 'Token Name', email: `${uid}@example.com`, email_verified: true } } })
const SUPER = as('super')
const notice = (requestId, extra = {}) => ({ reportId: REPORT_ID, message: '經查證，您的票券有加價轉售之情形', requestId, ...extra })
const jobOf = (requestId) => `scalperNotice_${REPORT_ID}_${requestId}`
const jobsOfReport = async () => (await db.collection('mailQueue').where('scalperReportId', '==', REPORT_ID).get()).docs

// the mail worker with a fake sender (as invalidOrders.test.js)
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
  batch.set(db.doc(`orders/${ORDER_ID}`), {
    userId: 'seller', paid: true, delivered: false, ticketCode: TICKET_CODE, finalTotal: 1400,
    customerEmail: 'seller@example.com', customerName: '王小明', items: [{ name: '一階票', quantity: 2 }]
  })
  batch.set(reportRef(), {
    orderId: ORDER_ID, serials: ['0124'], customerName: '王小明', customerEmail: 'Seller@Example.com',
    source: 'https://www.dcard.tw/f/ck/p/1', note: '', status: 'confirmed'
  })
  await batch.commit()
})

describe('sendScalperNotice', () => {
  test('a super admin sends it once; the record keeps it, and the order is void once it went', async () => {
    await assert.rejects(sendNotice(notice('request-id-0000001'), as('admin')), { code: 'permission-denied' })
    await assert.rejects(sendNotice(notice('request-id-0000001'), { auth: null }), { code: 'unauthenticated' })

    const result = await sendNotice(notice('request-id-0000001'), SUPER)
    assert.deepEqual(result, { status: 'queued', jobId: jobOf('request-id-0000001'), to: 'seller@example.com', noticeStatus: 'queued' })
    // a retry of the same send queues nothing more
    await sendNotice(notice('request-id-0000001'), SUPER)
    assert.equal((await jobsOfReport()).length, 1)

    let report = await reportNow()
    assert.equal(report.noticeJobId, jobOf('request-id-0000001'))
    assert.equal(report.noticeStatus, 'queued')
    assert.equal(report.noticeByName, '總召')
    assert.equal(report.noticeTo, 'seller@example.com')
    // not void until the buyer has been told
    assert.equal((await orderNow()).invalid, undefined)

    const { queue, sent } = worker()
    await queue.runWorker()
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, 'seller@example.com')
    assert.equal(sent[0].subject, `【建中舞會購票系統】黃牛票通知 - 票券編號：${ORDER_ID}`)
    assert.match(sent[0].html, /黃牛票通知/)
    assert.match(sent[0].html, new RegExp(ORDER_ID))

    report = await reportNow()
    assert.equal(report.noticeStatus, 'accepted')
    assert.equal(report.noticeProviderMessageId, 'ses-1')

    // the order is void: nothing collects it
    const order = await orderNow()
    assert.equal(order.emailStatus, undefined)
    assert.equal(order.invalid.via, 'scalper')
    assert.equal(order.invalid.jobId, jobOf('request-id-0000001'))
    assert.equal(order.invalid.reportId, REPORT_ID)
    assert.equal(order.invalid.byName, '總召')
    await assert.rejects(deliver(collect(), as('manager1')), { code: 'failed-precondition', message: /黃牛票通知/ })
    assert.equal((await orderNow()).delivered, false)
    const history = (await db.collection(`orders/${ORDER_ID}/history`).get()).docs.map((doc) => doc.data())
    assert.deepEqual(history.map((entry) => entry.action), ['scalper_notice'])
    assert.equal(history[0].reportId, REPORT_ID)

    // a super admin clears it as any 無效訂單; then the tickets are collected
    await setInvalid({ orderId: ORDER_ID, invalid: false }, SUPER)
    await deliver(collect(), as('manager1'))
    assert.equal((await orderNow()).delivered, true)
  })

  test('an order already void keeps its first mark', async () => {
    await setInvalid({ orderId: ORDER_ID, invalid: true, note: '同名同生日' }, SUPER)
    await sendNotice(notice('request-id-0000001'), SUPER)
    await worker().queue.runWorker()
    const order = await orderNow()
    assert.equal(order.invalid.via, 'manual')
    assert.equal(order.invalid.note, '同名同生日')
  })

  test('to a 疑似黃牛 or 確認黃牛 record with an email, never an 已排除 one', async () => {
    await reportRef().update({ status: 'cleared' })
    await assert.rejects(sendNotice(notice('request-id-0000001'), SUPER), { code: 'failed-precondition', message: /已排除/ })
    await reportRef().update({ status: 'confirmed', customerEmail: '' })
    await assert.rejects(sendNotice(notice('request-id-0000002'), SUPER), { code: 'failed-precondition', message: /Email/ })
    await assert.rejects(sendNotice({ ...notice('request-id-0000003'), reportId: 'missing' }, SUPER), { code: 'not-found' })
    assert.equal((await jobsOfReport()).length, 0)

    // 疑似黃牛 goes too
    await reportRef().update({ status: 'suspected', customerEmail: 'seller@example.com' })
    await sendNotice(notice('request-id-0000004'), SUPER)
    const { queue, sent } = worker()
    await queue.runWorker()
    assert.equal(sent.length, 1)
    assert.equal((await reportNow()).noticeStatus, 'accepted')
  })

  test('refuses what it cannot read', async () => {
    await assert.rejects(sendNotice({ ...notice('request-id-0000001'), reportId: 'a/b' }, SUPER), { code: 'invalid-argument' })
    await assert.rejects(sendNotice(notice('request-id-0000001', { message: ' ' }), SUPER), { code: 'invalid-argument' })
    await assert.rejects(sendNotice(notice('short'), SUPER), { code: 'invalid-argument' })
    await assert.rejects(sendNotice(notice('request-id-0000001', { subject: 'x'.repeat(201) }), SUPER), { code: 'invalid-argument' })
  })

  test('a record with ticket numbers only gets a notice too, and no order history', async () => {
    await reportRef().update({ orderId: '' })
    await sendNotice(notice('request-id-0000001', { subject: '黃牛票通知' }), SUPER)
    const { queue, sent } = worker()
    await queue.runWorker()
    assert.equal(sent.length, 1)
    assert.equal(sent[0].subject, '黃牛票通知')
    // the heading says what it is, without an order
    assert.match(sent[0].html, /黃牛票通知/)
    assert.doesNotMatch(sent[0].html, /活動通知/)
    assert.equal((await db.collection(`orders/${ORDER_ID}/history`).get()).size, 0)
    // no order linked: none is made void
    assert.equal((await orderNow()).invalid, undefined)
  })
})

describe('called off before it goes', () => {
  for (const [what, change] of [
    ['cleared', () => reportRef().update({ status: 'cleared' })],
    ['deleted', () => reportRef().delete()]
  ]) {
    test(`a record ${what} meanwhile is not sent`, async () => {
      await sendNotice(notice('request-id-0000001'), SUPER)
      await change()
      const { queue, sent } = worker()
      await queue.runWorker()
      assert.equal(sent.length, 0)
      assert.equal((await db.doc(`mailQueue/${jobOf('request-id-0000001')}`).get()).data().status, 'skipped')
      // the buyer was not told, so the order stays valid
      assert.equal((await orderNow()).invalid, undefined)
    })
  }

  test('sent again before it went: only the newer one goes', async () => {
    await sendNotice(notice('request-id-0000001'), SUPER)
    await sendNotice(notice('request-id-0000002'), SUPER)
    const { queue, sent } = worker()
    await queue.runWorker()
    assert.equal(sent.length, 1)
    assert.equal((await db.doc(`mailQueue/${jobOf('request-id-0000001')}`).get()).data().status, 'skipped')
    const report = await reportNow()
    assert.equal(report.noticeJobId, jobOf('request-id-0000002'))
    assert.equal(report.noticeStatus, 'accepted')
  })
})
