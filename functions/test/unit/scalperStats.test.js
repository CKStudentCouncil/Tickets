import { test } from 'node:test'
import assert from 'node:assert/strict'

import { caughtOrderIds, caughtTickets, publicStatsOf } from '../../lib/scalperStats.js'

const record = (id, fields) => ({ id, orderId: '', serials: [], status: 'suspected', ...fields })
const order = (id, quantity, fields = {}) => ({
  id,
  items: [{ id: 't1', name: '一售票', price: 350, quantity }],
  ...fields
})

test('each order is counted once, by its tickets; 已排除 records count nothing', () => {
  const reports = [
    record('a', { orderId: 'CKS20261112AAAAAA' }),
    record('b', { orderId: ' cks20261112aaaaaa', status: 'confirmed' }),
    record('c', { orderId: 'CKS20261104BBBBBB', serials: ['803'] }),
    record('d', { orderId: 'CKS20261112CCCCCC', status: 'cleared' })
  ]
  assert.deepEqual(caughtOrderIds(reports), ['CKS20261112AAAAAA', 'CKS20261104BBBBBB'])

  const orders = new Map([
    ['CKS20261112AAAAAA', order('CKS20261112AAAAAA', 2, { invalid: { via: 'scalper' } })],
    ['CKS20261104BBBBBB', order('CKS20261104BBBBBB', 3, { cancelled: true })],
    ['CKS20261112CCCCCC', order('CKS20261112CCCCCC', 4)]
  ])
  assert.deepEqual(caughtTickets(reports, orders), { tickets: 5, confirmed: 2, invalid: 5, orders: 2, unknown: 0 })
})

test('a record without an order counts its paper ticket numbers, not those on a counted order', () => {
  const reports = [
    record('a', { orderId: 'CKS20261104BBBBBB' }),
    record('b', { serials: ['803', '0901', '0902'], status: 'confirmed' }),
    record('c', { serials: ['0902'] }),
    // purged, with no numbers: nothing to count
    record('d', { orderId: 'CKS20261101GONE00' })
  ]
  const orders = new Map([
    ['CKS20261104BBBBBB', order('CKS20261104BBBBBB', 3, {
      ticketSerials: [{ stack: 't1', name: '一售票', serials: ['803', '804', '805'] }]
    })]
  ])
  assert.deepEqual(caughtTickets(reports, orders), { tickets: 5, confirmed: 2, invalid: 0, orders: 1, unknown: 1 })
})

test('the public numbers leave out the order and record counts', () => {
  assert.deepEqual(
    publicStatsOf({ tickets: 5, confirmed: 2, invalid: 3, orders: 1, unknown: 1 }),
    { tickets: 5, confirmed: 2, invalid: 3 }
  )
  assert.deepEqual(publicStatsOf(caughtTickets([])), { tickets: 0, confirmed: 0, invalid: 0 })
})
