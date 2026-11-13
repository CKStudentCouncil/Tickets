import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SERIAL_MAX,
  SHARED_STACK,
  advanceStacks,
  cleanSerial,
  duplicatesText,
  nextSerial,
  orderStacks,
  plannedSerials,
  recordedSerials,
  recordedSerialsText,
  serialRanges,
  serialRun,
  serialsRequest,
  serialsText,
  stackOf
} from '../src/utils/ticketSerials.js'

const first = { ticketTypeId: 'open', name: '一階票', quantity: 2 }
const second = { ticketTypeId: 'second', name: '一般二售票', quantity: 1 }
const friends = { ticketTypeId: 'friends', name: '友校二售票', quantity: 2 }

test('a typed number is tidied: full-width digits, case, spaces and a leading No. or #', () => {
  assert.equal(cleanSerial('0124'), '0124')
  assert.equal(cleanSerial('０１２４'), '0124')
  assert.equal(cleanSerial(' 01 24 '), '0124')
  assert.equal(cleanSerial('a-0124'), 'A-0124')
  assert.equal(cleanSerial('No. 0124'), '0124')
  assert.equal(cleanSerial('no0124'), '0124')
  assert.equal(cleanSerial('#0124'), '0124')
  assert.equal(cleanSerial('№0124'), '0124')
  assert.equal(cleanSerial(124), '124')
  assert.equal(cleanSerial('1'.repeat(SERIAL_MAX)), '1'.repeat(SERIAL_MAX))
  for (const bad of ['', null, undefined, '1'.repeat(SERIAL_MAX + 1), '01_24', '01/24', '-0124', '0124-', '票號', 'No.', '#']) {
    assert.equal(cleanSerial(bad), '', String(bad))
  }
})

test('the next number counts the last digits up, as wide as printed', () => {
  assert.equal(nextSerial('0124'), '0125')
  assert.equal(nextSerial('0099'), '0100')
  assert.equal(nextSerial('9999'), '10000')
  assert.equal(nextSerial('A-099'), 'A-100')
  assert.equal(nextSerial('A1B2'), 'A1B3')
  assert.equal(nextSerial('0124', 3), '0127')
  assert.equal(nextSerial(' no. 0124 '), '0125')
  // nothing to count, or it would not fit on a ticket any more
  assert.equal(nextSerial('ABC'), '')
  assert.equal(nextSerial('A1B'), '')
  assert.equal(nextSerial(''), '')
  assert.equal(nextSerial('9'.repeat(SERIAL_MAX)), '')
})

test('numbers in a row from the first one', () => {
  assert.deepEqual(serialRun('0124', 3), ['0124', '0125', '0126'])
  assert.deepEqual(serialRun('0124', 1), ['0124'])
  assert.deepEqual(serialRun('0124', 0), [])
  assert.deepEqual(serialRun('', 2), [])
  assert.deepEqual(serialRun(undefined, 2), [])
  // stops where it cannot count on
  assert.deepEqual(serialRun('ABC', 2), ['ABC'])
  assert.deepEqual(serialRun(`${'9'.repeat(SERIAL_MAX - 1)}8`, 3), [`${'9'.repeat(SERIAL_MAX - 1)}8`, '9'.repeat(SERIAL_MAX)])
})

test('numbers in a row read as one range', () => {
  assert.deepEqual(serialRanges(['0124', '0125', '0126', '0130']), ['0124–0126', '0130'])
  assert.deepEqual(serialRanges(['0124']), ['0124'])
  assert.deepEqual(serialRanges([]), [])
  assert.deepEqual(serialRanges(['0125', '0124']), ['0125', '0124'])
  assert.deepEqual(serialRanges(['0099', '0100', 'A-01', 'A-02']), ['0099–0100', 'A-01–A-02'])
  assert.equal(serialsText(['0124', '0125', '0126', '0130']), '0124–0126、0130')
  assert.equal(serialsText([]), '')
})

test('every 二售票 type is one stack; other types have their own', () => {
  for (const name of ['一般二售票', '友校二售票', '二售票（友校預購）', ' 二售票 ']) {
    assert.deepEqual(stackOf({ ticketTypeId: 'any', name }), { stack: SHARED_STACK, name: SHARED_STACK }, name)
  }
  assert.equal(SHARED_STACK, '二售票')
  assert.deepEqual(stackOf({ ticketTypeId: 'early', id: 'other', name: '早鳥票' }), { stack: 'early', name: '早鳥票' })
  assert.deepEqual(stackOf({ id: 'open', name: '一階票' }), { stack: 'open', name: '一階票' })
  assert.deepEqual(stackOf({ name: '一階票' }), { stack: '一階票', name: '一階票' })
  assert.deepEqual(stackOf({ ticketTypeId: 't1' }), { stack: 't1', name: 't1' })
  assert.deepEqual(stackOf({}), { stack: 'ticket', name: 'ticket' })
  assert.deepEqual(stackOf(null), { stack: 'ticket', name: 'ticket' })
})

test('an order takes from each stack once, in the order of its items', () => {
  assert.deepEqual(orderStacks({ items: [second, first, friends] }), [
    { stack: SHARED_STACK, name: SHARED_STACK, count: 3 },
    { stack: 'open', name: '一階票', count: 2 }
  ])
  assert.deepEqual(orderStacks({ items: [first, { ...first, quantity: 0 }, { ...second, quantity: '2' }, { ...friends, quantity: 1.5 }, null] }), [
    { stack: 'open', name: '一階票', count: 2 }
  ])
  assert.deepEqual(orderStacks({}), [])
  assert.deepEqual(orderStacks(null), [])
})

test('the numbers recorded on an order', () => {
  const order = {
    ticketSerials: [
      { stack: SHARED_STACK, name: SHARED_STACK, serials: ['0124', '0125'] },
      { stack: 'open', serials: ['0031'] },
      { stack: 'empty', name: '空的', serials: [] },
      { name: '沒有疊', serials: ['1'] },
      null
    ]
  }
  assert.deepEqual(recordedSerials(order), [
    { stack: SHARED_STACK, name: SHARED_STACK, serials: ['0124', '0125'] },
    { stack: 'open', name: 'open', serials: ['0031'] }
  ])
  assert.equal(recordedSerialsText(order), '二售票 0124–0125、open 0031')
  // one stack: the numbers alone
  assert.equal(recordedSerialsText({ ticketSerials: [{ stack: 'open', name: '一階票', serials: ['0124', '0125', '0130'] }] }), '0124–0125、0130')
  for (const none of [{}, null, { ticketSerials: 'x' }, { ticketSerials: [] }]) {
    assert.deepEqual(recordedSerials(none), [])
    assert.equal(recordedSerialsText(none), '')
  }
})

test('the numbers to hand over: the next on each stack, unless staff typed others', () => {
  const order = { items: [first, second, friends] }
  // the desk has given out from the 一階票 stack only
  assert.deepEqual(plannedSerials(order, { open: '0124' }), [
    { stack: 'open', name: '一階票', count: 2, serials: ['0124', '0125'], source: 'next' },
    { stack: SHARED_STACK, name: SHARED_STACK, count: 3, serials: [], source: 'none' }
  ])
  assert.deepEqual(plannedSerials(order), [
    { stack: 'open', name: '一階票', count: 2, serials: [], source: 'none' },
    { stack: SHARED_STACK, name: SHARED_STACK, count: 3, serials: [], source: 'none' }
  ])
  // typed for this order: as typed, cut to the tickets it has; [] records none
  const typed = plannedSerials(order, { open: '0124', [SHARED_STACK]: '0031' }, { open: [], [SHARED_STACK]: ['0040', '0050', '0060', '0070'] })
  assert.deepEqual(typed, [
    { stack: 'open', name: '一階票', count: 2, serials: [], source: 'none' },
    { stack: SHARED_STACK, name: SHARED_STACK, count: 3, serials: ['0040', '0050', '0060'], source: 'typed' }
  ])
  // an override that is not a list is not one
  assert.equal(plannedSerials(order, { open: '0124' }, { open: null })[0].source, 'next')
  assert.deepEqual(serialsRequest(typed), [{ stack: SHARED_STACK, serials: ['0040', '0050', '0060'] }])
  assert.deepEqual(serialsRequest(plannedSerials(order)), [])
})

test('a stack goes on from the last number handed over', () => {
  const next = { open: '0124', early: '0007' }
  const after = advanceStacks(next, [
    { stack: 'open', serials: ['0124', '0125'] },
    { stack: SHARED_STACK, serials: ['0099'] },
    { stack: 'early', serials: ['ABC'] },
    { stack: 'none', serials: [] }
  ])
  assert.deepEqual(after, { open: '0126', early: '0007', [SHARED_STACK]: '0100' })
  // the desk's own record is not changed in place
  assert.deepEqual(next, { open: '0124', early: '0007' })
  assert.deepEqual(advanceStacks({}, []), {})
})

test('a number on another order too is said, once', () => {
  assert.equal(duplicatesText(), '')
  assert.equal(duplicatesText([]), '')
  const mine = { stack: 'open', name: '一階票', serial: '0124', orderId: 'CKS20261107TESTAA', customerName: '王小明' }
  assert.equal(duplicatesText([mine]), 'No. 0124 也記在 王小明 的訂單。請看一下手上的票，號碼不對就改')
  assert.equal(duplicatesText([mine, { ...mine }]), 'No. 0124 也記在 王小明 的訂單。請看一下手上的票，號碼不對就改')
  assert.equal(duplicatesText([{ ...mine, customerName: '' }]), 'No. 0124 也記在訂單 CKS20261107TESTAA。請看一下手上的票，號碼不對就改')
  // several stacks: each says which
  assert.equal(
    duplicatesText([mine, { stack: SHARED_STACK, name: SHARED_STACK, serial: '0031', orderId: 'CKS20261107TESTBB', customerName: '' }]),
    '一階票 No. 0124 也記在 王小明 的訂單；二售票 No. 0031 也記在訂單 CKS20261107TESTBB。請看一下手上的票，號碼不對就改'
  )
})
