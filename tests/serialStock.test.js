import test from 'node:test'
import assert from 'node:assert/strict'
import {
  RANGE_SIZE_MAX,
  numberRanges,
  numbersText,
  leftBreakdown,
  numberState,
  parseSerialRanges,
  rangeTargets,
  sectionOf,
  serialNumber,
  serialStock,
  targetsText
} from '../src/utils/serialStock.js'

// the ticket types as settings/ticketTypes holds them
const TYPES = [
  { id: 'early', name: '早鳥票' },
  { id: 'first', name: '一售票' },
  { id: 'friends', name: '本校暨友校二售票' },
  { id: 'general', name: '一般二售票' },
  { id: 'test', name: '測試票' }
]

const RANGES_TEXT = `301-500早鳥
501-1100 一售
師大附中 1101～1152
北一 1153～1256
中山 1257～1366
景美 1367～1469
成功1470～1526`

let nextId = 0
function order({ type = 'early', name = '早鳥票', quantity = 1, school = '建國中學', serials, stack = type, ...rest } = {}) {
  nextId += 1
  return {
    id: `O${nextId}`,
    school,
    items: [{ id: type, ticketTypeId: type, name, quantity }],
    delivered: !!serials,
    ...(serials ? { ticketSerials: [{ stack, name, serials }] } : {}),
    ...rest
  }
}

test('ranges are read as typed: label before or after, any dash or tilde', () => {
  const { ranges, errors } = parseSerialRanges(RANGES_TEXT)
  assert.deepEqual(errors, [])
  assert.deepEqual(ranges.map(({ from, to, label }) => [from, to, label]), [
    [301, 500, '早鳥'],
    [501, 1100, '一售'],
    [1101, 1152, '師大附中'],
    [1153, 1256, '北一'],
    [1257, 1366, '中山'],
    [1367, 1469, '景美'],
    [1470, 1526, '成功']
  ])
  assert.deepEqual(ranges.map((range) => range.line), [1, 2, 3, 4, 5, 6, 7])
})

test('a range line may use full-width digits, 至, a colon, or be one number', () => {
  const { ranges } = parseSerialRanges('早鳥：０３０１－０５００\n\n補印 1527\n一售 501 至 600')
  assert.deepEqual(ranges.map(({ line, from, to, label }) => [line, from, to, label]), [
    [1, 301, 500, '早鳥'],
    [3, 1527, 1527, '補印'],
    [4, 501, 600, '一售']
  ])
})

test('a line without numbers, backwards, too long or overlapping is reported, not kept', () => {
  const { ranges, errors } = parseSerialRanges(`早鳥 301-500
一售
600-501
1-${RANGE_SIZE_MAX + 1}
北一 450-520
1234567890`)
  assert.equal(ranges.length, 1)
  assert.deepEqual(errors.map(({ line, message }) => [line, message]), [
    [2, '這行要有號碼，例如 301-500 早鳥'],
    [3, '起號比迄號大'],
    [4, `一段最多 ${RANGE_SIZE_MAX} 張`],
    [5, '和第 1 行的 301–500 重疊'],
    [6, '號碼太長']
  ])
  assert.equal(errors[0].text, '一售')
})

test('a label names ticket types by name, with or without 票, and schools by short name', () => {
  const stacks = (label) => rangeTargets(label, TYPES).stacks.map((entry) => entry.name)
  const schools = (label) => rangeTargets(label, TYPES).schools
  assert.deepEqual(stacks('早鳥'), ['早鳥票'])
  assert.deepEqual(stacks('一售票'), ['一售票'])
  // every 二售票 type is one stack
  assert.deepEqual(stacks('友校二售'), ['二售票'])
  assert.deepEqual(stacks('一般二售'), ['二售票'])
  assert.deepEqual(stacks('北一'), [])
  assert.deepEqual(schools('北一'), ['北一女中'])
  assert.deepEqual(schools('中山'), ['中山女高'])
  assert.deepEqual(schools('師大附中'), ['師大附中'])
  assert.deepEqual(schools('成功'), ['成功高中'])
  assert.deepEqual(schools('早鳥'), [])
  // 建中 inside 建中老師 is not 建國中學 too
  assert.deepEqual(schools('建中老師'), ['建中老師'])
  assert.deepEqual(rangeTargets('建中 二售', TYPES).stacks.map((entry) => entry.stack), ['二售票'])
  assert.deepEqual(schools('建中 二售'), ['建國中學'])
})

test('what a range is for reads as one line', () => {
  assert.equal(targetsText(rangeTargets('早鳥', TYPES)), '早鳥票・全部學校')
  assert.equal(targetsText(rangeTargets('景美', TYPES)), '全部票種・景美女中')
  assert.equal(targetsText(rangeTargets('補印', TYPES)), '全部票種・全部學校')
})

test('a recorded number is compared as a number, however it was typed', () => {
  assert.equal(serialNumber('0302'), 302)
  assert.equal(serialNumber('302'), 302)
  assert.equal(serialNumber('A-0124'), null)
  assert.equal(serialNumber(''), null)
  assert.equal(serialNumber('1234567890'), null)
})

test('numbers in a row read as one range', () => {
  assert.deepEqual(numberRanges([315, 316, 317, 333, 335, 336]), ['315–317', '333', '335–336'])
  assert.deepEqual(numberRanges([]), [])
  assert.equal(numbersText([1, 2, 4]), '1–2、4')
})

test('a number is left, out, on a void order, or needs a look', () => {
  const targets = rangeTargets('早鳥', TYPES)
  const record = (fields = {}) => ({ order: { school: '建國中學', ...fields.order }, stack: 'early', name: '早鳥票', ...fields })
  assert.equal(numberState([], targets).state, 'left')
  assert.equal(numberState([record()], targets).state, 'out')
  assert.equal(numberState([record({ order: { cancelled: true } })], targets).state, 'void')
  assert.equal(numberState([record({ order: { invalid: { via: 'scalper' } } })], targets).state, 'void')
  assert.deepEqual(numberState([record(), record()], targets), { state: 'check', reasons: ['記在 2 筆訂單'] })
  assert.deepEqual(numberState([record({ stack: 'first', name: '一售票' })], targets), {
    state: 'check',
    reasons: ['記在一售票的訂單']
  })
  const school = rangeTargets('北一', TYPES)
  assert.deepEqual(numberState([record({ order: { school: '中山女高' } })], school), {
    state: 'check',
    reasons: ['買家是中山女高']
  })
})

test('the stock: each range’s numbers, those still in the box, and those to check', () => {
  const { ranges } = parseSerialRanges(RANGES_TEXT)
  const orders = [
    order({ serials: ['0301'] }),
    order({ serials: ['302'] }),
    // 0303 on two orders
    order({ serials: ['0303'] }),
    order({ serials: ['303'] }),
    // an 一售 number recorded on an 早鳥 order
    order({ serials: ['606'] }),
    // collected without a number
    order({ delivered: true }),
    order({ type: 'first', name: '一售票', quantity: 2, serials: ['501', '502'] }),
    // two collected, one number recorded
    order({ type: 'first', name: '一售票', quantity: 2, serials: ['503'] }),
    // not collected yet, and an invalid one that never will be
    order({ type: 'first', name: '一售票', quantity: 3 }),
    order({ type: 'first', name: '一售票', quantity: 1, invalid: { via: 'mail' } }),
    // 北一's 二售票, one of them recorded on a 中山 buyer's order
    order({ type: 'friends', name: '本校暨友校二售票', stack: '二售票', school: '北一女中', quantity: 2, serials: ['1153', '1154'] }),
    order({ type: 'general', name: '一般二售票', stack: '二售票', school: '中山女高', serials: ['1155'] }),
    // a cancelled order whose ticket was handed out
    { ...order({ type: 'friends', name: '本校暨友校二售票', stack: '二售票', school: '北一女中', serials: ['1156'] }), cancelled: true },
    // outside every range, and one with letters
    order({ type: 'friends', name: '本校暨友校二售票', stack: '二售票', serials: ['1600'] }),
    order({ serials: ['A-0124'] })
  ]
  const stock = serialStock(ranges, orders, TYPES)
  const [early, first, , north] = stock.sections

  assert.equal(early.size, 200)
  assert.deepEqual(early.counts, { out: 2, void: 0, check: 1, left: 197 })
  assert.deepEqual(early.left.slice(0, 2), [304, 305])
  assert.deepEqual(early.states.slice(0, 4), ['out', 'out', 'check', 'left'])
  assert.deepEqual(early.checks.map(({ number, reasons }) => [number, reasons]), [[303, ['記在 2 筆訂單']]])
  // 早鳥: 7 sold (the order with letters too), 7 collected, 1 without a number
  const { missing: earlyMissing, ...earlySales } = early.sales
  assert.deepEqual(earlyMissing.map((entry) => entry.count), [1])
  assert.deepEqual(
    { ...earlySales, unrecorded: earlySales.unrecorded.map((entry) => [entry.count, entry.recorded]) },
    { sold: 7, delivered: 7, waiting: 0, blocked: 0, unrecordedTickets: 1, unrecorded: [[1, 0]] }
  )

  assert.deepEqual(first.checks.map(({ number, reasons }) => [number, reasons]), [[606, ['記在早鳥票的訂單']]])
  assert.deepEqual(first.counts, { out: 3, void: 0, check: 1, left: 596 })
  assert.equal(first.sales.sold, 8)
  assert.equal(first.sales.delivered, 4)
  assert.equal(first.sales.waiting, 3)
  assert.equal(first.sales.blocked, 1)
  assert.equal(first.sales.unrecordedTickets, 1)

  assert.deepEqual(north.counts, { out: 2, void: 1, check: 1, left: 100 })
  assert.deepEqual(north.checks.map(({ number, reasons }) => [number, reasons]), [[1155, ['買家是中山女高']]])
  // the cancelled order is not counted as sold
  assert.equal(north.sales.sold, 2)
  assert.deepEqual(north.voided, [1156])
  assert.deepEqual(early.voided, [])

  // why the numbers are still in the box. 早鳥: one collected without a
  // number, 193 not sold, and three handed out under other numbers (303
  // twice, 606, A-0124). 一售: 606 went out on an 早鳥 order
  const terms = (section) => leftBreakdown(section).map(({ key, count, sign }) => [key, sign * count])
  assert.deepEqual(terms(early), [['unrecorded', 1], ['unsold', 193], ['misplaced', 3]])
  assert.equal(first.foreign, 1)
  assert.deepEqual(terms(first), [['waiting', 3], ['blocked', 1], ['unrecorded', 1], ['unsold', 592], ['foreign', -1]])
  assert.equal(north.foreign, 1)

  assert.deepEqual(stock.outside.map((entry) => entry.number), [1600])
  assert.deepEqual(stock.lettered.map((record) => record.serial), ['A-0124'])
  assert.equal(stock.totals.size, 1226)
  // 早鳥's and 一售's one each
  assert.equal(stock.totals.unrecorded, 2)
  assert.equal(stock.totals.out + stock.totals.void + stock.totals.check + stock.totals.left, 1226)
  assert.equal(stock.records.get(303).length, 2)

  assert.equal(sectionOf(stock, 1153), north)
  assert.equal(sectionOf(stock, 9999), null)
})

test('tickets collected without a number count once over ranges that share orders', () => {
  // two 早鳥 stacks, and 北一 covering the same buyer's 早鳥 tickets
  const { ranges } = parseSerialRanges('301-400 早鳥\n401-500 早鳥\n北一 1153～1256')
  const orders = [
    // two 早鳥 collected, one number recorded
    order({ quantity: 2, school: '北一女中', serials: ['301'] }),
    // an 早鳥 and an 一售 collected, no number for either
    {
      ...order({ school: '北一女中' }),
      delivered: true,
      items: [
        { id: 'early', ticketTypeId: 'early', name: '早鳥票', quantity: 1 },
        { id: 'first', ticketTypeId: 'first', name: '一售票', quantity: 1 }
      ]
    }
  ]
  const stock = serialStock(ranges, orders, TYPES)
  assert.deepEqual(stock.sections.map((section) => section.sales.unrecordedTickets), [2, 2, 3])
  assert.equal(stock.totals.unrecorded, 3)
})

test('a range whose label names nothing has no sales to compare', () => {
  const { ranges } = parseSerialRanges('補印 1-10')
  const stock = serialStock(ranges, [order({ serials: ['3'] })], TYPES)
  assert.equal(stock.sections[0].sales, null)
  assert.equal(leftBreakdown(stock.sections[0]), null)
  assert.equal(stock.sections[0].counts.out, 1)
})

test('the numbers still in the box add up: uncollected, unrecorded, unsold, misplaced', () => {
  const { ranges } = parseSerialRanges('早鳥 301-310')
  const orders = [
    order({ serials: ['301'] }),
    order({ serials: ['302'] }),
    order({ serials: ['0302'] }), // 302 twice: one ticket recorded under the wrong number
    order({ delivered: true }), // collected, no number
    order(), // not collected
    order({ invalid: { via: 'mail' } }) // never will be
  ]
  const [section] = serialStock(ranges, orders, TYPES).sections
  assert.equal(section.left.length, 8)
  assert.deepEqual(leftBreakdown(section).map(({ key, count }) => [key, count]), [
    ['waiting', 1],
    ['blocked', 1],
    ['unrecorded', 1],
    ['unsold', 4],
    ['misplaced', 1]
  ])
  // more recorded than its orders hold: no breakdown
  const [crowded] = serialStock(ranges, [order({ type: 'first', name: '一售票', quantity: 10, serials: ['301'] })], TYPES).sections
  assert.equal(leftBreakdown({ ...crowded, sales: { ...crowded.sales, waiting: 50 } }), null)
})
