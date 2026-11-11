import { test } from 'node:test'
import assert from 'node:assert/strict'

import { orderStacks, sameSerials, serialKeysOf, serialsInput, serialsOf, stackOf } from '../../lib/ticketSerials.js'

const order = {
  items: [
    { ticketTypeId: 'second', name: '一般二售票', quantity: 2 },
    { ticketTypeId: 'first', name: '一售票', quantity: 1 },
    { ticketTypeId: 'friend', name: '二售票（友校預購）', quantity: 1 },
    { ticketTypeId: 'gone', name: '早鳥票', quantity: 0 }
  ]
}
const rejects = (value, target = order) => assert.throws(() => serialsInput(value, target), { code: 'invalid-argument' }, JSON.stringify(value))

test('every 二售票 type is one stack; other types are a stack each', () => {
  for (const name of ['二售票', '一般二售票', '友校二售票', '二售票（友校預購）']) {
    assert.deepEqual(stackOf({ ticketTypeId: 'x', name }), { stack: '二售票', name: '二售票' })
  }
  assert.deepEqual(stackOf({ ticketTypeId: 'first', id: 'old', name: '一售票' }), { stack: 'first', name: '一售票' })
  assert.deepEqual(stackOf({ id: 'old', name: '一售票' }), { stack: 'old', name: '一售票' })
  assert.deepEqual(stackOf({ name: '一階票' }), { stack: '一階票', name: '一階票' })
  assert.deepEqual(orderStacks(order), [
    { stack: '二售票', name: '二售票', count: 3 },
    { stack: 'first', name: '一售票', count: 1 }
  ])
  assert.deepEqual(orderStacks({}), [])
})

test('numbers are tidied and kept by stack, in the order of the order\'s items', () => {
  assert.equal(serialsInput(undefined, order), null)
  assert.equal(serialsInput(null, order), null)
  assert.deepEqual(serialsInput([], order), [])
  assert.deepEqual(serialsInput([{ stack: 'first', serials: [] }], order), [])
  const groups = serialsInput([
    { stack: 'first', serials: [' ００３１ '] },
    { stack: '二售票', name: 'forged', serials: ['a-099', 'A-100'] }
  ], order)
  assert.deepEqual(groups, [
    { stack: '二售票', name: '二售票', serials: ['A-099', 'A-100'] },
    { stack: 'first', name: '一售票', serials: ['0031'] }
  ])
  assert.deepEqual(serialKeysOf(groups), ['二售票#A-099', '二售票#A-100', 'first#0031'])
})

test('numbers that cannot be the order\'s are refused', () => {
  rejects('0124')
  rejects([{ stack: 'first' }])
  rejects([{ serials: ['0124'] }])
  rejects([{ stack: 'first', serials: [124] }])
  rejects([{ stack: 'first', serials: ['01 24'] }])
  rejects([{ stack: 'first', serials: ['-0124'] }])
  rejects([{ stack: 'first', serials: ['0'.repeat(13)] }])
  rejects([{ stack: 'first', serials: ['0124', '0125'] }])
  rejects([{ stack: '二售票', serials: ['0124', '0124'] }])
  rejects([{ stack: 'first', serials: ['0124'] }, { stack: 'first', serials: ['0125'] }])
  rejects([{ stack: 'gone', serials: ['0124'] }])
  rejects([{ stack: 'elsewhere', serials: ['0124'] }])
})

test('recorded numbers are read back, and compared by stack and number', () => {
  assert.deepEqual(serialsOf({}), [])
  assert.deepEqual(serialsOf({ ticketSerials: 'x' }), [])
  const saved = { ticketSerials: [{ stack: 'first', name: '一售票', serials: ['0031'] }, { stack: 'empty', serials: [] }, null] }
  assert.deepEqual(serialsOf(saved), [{ stack: 'first', name: '一售票', serials: ['0031'] }])
  assert.ok(sameSerials(serialsOf(saved), [{ stack: 'first', name: 'other name', serials: ['0031'] }]))
  assert.ok(!sameSerials(serialsOf(saved), [{ stack: 'first', serials: ['0032'] }]))
  assert.ok(!sameSerials(serialsOf(saved), []))
})
