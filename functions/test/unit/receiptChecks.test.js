import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  maskName,
  needsReceiptCheck,
  newSecret,
  parseReceiptKey,
  publicView,
  readReceiptAnswer,
  readReceiptFilters,
  receiptKey,
  receiptReason
} from '../../lib/receiptChecks.js'
import { getReceiptUrl } from '../../lib/constants.js'
import { generateReceiptCheckHTML, receiptCheckSubject } from '../../templates/receiptCheck.js'

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)])
const photo = (content = JPEG, contentType = 'image/jpeg') => ({ name: 'ticket.jpg', contentType, data: content.toString('base64') })

const ORDER = {
  customerName: '王小明',
  customerEmail: 'buyer@example.com',
  school: '建國中學',
  items: [{ id: 'early', ticketTypeId: 'early', name: '早鳥票', quantity: 2, price: 500 }],
  paid: true,
  delivered: false
}
const ORDER_ID = 'CKS202611050001'

const code = (fn) => {
  try {
    fn()
  } catch (error) {
    return error.code
  }
  return null
}

test('an order is asked while not collected, or collected with numbers missing', () => {
  assert.equal(receiptReason(ORDER), 'undelivered')
  const collected = { ...ORDER, delivered: true }
  assert.equal(receiptReason(collected), 'serials')
  const oneNumber = { ...collected, ticketSerials: [{ stack: 'early', name: '早鳥票', serials: ['0124'] }] }
  assert.equal(receiptReason(oneNumber), 'serials')
  const both = { ...collected, ticketSerials: [{ stack: 'early', name: '早鳥票', serials: ['0124', '0125'] }] }
  assert.equal(receiptReason(both), '')
})

test('路宣, invalid and email-less orders are never asked', () => {
  assert.equal(receiptReason({ ...ORDER, streetSale: true }), '')
  assert.equal(receiptReason({ ...ORDER, invalid: { at: new Date(), via: 'manual' } }), '')
  assert.equal(receiptReason({ ...ORDER, customerEmail: '' }), '')
  assert.equal(receiptReason({ ...ORDER, items: [] }), '')
})

test('the target picks which reasons are asked', () => {
  const collected = { ...ORDER, delivered: true }
  assert.equal(needsReceiptCheck(ORDER, 'undelivered'), true)
  assert.equal(needsReceiptCheck(ORDER, 'serials'), false)
  assert.equal(needsReceiptCheck(collected, 'serials'), true)
  assert.equal(needsReceiptCheck(collected, 'undelivered'), false)
  assert.equal(needsReceiptCheck(ORDER, 'both'), true)
  assert.equal(needsReceiptCheck(collected, 'both'), true)
})

test('the filters keep the payment filter, never a delivery one', () => {
  const filters = readReceiptFilters({ filters: { paid: 'paid', delivered: 'delivered' } })
  assert.equal(filters.paid, 'paid')
  assert.equal(filters.delivered, 'any')
})

test('a link key is the order and 32 characters of secret, nothing else', () => {
  const secret = newSecret()
  assert.match(secret, /^[A-Za-z0-9_-]{32}$/)
  assert.notEqual(secret, newSecret())
  assert.deepEqual(parseReceiptKey(receiptKey(ORDER_ID, secret)), { orderId: ORDER_ID, secret })
  for (const bad of ['', ORDER_ID, `${ORDER_ID}.short`, `../x.${secret}`, `${ORDER_ID}.${secret}x`, null, 42]) {
    assert.equal(parseReceiptKey(bad), null, String(bad))
  }
  assert.equal(getReceiptUrl('A.b', 'received'), 'https://tickets.cksc.tw/receipt/A.b?a=yes')
  assert.equal(getReceiptUrl('A.b', 'not_received'), 'https://tickets.cksc.tw/receipt/A.b?a=no')
})

test('the page sees the name masked and never the numbers staff recorded', () => {
  assert.equal(maskName('王小明'), '王○明')
  assert.equal(maskName('歐陽小明'), '歐○○明')
  assert.equal(maskName('王明'), '王○')
  assert.equal(maskName(''), '')
  const view = publicView(ORDER_ID, { ...ORDER, delivered: true, ticketSerials: [{ stack: 'early', name: '早鳥票', serials: ['0124'] }] }, { reason: 'serials' })
  assert.equal(view.customerName, '王○明')
  assert.deepEqual(view.stacks, [{ stack: 'early', name: '早鳥票', count: 2 }])
  assert.equal(JSON.stringify(view).includes('0124'), false)
  assert.equal(JSON.stringify(view).includes('buyer@example.com'), false)
  assert.equal(view.answer, null)
  assert.equal(view.photosLeft, 6)
})

test('an answer checks its numbers against the order and decodes the photos', () => {
  const answer = readReceiptAnswer({
    requestId: 'receipt-answer-0001', answer: 'received', note: ' 謝謝 ',
    serials: [{ stack: 'early', serials: [' 0124 ', '０１２５'] }], photos: [photo()]
  }, ORDER)
  assert.deepEqual(answer.serials, [{ stack: 'early', name: '早鳥票', serials: ['0124', '0125'] }])
  assert.equal(answer.note, '謝謝')
  assert.equal(answer.source, 'form')
  assert.ok(answer.photos[0].content.equals(JPEG))

  const base = { requestId: 'receipt-answer-0002', answer: 'received' }
  assert.equal(code(() => readReceiptAnswer({ ...base, serials: [{ stack: 'early', serials: ['1', '2', '3'] }] }, ORDER)), 'invalid-argument')
  assert.equal(code(() => readReceiptAnswer({ ...base, serials: [{ stack: 'other', serials: ['1'] }] }, ORDER)), 'invalid-argument')
  assert.equal(code(() => readReceiptAnswer({ ...base, serials: [{ stack: 'early', serials: ['票號'] }] }, ORDER)), 'invalid-argument')
  assert.equal(code(() => readReceiptAnswer({ ...base, photos: [photo(Buffer.from('not an image at all'), 'image/jpeg')] }, ORDER)), 'invalid-argument')
  assert.equal(code(() => readReceiptAnswer({ ...base, photos: Array.from({ length: 7 }, () => photo()) }, ORDER)), 'invalid-argument')
  assert.equal(code(() => readReceiptAnswer({ ...base, answer: 'maybe' }, ORDER)), 'invalid-argument')
  assert.equal(code(() => readReceiptAnswer({ ...base, requestId: 'x' }, ORDER)), 'invalid-argument')
  assert.equal(code(() => readReceiptAnswer({ ...base, answer: 'not_received', photos: [photo()] }, ORDER)), 'invalid-argument')

  const notYet = readReceiptAnswer({ ...base, answer: 'not_received', serials: [{ stack: 'early', serials: ['0124'] }], source: 'link' }, ORDER)
  assert.deepEqual(notYet.serials, [])
  assert.equal(notYet.source, 'link')
})

test('the email names the order, why it is asked, and links both answers', () => {
  const key = receiptKey(ORDER_ID, 'a'.repeat(32))
  const html = generateReceiptCheckHTML({ orderId: ORDER_ID, order: { ...ORDER, customerName: '<王>' }, key, reason: 'undelivered', message: '午休來領' })
  assert.match(html, /為了確保您的權益/)
  assert.match(html, /尚未領票/)
  assert.ok(html.includes(`receipt/${encodeURIComponent(key)}?a=yes`))
  assert.ok(html.includes(`receipt/${encodeURIComponent(key)}?a=no`))
  assert.ok(html.includes('&lt;王&gt;'))
  assert.ok(!html.includes('<王>'))
  assert.match(html, /午休來領/)
  assert.match(generateReceiptCheckHTML({ orderId: ORDER_ID, order: ORDER, key, reason: 'serials' }), /紙本票號/)
  assert.equal(receiptCheckSubject(ORDER_ID), `【建中舞會購票系統】領票狀況確認 - 票券編號：${ORDER_ID}`)
})
