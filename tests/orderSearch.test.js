import test from 'node:test'
import assert from 'node:assert/strict'
import { createOrderFilter, createOrderMatcher, highlightParts } from '../src/utils/orderSearch.js'

const order = {
  id: 'CKS202611050123', customerName: '王小明', customerEmail: 'Buyer@Example.com',
  customerPhone: '+886 (912) 345-678', school: '建國中學', class: '高一三班',
  number: 12, office: '教務處', deliveryUpdatedByName: '取票人員',
  paymentUpdatedByName: '收款人員', items: [{ name: '學生票' }]
}

test('searches order identifiers, customer details, school details and ticket names', () => {
  for (const search of [
    'cks202611', '小明', 'BUYER@example', '建國', '一三班', '12', '教務', '學生', '取票', '收款'
  ]) assert.equal(createOrderMatcher(search)(order), true, search)
  assert.equal(createOrderMatcher('其他學校')(order), false)
})

test('normalizes fullwidth text, case and phones containing punctuation or spaces', () => {
  for (const search of [
    '+886 (912) 345-678', '886912345678', '912345', '９１２３４５６７８',
    '912 345 678', '912.345.678', ' ＢＵＹＥＲ＠ＥＸＡＭＰＬＥ．ＣＯＭ '
  ]) assert.equal(createOrderMatcher(search)(order), true, search)
  assert.equal(createOrderMatcher('0912 345 678')({ customerPhone: '0912-345-678' }), true)
  assert.equal(createOrderMatcher('0912345678')({ customerPhone: '０９１２　３４５　６７８' }), true)
})

test('requires every term while allowing terms to match distinct order fields', () => {
  assert.equal(createOrderMatcher('王小明 建國 學生票')(order), true)
  assert.equal(createOrderMatcher('王小明 912-345 教務')(order), true)
  assert.equal(createOrderMatcher('王小明 其他學校')(order), false)
  assert.equal(createOrderMatcher('abcdef')({ customerName: 'abc', school: 'def' }), false)
})

test('phone-only terms require contiguous digits in their original order', () => {
  const phoneOrder = { customerPhone: '0912-345-678' }
  for (const search of ['912 345', '345 678', '912.345.678', '０９１２　３４５　６７８']) {
    assert.equal(createOrderMatcher(search)(phoneOrder), true, search)
  }
  for (const search of ['345 912', '912 678', '345 678 912', '0912 678']) {
    assert.equal(createOrderMatcher(search)(phoneOrder), false, search)
  }
})

test('numeric terms can match class and seat without matching separate phone segments', () => {
  const classOrder = { customerPhone: '0912-345-678', class: '305', number: 12 }
  assert.equal(createOrderMatcher('305 12')(classOrder), true)
  assert.equal(createOrderMatcher('12 305')(classOrder), true)
  assert.equal(createOrderMatcher('305 345')(classOrder), false)
  assert.equal(createOrderMatcher('12 678')(classOrder), false)
  assert.equal(createOrderMatcher('345 912')({ office: '345 912', customerPhone: '0912345678' }), true)
  assert.equal(createOrderMatcher('王小明 912-345')(order), true)
})

test('finds an order by the number of a paper ticket handed over for it', () => {
  const collected = {
    ...order,
    ticketSerials: [
      { stack: '二售票', name: '二售票', serials: ['0124', '0125'] },
      { stack: 'early', name: '早鳥票', serials: ['A-0031'] }
    ]
  }
  for (const search of ['0124', '0125', '０１２５', 'a-0031', 'A-0031', '王小明 0124']) {
    assert.equal(createOrderMatcher(search)(collected), true, search)
  }
  // numbers of other tickets, and two numbers run together
  for (const search of ['0126', '01240125', '0124 0199']) {
    assert.equal(createOrderMatcher(search)(collected), false, search)
  }
  assert.equal(createOrderMatcher('0124')(order), false)
  // the stack's name is found as a ticket name, not through the numbers
  assert.equal(createOrderMatcher('早鳥票')(collected), false)
  assert.equal(createOrderMatcher('0124')({ ticketSerials: 'legacy' }), false)
  assert.equal(createOrderMatcher('0124')({ ticketSerials: [null, { stack: 'x', serials: [] }] }), false)
})

test('handles missing legacy fields and numeric values; blank search matches all', () => {
  assert.equal(createOrderMatcher('missing')({}), false)
  assert.equal(createOrderMatcher('missing')({ items: [null, {}] }), false)
  assert.equal(createOrderMatcher('12')({ number: 12 }), true)
  assert.equal(createOrderMatcher('123456')({ customerPhone: 123456 }), true)
  assert.equal(createOrderMatcher(' \t　 ')(null), true)
})

test('欄位:值 narrows a term to one field; other terms still match anywhere', () => {
  const collected = { ...order, ticketSerials: [{ stack: 'early', name: '早鳥票', serials: ['0124'] }] }
  for (const search of [
    '班級:一三', 'class:一三', '班級：一三', '座號:12', '姓名:小明', 'name:小明 建國', '電話:912-345',
    'email:buyer@', '學校:建國', '辦公室:教務', '票種:學生', '票號:0124', '訂單:cks2026', '更新者:取票', 'staff:收款'
  ]) assert.equal(createOrderMatcher(search)(collected), true, search)
  for (const search of ['班級:12', '座號:1', '姓名:建國', '電話:999', '票號:0125', '票種:早鳥', '更新者:小明']) {
    assert.equal(createOrderMatcher(search)(collected), false, search)
  }
  // an unknown field is plain text, an empty one is left out
  assert.equal(createOrderMatcher('abc:小明')(order), false)
  assert.equal(createOrderMatcher('姓名: 小明')(order), true)
})

test('createOrderFilter applies each admin filter that is set', () => {
  const at = (day) => ({ toDate: () => new Date(`${day}T10:00:00+08:00`) })
  const orders = [
    { id: 'a', paid: true, delivered: false, school: '建國中學', emailStatus: 'queued', buyerType: 'student', items: [{ ticketTypeId: 'early' }], createdAt: at('2026-11-01') },
    { id: 'b', paid: false, delivered: true, school: '北一女中', emailStatus: 'failed', buyerType: 'student', studentDeclared: true, items: [{ id: 'general' }], createdAt: at('2026-11-05'), ticketSerials: [{ stack: 'general', serials: ['0001'] }] },
    { id: 'c', paid: true, delivered: true, school: '', emailStatus: 'skipped', buyerType: 'public', streetSale: true, items: [{ ticketTypeId: 'general' }], createdAt: at('2026-11-09') },
    { id: 'd', paid: false, delivered: false, complimentary: true, emailStatus: 'sent', buyerType: 'public', items: [], createdAt: null }
  ]
  const ids = (criteria) => orders.filter(createOrderFilter(criteria)).map((item) => item.id).join('')
  assert.equal(ids({}), 'abcd')
  assert.equal(ids({ paid: false, delivered: true }), 'b')
  assert.equal(ids({ paid: true, delivered: false }), 'a')
  assert.equal(ids({ school: '建國中學' }), 'a')
  assert.equal(ids({ school: 'all', emailStatus: 'pending' }), 'a')
  assert.equal(ids({ emailStatus: 'accepted' }), 'd')
  assert.equal(ids({ ticketTypes: ['general'] }), 'bc')
  assert.equal(ids({ ticketTypes: ['early', 'general'] }), 'abc')
  assert.equal(ids({ buyer: 'student' }), 'a')
  assert.equal(ids({ buyer: 'declared' }), 'b')
  assert.equal(ids({ buyer: 'public' }), 'cd')
  assert.equal(ids({ kind: 'street' }), 'c')
  assert.equal(ids({ kind: 'complimentary' }), 'd')
  assert.equal(ids({ kind: 'regular' }), 'ab')
  assert.equal(ids({ serials: 'with' }), 'b')
  assert.equal(ids({ serials: 'without' }), 'acd')
  // whole Taipei days, both ends included; orders without a time are left out
  assert.equal(ids({ dateFrom: '2026-11-05' }), 'bc')
  assert.equal(ids({ dateTo: '2026-11-05' }), 'ab')
  assert.equal(ids({ dateFrom: '2026-11-02', dateTo: '2026-11-08' }), 'b')
  assert.equal(ids({ dateFrom: 'not a day' }), 'abcd')
  assert.equal(createOrderFilter({})(null), false)
})

test('highlightParts marks what the search looks for, field values included', () => {
  const marked = (text, search) => highlightParts(text, search).map((part) => (part.match ? `[${part.text}]` : part.text)).join('')
  assert.equal(marked('Buyer@Example.com', 'example'), 'Buyer@[Example].com')
  assert.equal(marked('王小明', '小明 建國'), '王[小明]')
  assert.equal(marked('0124、0125', '票號:0125'), '0124、[0125]')
  assert.equal(marked('aaa', 'aa'), '[aaa]')
  assert.equal(marked('王小明', ''), '王小明')
  assert.deepEqual(highlightParts('', 'x'), [])
  assert.deepEqual(highlightParts(null, ''), [])
})
