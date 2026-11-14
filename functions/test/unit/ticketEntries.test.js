import { test } from 'node:test'
import assert from 'node:assert/strict'

import { cleanSerial, entryId, numberOf, scalperStatusOf, serialVariants, ticketStatus, ticketsOn } from '../../lib/ticketEntries.js'

test('a number is one ticket however the desk typed it', () => {
  assert.equal(numberOf('0620'), '620')
  assert.equal(numberOf('620'), '620')
  assert.equal(numberOf('0000'), '0')
  assert.equal(numberOf('A-0124'), 'A-0124')
  assert.deepEqual(serialVariants('620'), ['620', '0620'])
  assert.deepEqual(serialVariants('0620'), ['0620', '620'])
  assert.deepEqual(serialVariants('1101'), ['1101'])
  assert.deepEqual(serialVariants('00620'), ['00620', '620', '0620'])
  assert.deepEqual(serialVariants('A-0124'), ['A-0124'])
  assert.equal(entryId('type-1', '0620'), 'type-1#620')
  assert.equal(entryId('a/b', '620'), 'a_b#620')
})

test('numbers are tidied as the desk keeps them', () => {
  assert.equal(cleanSerial(' No. ０６２０ '), '0620')
  assert.equal(cleanSerial('#620'), '620')
  for (const bad of ['', '票號', '0620/1', null, 620, '1'.repeat(13)]) assert.equal(cleanSerial(bad), '', String(bad))
})

const record = (fields) => ({ orderId: '', serials: [], status: 'suspected', ...fields })

test('a 黃牛紀錄 covers its order\'s tickets, and its numbers where they are not another order\'s', () => {
  const ticket = { orderId: 'CKS20261104AAAAAA', serial: '0620' }
  assert.equal(scalperStatusOf(ticket, []), null)
  assert.equal(scalperStatusOf(ticket, [record({ orderId: ' cks20261104aaaaaa' })]), 'suspected')
  assert.equal(scalperStatusOf(ticket, [record({ orderId: 'CKS20261104AAAAAA' }), record({ serials: ['620'], status: 'confirmed' })]), 'confirmed')
  assert.equal(scalperStatusOf(ticket, [record({ orderId: 'CKS20261104AAAAAA', status: 'cleared' })]), null)
  // another order's record with this number: its own ticket, unless that order is gone
  const other = record({ orderId: 'CKS20261112BBBBBB', serials: ['0620'] })
  assert.equal(scalperStatusOf(ticket, [other]), null)
  assert.equal(scalperStatusOf(ticket, [other], new Set(['CKS20261112BBBBBB'])), 'suspected')
  // a number on no order
  assert.equal(scalperStatusOf({ orderId: null, serial: '620' }, [other]), 'suspected')
  assert.equal(scalperStatusOf({ orderId: null, serial: '621' }, [other]), null)
})

test('what staff are told first', () => {
  const order = { paid: true }
  assert.equal(ticketStatus({ order }), 'ok')
  assert.equal(ticketStatus({ order: { paid: false } }), 'unpaid')
  assert.equal(ticketStatus({ order: null }), 'unregistered')
  assert.equal(ticketStatus({ order, entry: { active: true } }), 'entered')
  assert.equal(ticketStatus({ order, entry: { active: false } }), 'ok')
  assert.equal(ticketStatus({ order, entry: { active: true }, invalid: true }), 'invalid')
  assert.equal(ticketStatus({ order, invalid: true, cancelled: true }), 'cancelled')
  assert.equal(ticketStatus({ order, cancelled: true, scalper: 'suspected' }), 'scalper')
})

test('the tickets with a number on the orders found', () => {
  const orderWith = (stack, serials) => ({ ticketSerials: [{ stack, name: stack, serials }] })
  const found = [
    { id: 'A', data: orderWith('t1', ['0620', '0621']), cancelled: false },
    { id: 'B', data: orderWith('二售票', ['620']), cancelled: false },
    { id: 'C', data: orderWith('t1', ['0620']), cancelled: true },
    { id: 'D', data: orderWith('t2', ['0620']), cancelled: true }
  ]
  // C was cancelled and its ticket handed out again on A; D's stays
  assert.deepEqual(ticketsOn(found, '620').map((ticket) => [ticket.orderId, ticket.stack, ticket.serial, ticket.cancelled]), [
    ['A', 't1', '0620', false], ['B', '二售票', '620', false], ['D', 't2', '0620', true]
  ])
  assert.deepEqual(ticketsOn(found, '0999'), [])
})
