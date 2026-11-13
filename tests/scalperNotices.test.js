import test from 'node:test'
import assert from 'node:assert/strict'
import {
  NOTICE_PLACEHOLDER,
  canNotify,
  defaultScalperSubject,
  fillNotice,
  noticeCounts,
  noticeState,
  orderLine,
  scalperNoticeTemplate,
  wasNotified
} from '../src/utils/scalperNotices.js'

const ORDER_ID = 'CKS20261105ABC234'
const record = (id, fields = {}) => ({
  id,
  orderId: ORDER_ID,
  serials: ['0124', '0125'],
  customerName: '王小明',
  customerEmail: 'seller@example.com',
  status: 'confirmed',
  ...fields
})

test('each letter names its own order and ticket numbers', () => {
  assert.equal(orderLine(record('a')), `票券編號：${ORDER_ID}；紙本票號 No. 0124–0125`)
  assert.equal(orderLine(record('a', { serials: [] })), `票券編號：${ORDER_ID}`)
  assert.equal(orderLine(record('a', { orderId: '' })), '紙本票號 No. 0124–0125')

  const template = scalperNoticeTemplate()
  assert.ok(template.includes(NOTICE_PLACEHOLDER))
  const letter = fillNotice(template, record('a'))
  assert.ok(!letter.includes(NOTICE_PLACEHOLDER))
  assert.match(letter, new RegExp(ORDER_ID))
  assert.match(letter, /第七條第七款/)
  assert.match(letter, /並查證/)

  // a 疑似黃牛 record's letter does not say it was confirmed
  const suspected = fillNotice(scalperNoticeTemplate('suspected'), record('a', { status: 'suspected' }))
  assert.match(suspected, /疑似有加價轉售/)
  assert.doesNotMatch(suspected, /查證/)
  assert.match(suspected, new RegExp(ORDER_ID))
})

test('the subject a notice gets when none is typed', () => {
  assert.equal(defaultScalperSubject(ORDER_ID), `【建中舞會購票系統】黃牛票通知 - 票券編號：${ORDER_ID}`)
  assert.equal(defaultScalperSubject(''), '【建中舞會購票系統】黃牛票通知')
})

test('疑似黃牛 and 確認黃牛 records with an email can be sent one; 已排除 cannot', () => {
  assert.equal(canNotify(record('a')), true)
  assert.equal(canNotify(record('a', { status: 'suspected' })), true)
  assert.equal(canNotify(record('a', { status: 'cleared' })), false)
  assert.equal(canNotify(record('a', { customerEmail: '' })), false)
  assert.equal(canNotify(record('a', { customerEmail: 'not an email' })), false)
})

test('the 疑似黃牛 and 確認黃牛 records counted by where their notice stands', () => {
  const reports = [
    record('sent', { noticeStatus: 'accepted' }),
    record('waiting'),
    record('failed', { noticeStatus: 'failed' }),
    record('calledOff', { noticeStatus: 'skipped' }),
    record('unsure', { noticeStatus: 'uncertain' }),
    record('queued', { noticeStatus: 'queued' }),
    record('retrying', { noticeStatus: 'retry' }),
    record('suspected', { status: 'suspected' }),
    record('cleared', { status: 'cleared' }),
    record('noEmail', { customerEmail: '' })
  ]
  assert.deepEqual(noticeCounts(reports), { sent: 1, inFlight: 2, uncertain: 1, waiting: 4, noEmail: 1 })
})

test('staff read where the latest notice stands, with no trailing 。', () => {
  assert.equal(noticeState(record('a')), null)

  const sent = noticeState(record('a', {
    noticeStatus: 'accepted', noticeUpdatedAt: '2026-11-13T06:02:00Z', noticeByName: '總召', noticeTo: 'seller@example.com'
  }))
  assert.equal(sent.text, '黃牛票通知：已寄出 11/13 14:02（總召）')
  assert.equal(sent.sent, true)

  const queued = noticeState(record('a', { noticeStatus: 'queued', noticeRequestedAt: '2026-11-13T06:01:00Z', noticeByName: '總召' }))
  assert.equal(queued.inFlight, true)
  assert.match(queued.text, /^黃牛票通知：寄送中 11\/13 14:01（總召）；/)

  // the record's email was changed after it went
  const moved = noticeState(record('a', { noticeStatus: 'accepted', noticeTo: 'old@example.com' }))
  assert.match(moved.text, /寄至 old@example\.com/)

  for (const status of ['accepted', 'queued', 'failed', 'uncertain', 'skipped']) {
    assert.doesNotMatch(noticeState(record('a', { noticeStatus: status })).text, /。$/, status)
  }
  assert.equal(wasNotified(record('a', { noticeStatus: 'uncertain' })), true)
  assert.equal(wasNotified(record('a', { noticeStatus: 'failed' })), false)
})
