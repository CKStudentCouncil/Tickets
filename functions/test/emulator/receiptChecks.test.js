// Runs 領票確認 (receiptChecks.js) end to end against the Firestore emulator,
// the mail worker with a fake sender and a fake Google Drive (fakeDrive.js):
// `yarn test:emulator`. Nothing reaches SES or Google.
import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { PROJECT_ID, db, fft, functions, isEmulator } from './setup.js'
import { drive, installFakeDrive, realFetch, resetFakeDrive, restoreFetch } from './fakeDrive.js'
import { createMailQueue } from '../../lib/mailQueueCore.js'
import { buildMessage } from '../../lib/mailQueue.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')

const prepare = fft.wrap(functions.prepareReceiptCheck)
const send = fft.wrap(functions.sendReceiptCheck)
const status = fft.wrap(functions.getReceiptCheckStatus)
const open = fft.wrap(functions.getReceiptCheck)
const answer = fft.wrap(functions.submitReceiptCheck)

const SUPER = { auth: { uid: 'super', token: { name: '總召' } } }
const ADMIN = { auth: { uid: 'admin', token: {} } }
const NOBODY = {}

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jpeg body')])
const photo = () => ({ name: 'ticket.jpg', contentType: 'image/jpeg', data: JPEG.toString('base64') })

const item = (quantity = 2) => [{ id: 'early', ticketTypeId: 'early', name: '早鳥票', quantity, price: 500 }]
const ORDERS = {
  // not collected
  CKS202611050001: { customerName: '王小明', customerEmail: 'one@example.com', school: '建國中學', paid: true, delivered: false, items: item() },
  // collected, one of two numbers recorded
  CKS202611050002: {
    customerName: '陳大華', customerEmail: 'two@example.com', school: '北一女中', paid: true, delivered: true, items: item(),
    ticketSerials: [{ stack: 'early', name: '早鳥票', serials: ['0100'] }], serialKeys: ['early#0100']
  },
  // collected with every number: never asked
  CKS202611050003: {
    customerName: '林美美', customerEmail: 'three@example.com', school: '建國中學', paid: true, delivered: true, items: item(1),
    ticketSerials: [{ stack: 'early', name: '早鳥票', serials: ['0200'] }], serialKeys: ['early#0200']
  },
  // 路宣: no email
  CKS202611050004: { customerName: '路人', customerEmail: '', school: '路宣', streetSale: true, paid: true, delivered: true, items: item(1) }
}

const worker = () => {
  const sent = []
  let clock = Date.now()
  const queue = createMailQueue({ db, buildMessage, now: () => clock, sleep: async (ms) => { clock += ms },
    send: async (message) => { sent.push(message); return { response: `ses-${sent.length}` } } })
  return { queue, sent }
}

// the key in an email's 已領到 link
const keyIn = (message) => decodeURIComponent(message.html.match(/receipt\/([^"?]+)\?a=yes/)[1])

installFakeDrive()
after(() => {
  restoreFetch()
  fft.cleanup()
})
beforeEach(async () => {
  resetFakeDrive()
  const response = await realFetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  assert.ok(response.ok)
  const batch = db.batch()
  batch.set(db.doc('users/super'), { role: 'super_admin', name: '總召' })
  batch.set(db.doc('users/admin'), { role: 'admin', name: '管理員' })
  for (const [id, order] of Object.entries(ORDERS)) batch.set(db.doc(`orders/${id}`), order)
  await batch.commit()
})

async function sendAll(target = 'both') {
  const prepared = await prepare({ target, filters: {}, message: '午休來紅樓領票' }, SUPER)
  const queued = await send({ jobId: prepared.jobId }, SUPER)
  const mail = worker()
  await mail.queue.runWorker()
  return { prepared, queued, mail }
}

describe('領票確認', () => {
  test('only super admins prepare and send', async () => {
    await assert.rejects(prepare({ target: 'both' }, ADMIN), { code: 'permission-denied' })
    await assert.rejects(prepare({ target: 'both' }, NOBODY), { code: 'unauthenticated' })
    await assert.rejects(prepare({ target: 'nobody' }, SUPER), { code: 'invalid-argument' })
  })

  test('picks the orders by target, sends one email each and counts them', async () => {
    assert.equal((await prepare({ target: 'undelivered' }, SUPER)).total, 1)
    assert.equal((await prepare({ target: 'serials' }, SUPER)).total, 1)
    assert.equal((await prepare({ target: 'both', filters: { schools: ['北一女中'] } }, SUPER)).total, 1)

    const { prepared, queued, mail } = await sendAll()
    assert.equal(prepared.total, 2)
    assert.deepEqual(prepared.counts, { undelivered: 1, serials: 1 })
    assert.equal(queued.pendingEnqueueCount, 0)
    assert.deepEqual(mail.sent.map((message) => message.to).sort(), ['one@example.com', 'two@example.com'])
    assert.ok(mail.sent.every((message) => message.subject.includes('領票狀況確認')))
    assert.ok(mail.sent.every((message) => message.html.includes('午休來紅樓領票')))

    const progress = await status({ jobId: prepared.jobId }, SUPER)
    assert.equal(progress.status, 'done')
    assert.equal(progress.acceptedCount, 2)

    const check = (await db.doc('receiptChecks/CKS202611050002').get()).data()
    assert.equal(check.reason, 'serials')
    assert.equal(check.emailStatus, 'accepted')
    assert.equal(check.sentCount, 1)
    assert.equal(check.answerCount, 0)
    // the order's own confirmation email status is untouched
    assert.equal((await db.doc('orders/CKS202611050002').get()).data().emailStatus, undefined)

    // sending again queues nothing more; a new send reuses the same link
    await send({ jobId: prepared.jobId }, SUPER)
    assert.equal((await db.collection('mailQueue').get()).size, 2)
    const again = await prepare({ target: 'both', skipAnswered: false }, SUPER)
    await send({ jobId: again.jobId }, SUPER)
    const second = worker()
    await second.queue.runWorker()
    const keys = (messages) => Object.fromEntries(messages.map((message) => [message.to, keyIn(message)]))
    assert.deepEqual(keys(second.sent), keys(mail.sent))
    assert.equal((await db.doc('receiptChecks/CKS202611050002').get()).data().sentCount, 2)
  })

  test('the link opens without signing in, answers, and takes numbers and photos', async () => {
    const { mail } = await sendAll()
    const message = mail.sent.find((item) => item.to === 'two@example.com')
    const key = keyIn(message)

    const view = await open({ key }, NOBODY)
    assert.equal(view.orderId, 'CKS202611050002')
    assert.equal(view.customerName, '陳○華')
    assert.equal(view.reason, 'serials')
    assert.equal(JSON.stringify(view).includes('0100'), false, 'the numbers staff recorded stay hidden')

    // a wrong secret, or another order's, opens nothing
    const other = keyIn(mail.sent.find((item) => item.to === 'one@example.com'))
    const forged = `CKS202611050002.${other.split('.')[1]}`
    for (const bad of [forged, 'CKS202611050002.' + 'x'.repeat(32), 'nonsense']) {
      await assert.rejects(open({ key: bad }, NOBODY), { code: 'not-found' }, bad)
    }

    // 還沒領到 from the email's button
    let result = await answer({ key, requestId: 'receipt-answer-00001', answer: 'not_received', source: 'link' }, NOBODY)
    assert.equal(result.answer.status, 'not_received')

    // then 已領到, with the numbers and a photo; one number is on another order
    const input = {
      key, requestId: 'receipt-answer-00002', answer: 'received', note: '有兩張',
      serials: [{ stack: 'early', serials: ['0100', '0200'] }], photos: [photo()]
    }
    result = await answer(input, NOBODY)
    assert.equal(result.answer.status, 'received')
    assert.deepEqual(result.answer.serials, [{ stack: 'early', name: '早鳥票', serials: ['0100', '0200'] }])
    assert.equal(result.answer.photoCount, 1)
    assert.equal(result.photosLeft, 5)
    // a retry of the same answer saves it once
    await answer(input, NOBODY)

    const check = (await db.doc('receiptChecks/CKS202611050002').get()).data()
    assert.equal(check.answer, 'received')
    assert.equal(check.answerCount, 2)
    assert.equal(check.answerNote, '有兩張')
    assert.equal(check.photos.length, 1)
    assert.match(check.photos[0].url, /^https:\/\//)
    assert.deepEqual(check.serialDuplicates.map((entry) => [entry.serial, entry.orderId]), [['0200', 'CKS202611050003']])
    assert.equal((await db.collection('receiptChecks/CKS202611050002/answers').get()).size, 2)
    assert.equal([...drive.files.values()].filter((file) => !file.folder && !file.trashed).length, 1)
    // the order itself is not changed by what the buyer says
    assert.deepEqual((await db.doc('orders/CKS202611050002').get()).data().serialKeys, ['early#0100'])

    // more numbers than tickets are refused
    await assert.rejects(answer({ ...input, requestId: 'receipt-answer-00003', serials: [{ stack: 'early', serials: ['1', '2', '3'] }], photos: [] }, NOBODY),
      { code: 'invalid-argument' })

    // answered orders are skipped by the next send unless asked
    assert.equal((await prepare({ target: 'both' }, SUPER)).skippedAnswered, 1)
  })

  test('a cancelled order\'s link says so and its pending email is skipped', async () => {
    const prepared = await prepare({ target: 'undelivered' }, SUPER)
    await send({ jobId: prepared.jobId }, SUPER)
    await db.doc('orders/CKS202611050001').delete()
    const mail = worker()
    await mail.queue.runWorker()
    assert.equal(mail.sent.length, 0)
    assert.equal((await db.doc(`mailQueue/receiptCheck_${prepared.jobId}_CKS202611050001`).get()).data().status, 'skipped')
  })
})
