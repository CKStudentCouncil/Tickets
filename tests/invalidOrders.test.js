import test from 'node:test'
import assert from 'node:assert/strict'
import { buyerInvalidText, invalidText, isInvalidOrder, pendingNotice } from '../src/utils/invalidOrders.js'

// 18:30 on 11/12 in Taiwan
const at = '2026-11-12T10:30:00Z'

test('an order is invalid only with its mark', () => {
  assert.equal(isInvalidOrder({ invalid: { at, via: 'mail' } }), true)
  for (const order of [null, {}, { invalid: null }, { invalid: true }, { invalidNoticeStatus: 'accepted' }]) {
    assert.equal(isInvalidOrder(order), false, JSON.stringify(order))
  }
})

test('staff read when and how the notice went out', () => {
  assert.equal(invalidText({ invalid: { at, via: 'mail', byName: '總召' } }), '11/12 18:30 已寄出無效訂單通知（總召）')
  assert.equal(
    invalidText({ invalid: { at, via: 'manual', byName: '總召', note: '已用 Gmail 寄出' } }),
    '11/12 18:30 已另行寄出無效訂單通知（總召：已用 Gmail 寄出）'
  )
  assert.equal(invalidText({}), '')
  // made void by a 黃牛票通知 (functions/lib/scalperNotices.js)
  assert.equal(invalidText({ invalid: { at, via: 'scalper', byName: '總召' } }), '11/12 18:30 已寄出黃牛票通知（總召）')
  assert.match(buyerInvalidText({ invalid: { at, via: 'scalper' } }), /^本會已於 11 月 12 日寄出黃牛票通知，這筆訂單無法領票；/)
})

test('buyers read the date in Taiwan and where to ask, with no trailing 。', () => {
  const text = buyerInvalidText({ invalid: { at, via: 'manual', byName: '總召' } })
  assert.equal(text, '本會已於 11 月 12 日寄出無效訂單通知，這筆訂單無法領票；如有疑問，請來信 ckhssc@gl.ck.tp.edu.tw 並附上訂單編號')
  // 01:30 on 11/13 in Taiwan
  assert.match(buyerInvalidText({ invalid: { at: '2026-11-12T17:30:00Z' } }), /於 11 月 13 日寄出/)
  assert.doesNotMatch(text, /總召/)
  assert.equal(buyerInvalidText({}), '')
})

test('a notice still on its way, or given up on', () => {
  assert.deepEqual(pendingNotice({ invalidNoticeStatus: 'queued' }), { status: 'queued', label: '寄送中', inFlight: true })
  assert.deepEqual(pendingNotice({ invalidNoticeStatus: 'failed' }), { status: 'failed', label: '寄送失敗', inFlight: false })
  // sent: the order's mark says so instead
  assert.equal(pendingNotice({ invalidNoticeStatus: 'accepted', invalid: { at, via: 'mail' } }), null)
  // sent again while invalid: that one is on its way
  assert.equal(pendingNotice({ invalidNoticeStatus: 'sending', invalid: { at, via: 'mail' } }).inFlight, true)
  assert.equal(pendingNotice({}), null)
})
