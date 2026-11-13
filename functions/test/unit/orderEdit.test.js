import { test } from 'node:test'
import assert from 'node:assert/strict'

import { cleanOrderDetails, detailChanges, orderDetailsOf } from '../../lib/orderEdit.js'

const NOW = new Date('2026-11-13T00:00:00+08:00')
const order = (fields = {}) => ({
  customerName: '王小明', customerPhone: '0912345678', customerBirthday: '095/08/17',
  school: '建國中學', class: '205', number: '12', office: '', ...fields
})
const edit = (fields, current = order()) => cleanOrderDetails({ ...orderDetailsOf(current), ...fields }, current, NOW)

test('details are trimmed and the birthday is written as yyy/mm/dd', () => {
  assert.deepEqual(edit({ customerName: '  王大明 ', customerBirthday: '95/8/7', customerPhone: ' 0911 ' }), {
    customerName: '王大明', customerPhone: '0911', customerBirthday: '095/08/07',
    school: '建國中學', class: '205', number: '12', office: ''
  })
})

test('a name, a phone and a real birthday are required', () => {
  assert.throws(() => edit({ customerName: ' ... ' }), { code: 'invalid-argument' })
  assert.throws(() => edit({ customerPhone: '' }), { code: 'invalid-argument' })
  assert.throws(() => edit({ customerBirthday: '095/02/30' }), { code: 'invalid-argument' })
  assert.throws(() => edit({ customerBirthday: '' }), { code: 'invalid-argument' })
  // orders placed before birthdays were asked for may stay without one
  assert.equal(edit({ customerBirthday: '' }, order({ customerBirthday: '' })).customerBirthday, '')
})

test('the school must be one of the checkout choices; class, seat and office follow it', () => {
  assert.throws(() => edit({ school: '公關票' }), { code: 'invalid-argument' })
  assert.deepEqual(edit({ school: '建中老師', office: '莊三' }), {
    ...order(), school: '建中老師', class: '', number: '', office: '莊三'
  })
  assert.equal(edit({ school: '北一女中', office: '莊三' }).office, '')
  assert.equal(edit({ school: '北一女中' }).class, '205')
})

test('公關票 and 路宣 keep their school; 路宣 may stay without buyer details', () => {
  const guest = order({ complimentary: true, school: '公關票', class: '', number: '', customerPhone: '', customerBirthday: '' })
  assert.deepEqual(edit({ school: '建國中學', class: '101', customerName: '來賓' }, guest), {
    ...orderDetailsOf(guest), customerName: '來賓'
  })
  const street = { streetSale: true, school: '路宣', customerName: '', customerPhone: '' }
  assert.deepEqual(edit({}, street), orderDetailsOf(street))
  assert.equal(edit({ customerName: '路人' }, street).customerName, '路人')
  assert.throws(() => edit({ customerName: '!!' }, street), { code: 'invalid-argument' })
})

test('only the fields that differ are changes', () => {
  const before = orderDetailsOf(order())
  assert.deepEqual(detailChanges(before, before), {})
  assert.deepEqual(detailChanges(before, { ...before, customerPhone: '0900' }), { customerPhone: ['0912345678', '0900'] })
  assert.deepEqual(orderDetailsOf({ customerName: 3 }).customerName, '')
})
