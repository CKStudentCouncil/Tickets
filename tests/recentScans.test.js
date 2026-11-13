import test from 'node:test'
import assert from 'node:assert/strict'
import { RECENT_LIMIT, addRecent, cleanRecent, recentStatusText, recentTime } from '../src/utils/recentScans.js'

const row = (id, at, extra = {}) => ({ id, name: `買家${id}`, at, status: 'open', how: '', ...extra })

test('a scan goes on top, and the same order scanned again moves up instead of twice', () => {
  let list = addRecent([], row('A', 1))
  list = addRecent(list, row('B', 2))
  list = addRecent(list, row('A', 3))
  assert.deepEqual(list.map((item) => [item.id, item.at]), [['A', 3], ['B', 2]])
})

test('the list keeps the newest RECENT_LIMIT orders', () => {
  let list = []
  for (let i = 0; i < RECENT_LIMIT + 5; i++) list = addRecent(list, row(`O${i}`, i))
  assert.equal(list.length, RECENT_LIMIT)
  assert.equal(list[0].id, `O${RECENT_LIMIT + 4}`)
  assert.equal(list.at(-1).id, 'O5')
})

test('collected here says how; opening it again keeps that, until it is no longer delivered', () => {
  let list = addRecent([], row('A', 1))
  list = addRecent(list, row('A', 2, { status: 'delivered', how: 'QR＋學生證・No. 12' }))
  assert.equal(recentStatusText(list[0]), '已領票・QR＋學生證・No. 12')
  list = addRecent(list, { id: 'A', name: '', at: 3, status: 'delivered' })
  assert.equal(list[0].how, 'QR＋學生證・No. 12')
  assert.equal(list[0].name, '買家A')
  list = addRecent(list, { id: 'A', name: '買家A', at: 4, status: 'open' })
  assert.equal(recentStatusText(list[0]), '未領票')
})

test('an order that is not there says so', () => {
  assert.equal(recentStatusText(row('X', 1, { status: 'gone', how: '已取消' })), '已取消')
  assert.equal(recentStatusText(row('X', 1, { status: 'gone' })), '找不到')
})

test('what was saved is tidied: broken rows and repeats are dropped', () => {
  assert.deepEqual(cleanRecent('nope'), [])
  assert.deepEqual(cleanRecent([null, { id: 'A' }, row('B', 1, { status: 'weird' }), row('C', 2), row('C', 1), { ...row('D', 3), extra: 1 }]).map((item) => item.id), ['C', 'D'])
})

test('a time today shows the hour, another day the date too (Taipei)', () => {
  const now = Date.parse('2026-11-12T06:00:00Z') // 14:00 in Taipei
  assert.equal(recentTime(Date.parse('2026-11-12T05:05:00Z'), now), '13:05')
  assert.equal(recentTime(Date.parse('2026-11-11T15:30:00Z'), now), '11/11 23:30')
})
