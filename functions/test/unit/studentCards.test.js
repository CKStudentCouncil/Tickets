import { test } from 'node:test'
import assert from 'node:assert/strict'

import { cardMatchesEmail, cleanEmail, cleanName, cleanStudentId, orderSummary, studentAccountEmail } from '../../lib/studentCards.js'

test('student IDs are 6–8 digits; spaces and full-width digits are tidied', () => {
  assert.equal(cleanStudentId('1130524'), '1130524')
  assert.equal(cleanStudentId(' 113 0524 '), '1130524')
  assert.equal(cleanStudentId('１１３０５２４'), '1130524')
  for (const bad of ['12345', '123456789', 'B1234567', '1130524@x', '', null, 1130524, ['1130524']]) {
    assert.equal(cleanStudentId(bad), '', String(bad))
  }
})

test('a student ID maps to its school account', () => {
  assert.equal(studentAccountEmail('1130524'), 'ck1130524@gl.ck.tp.edu.tw')
  assert.equal(studentAccountEmail('abc'), '')
  assert.equal(studentAccountEmail('11312345', '北一女中'), 'd11312345@gapps.fg.tp.edu.tw')
  assert.equal(studentAccountEmail('11312345', '師大附中'), '11312345@gs.hs.ntnu.edu.tw')
  assert.equal(studentAccountEmail('11312345', '其他學校或社會人士'), '')
  assert.equal(studentAccountEmail('11312345', '__proto__'), '')
})

test('a student card matches the 建中 or 友校 account with its 學號', () => {
  assert.equal(cardMatchesEmail('ck1130524@gl.ck.tp.edu.tw', '1130524'), true)
  assert.equal(cardMatchesEmail(' D11312345@gapps.fg.tp.edu.tw', '11312345'), true)
  assert.equal(cardMatchesEmail('11312345@gs.hs.ntnu.edu.tw', '11312345'), true)
  assert.equal(cardMatchesEmail('11312345@gs.hs.ntnu.edu.tw', '11312346'), false)
  // 北一女中's accounts are d{學號}; 建中's ck{學號}
  assert.equal(cardMatchesEmail('11312345@gapps.fg.tp.edu.tw', '11312345'), false)
  assert.equal(cardMatchesEmail('11312345@gl.ck.tp.edu.tw', '11312345'), false)
  assert.equal(cardMatchesEmail('11312345@gmail.com', '11312345'), false)
  assert.equal(cardMatchesEmail('', ''), false)
  assert.equal(cardMatchesEmail(undefined, '11312345'), false)
})

test('order summaries carry only what staff need to pick the order', () => {
  const createdAt = { toDate: () => new Date('2026-11-01T02:03:04Z') }
  const summary = orderSummary('CKS20261101ABCDEF', {
    customerName: '王小明', customerPhone: '0912345678', ticketCode: 'secret', delivered: true, paid: false,
    items: [{ name: '一階票', quantity: 2, price: 900 }], createdAt
  })
  assert.deepEqual(summary, {
    id: 'CKS20261101ABCDEF', customerName: '王小明', school: '', delivered: true, paid: false,
    items: [{ name: '一階票', quantity: 2 }], createdAt: '2026-11-01T02:03:04.000Z'
  })
})

test('names are trimmed and must be short', () => {
  assert.equal(cleanName('  王小明 '), '王小明')
  assert.equal(cleanName('Amy   Chen'), 'Amy Chen')
  assert.equal(cleanName('王小明'.padEnd(51, '明')), '')
  for (const bad of ['', '   ', null, 12, ['王小明']]) assert.equal(cleanName(bad), '', String(bad))
})

test('emails are trimmed and must look like one', () => {
  assert.equal(cleanEmail(' Lee@Example.com '), 'Lee@Example.com')
  for (const bad of ['lee', 'lee@', 'a b@c.d', '', null, `${'a'.repeat(250)}@x.tw`]) assert.equal(cleanEmail(bad), '', String(bad))
})
