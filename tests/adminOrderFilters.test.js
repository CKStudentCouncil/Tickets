import test from 'node:test'
import assert from 'node:assert/strict'
import {
  STATUS_TABS, criteriaFromQuery, criteriaToQuery, emptyCriteria, filterChips, localFilterCount,
  removeChip, summarizeOrders, tabOf
} from '../src/utils/adminOrderFilters.js'

test('the query string round-trips every filter and the search', () => {
  const criteria = {
    ...emptyCriteria(), school: '建國中學', emailStatus: 'failed', paid: false, delivered: true,
    ticketTypes: ['early', 'general'], buyer: 'declared', kind: 'street', serials: 'without',
    dateFrom: '2026-11-01', dateTo: '2026-11-08'
  }
  const query = criteriaToQuery(criteria, ' 王小明 ')
  assert.deepEqual(query, {
    q: '王小明', school: '建國中學', email: 'failed', paid: '0', delivered: '1', types: 'early,general',
    buyer: 'declared', kind: 'street', serials: 'without', from: '2026-11-01', to: '2026-11-08'
  })
  assert.deepEqual(criteriaFromQuery(query), { criteria, search: '王小明' })
  assert.deepEqual(criteriaToQuery(emptyCriteria()), {})
})

test('unknown or malformed query values are left out', () => {
  const { criteria, search } = criteriaFromQuery({
    email: 'toString', paid: 'yes', delivered: ['1', '0'], types: ',a,,a,', buyer: 'x',
    kind: 'constructor', serials: '', from: '2026-1-1', to: '2026-11-31x', q: ['first', 'second']
  })
  assert.deepEqual(criteria, { ...emptyCriteria(), delivered: true, ticketTypes: ['a'] })
  assert.equal(search, 'first')
  assert.deepEqual(criteriaFromQuery(), { criteria: emptyCriteria(), search: '' })
})

test('tabs are presets of 付款 and 領票; only 已領票未付款 warns', () => {
  assert.equal(tabOf(emptyCriteria()).id, 'all')
  assert.equal(tabOf({ paid: false, delivered: true }).id, 'deliveredNotPaid')
  assert.equal(tabOf({ paid: true, delivered: null }), null)
  assert.deepEqual(STATUS_TABS.filter((tab) => tab.warn).map((tab) => tab.id), ['deliveredNotPaid'])
  assert.equal(new Set(STATUS_TABS.map((tab) => `${tab.paid}/${tab.delivered}`)).size, STATUS_TABS.length)
})

test('chips name each finer filter and remove just that one', () => {
  const criteria = { ...emptyCriteria(), school: '北一女中', ticketTypes: ['early', 'gone'], kind: 'complimentary', dateTo: '2026-11-08' }
  const chips = filterChips(criteria, { early: '早鳥票' })
  assert.deepEqual(chips.map((chip) => chip.label), [
    '學校：北一女中', '票種：早鳥票', '票種：gone', '公關票', '購買日期：… ～ 2026-11-08'
  ])
  assert.equal(localFilterCount(criteria), 3)
  assert.deepEqual(removeChip(criteria, 'ticketTypes:early').ticketTypes, ['gone'])
  assert.equal(removeChip(criteria, 'school').school, 'all')
  assert.equal(removeChip(criteria, 'date').dateTo, '')
  assert.deepEqual(criteria.ticketTypes, ['early', 'gone'])
  assert.deepEqual(filterChips(emptyCriteria()), [])
})

test('summarizeOrders totals as the server summary does', () => {
  assert.deepEqual(summarizeOrders([
    { finalTotal: 500, paid: true, delivered: true },
    { finalTotal: '700', paid: false },
    { finalTotal: null, delivered: true }
  ]), { orderCount: 3, bookedAmount: 1200, paidAmount: 500, deliveredOrderCount: 2 })
})
