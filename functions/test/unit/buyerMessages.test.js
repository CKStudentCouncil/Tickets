import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buyerAddressOf, defaultBuyerSubject, readBuyerMessage } from '../../lib/buyerMessages.js'
import { generateOrderNotificationHTML } from '../../templates/notification.js'

const ORDER_ID = 'CKS202611050001'
const REQUEST_ID = 'request-id-12345678'

test('a message to one buyer is read and checked', () => {
  assert.deepEqual(readBuyerMessage({ orderId: ORDER_ID, subject: '  關於 \n 您的訂單 ', message: ' 請盡快繳費 \n', requestId: REQUEST_ID }), {
    orderId: ORDER_ID, kind: 'message', subject: '關於 您的訂單', message: '請盡快繳費', requestId: REQUEST_ID
  })
  // no subject: the default one names the order
  assert.equal(readBuyerMessage({ orderId: ORDER_ID, message: 'hi', requestId: REQUEST_ID }).subject, defaultBuyerSubject(ORDER_ID))
})

test('無效訂單通知 has its own default subject', () => {
  const read = readBuyerMessage({ orderId: ORDER_ID, kind: 'invalid', message: 'hi', requestId: REQUEST_ID })
  assert.equal(read.kind, 'invalid')
  assert.equal(read.subject, `【建中舞會購票系統】無效訂單通知 - 票券編號：${ORDER_ID}`)
  assert.throws(() => readBuyerMessage({ orderId: ORDER_ID, kind: 'cancel', message: 'hi', requestId: REQUEST_ID }),
    (error) => error.code === 'invalid-argument')
})

test('bad input is refused', () => {
  const base = { orderId: ORDER_ID, message: 'hi', requestId: REQUEST_ID }
  for (const data of [
    { ...base, orderId: 'orders/x' },
    { ...base, message: '   ' },
    { ...base, message: 'x'.repeat(8001) },
    { ...base, subject: 'x'.repeat(201) },
    { ...base, requestId: '' },
    { ...base, requestId: 'a/b/c/d/e/f' },
    null
  ]) {
    assert.throws(() => readBuyerMessage(data), (error) => error.code === 'invalid-argument', JSON.stringify(data))
  }
})

test('only orders with a real buyer address can be written to', () => {
  assert.equal(buyerAddressOf({ customerEmail: ' a@example.com ' }), 'a@example.com')
  assert.equal(buyerAddressOf({ customerEmail: '' }), '')
  assert.equal(buyerAddressOf({ customerEmail: 'a@example.com', streetSale: true }), '')
  assert.equal(buyerAddressOf({ customerEmail: 'no-reply@tickets.cksc.tw' }), '')
  assert.equal(buyerAddressOf(null), '')
})

test('the email carries the message, escaped, and the order it is about', () => {
  const html = generateOrderNotificationHTML({ type: 'custom', message: '<b>請繳費</b>\n謝謝', orderId: ORDER_ID })
  assert.ok(html.includes('&lt;b&gt;請繳費&lt;/b&gt;'))
  assert.ok(html.includes(ORDER_ID))
  assert.ok(html.includes('訂單通知'))
  assert.ok(generateOrderNotificationHTML({ type: 'custom', message: 'hi', orderId: ORDER_ID, heading: '無效訂單通知' }).includes('無效訂單通知'))
  // a notice to many buyers names no order
  assert.ok(!generateOrderNotificationHTML({ type: 'custom', message: 'hi' }).includes('相關訂單'))
})
