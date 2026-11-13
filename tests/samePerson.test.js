import test from 'node:test'
import assert from 'node:assert/strict'
import { groupSamePerson, groupSearchText } from '../src/utils/samePerson.js'

const order = (id, customerName, customerBirthday, customerEmail = '', createdAt = '') =>
  ({ id, customerName, customerBirthday, customerEmail, createdAt })

test('orders with the same name and birthday are grouped, however they were typed', () => {
  const { groups } = groupSamePerson([
    order('A', '王小明', '095/08/17', 'a@example.com', '2026-11-01T00:00:00Z'),
    order('B', '王 小明', '95/8/17', 'b@example.com', '2026-11-02T00:00:00Z'),
    order('C', '王小明', '095/08/18', 'c@example.com')
  ])

  assert.equal(groups.length, 1)
  assert.equal(groups[0].birthday, '095/08/17')
  assert.deepEqual(groups[0].names, ['王 小明', '王小明'])
  // newest first
  assert.deepEqual(groups[0].orders.map((item) => item.id), ['B', 'A'])
  assert.deepEqual(groups[0].accounts, ['b@example.com', 'a@example.com'])
})

test('one order alone is not a group, and orders without a birthday are counted apart', () => {
  const { groups, withoutBirthday } = groupSamePerson([
    order('A', '陳', ''),
    order('B', '陳', '090/01/01'),
    order('C', '', '090/01/01')
  ])
  assert.equal(groups.length, 0)
  assert.equal(withoutBirthday, 2)
})

test('accounts are compared without case or spaces, and groups of several accounts come first', () => {
  const { groups } = groupSamePerson([
    order('A', '李', '090/01/01', 'li@example.com'),
    order('B', '李', '090/01/01', ' LI@example.com'),
    order('C', '李', '090/01/01', 'li@example.com'),
    order('D', '張', '091/02/02', 'x@example.com'),
    order('E', '張', '091/02/02', 'y@example.com')
  ])

  assert.deepEqual(groups.map((group) => group.names[0]), ['張', '李'])
  assert.deepEqual(groups[1].accounts, ['li@example.com'])
})

test('a group is found by its names, birthday, accounts and order ids', () => {
  const { groups } = groupSamePerson([
    order('CKS1', '王小明', '095/08/17', 'a@example.com'),
    order('CKS2', '王小明', '095/08/17', 'b@example.com')
  ])
  const text = groupSearchText(groups[0])
  for (const word of ['王小明', '095/08/17', 'b@example.com', 'cks2']) assert.ok(text.includes(word), word)
})
