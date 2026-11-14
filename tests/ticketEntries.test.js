import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AGREE_MS,
  AGREE_WEIGHT,
  ENTRY_STATUS,
  NO_STACK,
  REPEAT_MS,
  UNKNOWN_WEIGHT,
  canEnter,
  createEntryIndex,
  createReadTracker,
  enteredText,
  entryTime,
  itemsText,
  lookupSerials,
  readWeight,
  resolveLookup,
  sameLookup,
  statusOf,
  ticketTitle
} from '../src/utils/ticketEntries.js'

const ticket = (status, fields = {}) => ({ id: `t1#620`, stack: 't1', name: '一售票', serial: '0620', status, scalper: null, entry: null, order: { id: 'A' }, ...fields })
const unregistered = (serial) => ({ serial, tickets: [ticket('unregistered', { stack: '_', name: '', serial, order: null })] })

test('the number shown: the one that is a ticket', () => {
  // the read is the ticket; its upside-down twin is on no order
  assert.deepEqual(resolveLookup([{ serial: '0620', tickets: [ticket('ok')] }, unregistered('0290')]), {
    kind: 'tickets', serial: '0620', tickets: [ticket('ok')], others: []
  })
  // read upside down: the twin is the ticket
  const shown = resolveLookup([unregistered('0290'), { serial: '0620', tickets: [ticket('entered')] }])
  assert.equal(shown.serial, '0620')
  // neither: the read, with what else it may be
  assert.deepEqual(resolveLookup([unregistered('0290'), unregistered('0620')]), {
    kind: 'tickets', serial: '0290', tickets: unregistered('0290').tickets, others: ['0620']
  })
  // both are tickets: staff look
  assert.deepEqual(resolveLookup([{ serial: '0620', tickets: [ticket('ok')] }, { serial: '0290', tickets: [ticket('ok')] }]), {
    kind: 'numbers', serials: ['0620', '0290']
  })
  // a number on no order that came in, or is on a 黃牛紀錄, is known too
  const loose = { serial: '0999', tickets: [ticket('scalper', { order: null, scalper: 'suspected' })] }
  assert.equal(resolveLookup([unregistered('0666'), loose]).serial, '0999')
  assert.equal(resolveLookup([]), null)
  assert.equal(resolveLookup(undefined), null)
})

test('who may come in, and what staff are told', () => {
  assert.equal(canEnter(ticket('ok')), true)
  assert.equal(canEnter(ticket('unregistered')), true)
  for (const status of ['entered', 'scalper', 'cancelled', 'invalid', 'unpaid']) {
    assert.equal(canEnter(ticket(status)), false, status)
    assert.equal(statusOf(ticket(status)).tone, 'stop', status)
  }
  assert.equal(statusOf(ticket('scalper')).label, '黃牛票，不得入場')
  assert.equal(statusOf(ticket('nonsense')), ENTRY_STATUS.unregistered)
  assert.equal(ticketTitle(ticket('ok')), '一售票 No. 0620')
  assert.equal(ticketTitle({ serial: '0999' }), '票種不明 No. 0999')
  assert.equal(itemsText({ items: [{ name: '一售票', quantity: 2 }, { name: '二售票', quantity: 0 }] }), '一售票 × 2')
})

test('entry times in Taiwan time', () => {
  const now = Date.parse('2026-11-21T13:00:00Z')
  assert.equal(entryTime('2026-11-21T12:13:00Z', now), '20:13')
  assert.equal(entryTime('2026-11-20T12:13:00Z', now), '11/20 20:13')
  assert.equal(entryTime('', now), '')
  assert.equal(entryTime(null, now), '')
  assert.equal(enteredText({ enteredAt: '2026-11-21T12:13:00Z', enteredByName: '王小明' }, now), '20:13 由 王小明 放行')
  assert.equal(enteredText(null, now), '')
})

test('a read is looked up once the frames agree on it, either way up', () => {
  const tracker = createReadTracker()
  const read = (serial, confidence, fields = {}) => ({ serial, confidence, alternatives: [], ...fields })
  assert.equal(readWeight(95), 1)
  assert.equal(readWeight(86), 0.3)
  assert.equal(readWeight(10), 0.15)
  // no frame is taken alone, however sure
  assert.equal(tracker.add(read('0700', 99), 0), null)
  assert.deepEqual(tracker.add(read('0700', 90), 100), read('0700', 99))
  // frames Tesseract is less sure of (a blurred 0369 reads 0300 at 86): many of them
  // never by themselves, only behind a frame it is sure of
  for (let frame = 0; frame < 20; frame++) assert.equal(tracker.add(read('0300', 86), 200 + frame * 30), null)
  tracker.reset()
  assert.equal(tracker.add(read('0369', 96), 800), null)
  for (let frame = 0; frame < 3; frame++) assert.equal(tracker.add(read('0369', 80), 810 + frame * 10), null)
  assert.deepEqual(tracker.add(read('0369', 80), 850), read('0369', 96))
  // the same ticket read upside down agrees; the frame that knows which way up is taken
  assert.equal(tracker.add(read('0620', 95), 1000), null)
  assert.equal(tracker.add(read('0290', 80), 1100), null)
  assert.deepEqual(tracker.add(read('0620', 91, { wayKnown: true }), 1200), read('0620', 91, { wayKnown: true }))
  assert.equal(tracker.add(read('0620', 90), 2000), null)
  assert.deepEqual(tracker.add(read('0290', 95), 2100), read('0290', 95))
  // frames too far apart do not add up
  assert.equal(tracker.add(read('0621', 90), 3000), null)
  assert.equal(tracker.add(read('0621', 90), 3000 + AGREE_MS + 1), null)
  tracker.reset()
  // frames that disagree: neither, until one is well ahead
  assert.equal(tracker.add(read('0369', 90), 5000), null)
  assert.equal(tracker.add(read('0360', 90), 5050), null)
  assert.equal(tracker.add(read('0369', 90), 5100), null)
  assert.equal(tracker.add(read('0369', 90), 5150).serial, '0369')

  // the ticket just dealt with is left alone a while, either way up
  tracker.skip('0620', 10000)
  assert.equal(tracker.skips(read('0620', 99), 10400), true)
  assert.equal(tracker.skips(read('0700', 99), 10400), false)
  assert.equal(tracker.add(read('0290', 99), 10500), null)
  assert.equal(tracker.add(read('0290', 99), 10600), null)
  assert.equal(tracker.add(read('0620', 99), 10000 + REPEAT_MS - 1), null)
  assert.equal(tracker.add(read('0620', 99), 10000 + REPEAT_MS + 1), null)
  assert.ok(tracker.add(read('0620', 99), 10000 + REPEAT_MS + 2))
  // 0290 read the right way up is another ticket
  tracker.skip('0620', 20000)
  assert.equal(tracker.skips(read('0290', 99, { wayKnown: true }), 20100), false)
  assert.equal(tracker.skips(read('0620', 99), 20000 + REPEAT_MS), false)
  assert.equal(tracker.add(read('0290', 99, { wayKnown: true }), 20100), null)
  assert.ok(tracker.add(read('0290', 99, { wayKnown: true }), 20200))
  assert.equal(tracker.add(null, 0), null)
})

test('a number that is no ticket takes a frame more', () => {
  const tracker = createReadTracker({ known: (serial) => (serial === '0620' ? 'ticket' : serial === '0700' ? 'printed' : '') })
  const read = (serial) => ({ serial, confidence: 95, alternatives: [], wayKnown: true })
  assert.equal(AGREE_WEIGHT, 2)
  assert.equal(UNKNOWN_WEIGHT, 3)
  assert.equal(tracker.add(read('0620'), 0), null)
  assert.ok(tracker.add(read('0620'), 50))
  assert.equal(tracker.add(read('0700'), 1000), null)
  assert.ok(tracker.add(read('0700'), 1050))
  // 9372 was never printed: likely 0372 misread
  assert.equal(tracker.add(read('9372'), 2000), null)
  assert.equal(tracker.add(read('9372'), 2050), null)
  assert.ok(tracker.add(read('9372'), 2100))
})

test('a read is looked up with the numbers it may also be', () => {
  assert.deepEqual(lookupSerials({ serial: '0620', alternatives: ['0290'] }), ['0620', '0290'])
  assert.deepEqual(lookupSerials({ serial: '0620', alternatives: ['0690', '0290', '0999'] }), ['0620', '0690', '0290'])
  assert.deepEqual(lookupSerials({ serial: '0734' }), ['0734'])
})

// ticketEntryIndex's answer: two orders, one cancelled, and two 黃牛紀錄
const summary = (id, fields = {}) => ({ id, customerName: '王小明', school: '建國中學', items: [{ name: '一售票', quantity: 2 }], paid: true, delivered: true, complimentary: false, streetSale: false, ...fields })
const indexData = () => ({
  at: '2026-11-21T12:13:00.000Z',
  orders: [
    { id: 'A', cancelled: false, invalid: false, order: summary('A'), tickets: [{ stack: 't1', name: '一售票', serials: ['0620', '621'] }] },
    { id: 'B', cancelled: false, invalid: false, order: summary('B', { paid: false }), tickets: [{ stack: '二售票', name: '二售票', serials: ['620'] }] },
    // cancelled, its 0621 handed out again on A; its 0700 was not
    { id: 'C', cancelled: true, invalid: false, order: summary('C'), tickets: [{ stack: 't1', name: '一售票', serials: ['0621', '0700'] }] },
    { id: 'D', cancelled: false, invalid: true, order: summary('D'), tickets: [{ stack: 't1', name: '一售票', serials: ['0800'] }] },
    { id: 'E', cancelled: false, invalid: false, order: summary('E'), tickets: [{ stack: 't1', name: '一售票', serials: ['0900'] }] }
  ],
  reports: [
    { orderId: 'E', serials: [], status: 'confirmed' },
    // names an order that is gone: its numbers count on any order
    { orderId: 'GONE', serials: ['0621', '1000'], status: 'suspected' }
  ],
  missing: ['GONE'],
  rangesText: ''
})

test('the page\'s own copy says where a ticket stands, as the lookup does', () => {
  const index = createEntryIndex(indexData(), { defaultRanges: '301-1526' })
  assert.equal(index.at, '2026-11-21T12:13:00.000Z')
  assert.equal(index.orders, 5)
  const statuses = (serial, entries) => index.lookup([serial], entries)[0].tickets.map((ticket) => [ticket.id, ticket.status, ticket.order?.id || null])
  // one number in two stacks, however typed
  assert.deepEqual(statuses('0620'), [['t1#620', 'ok', 'A'], ['二售票#620', 'unpaid', 'B']])
  assert.deepEqual(statuses('620'), statuses('0620'))
  assert.equal(index.lookup(['620'])[0].tickets[0].serial, '0620')
  // handed out again: the live order's; the record of the gone order covers it
  assert.deepEqual(statuses('0621'), [['t1#621', 'scalper', 'A']])
  assert.deepEqual(statuses('0700'), [['t1#700', 'cancelled', 'C']])
  assert.deepEqual(statuses('0800'), [['t1#800', 'invalid', 'D']])
  assert.deepEqual(statuses('0900'), [['t1#900', 'scalper', 'E']])
  assert.equal(index.lookup(['0900'])[0].tickets[0].scalper, 'confirmed')
  // on no order
  assert.deepEqual(statuses('0999'), [[`${NO_STACK}#999`, 'unregistered', null]])
  assert.deepEqual(statuses('1000'), [[`${NO_STACK}#1000`, 'scalper', null]])

  // who is in: the ticket's own entry, or one made while its number was on no order
  const entry = (id) => ({ id, active: true, enteredAt: '2026-11-21T12:00:00.000Z', enteredByName: '門口', enteredByUid: 'u1' })
  assert.deepEqual(statuses('0620', new Map([['t1#620', entry('t1#620')]])), [['t1#620', 'entered', 'A'], ['二售票#620', 'unpaid', 'B']])
  const loose = index.lookup(['0620'], new Map([[`${NO_STACK}#620`, entry(`${NO_STACK}#620`)]]))[0].tickets[0]
  assert.deepEqual([loose.status, loose.entry.id], ['entered', `${NO_STACK}#620`])
  assert.equal(index.lookup(['0620'], new Map([['t1#620', { ...entry('t1#620'), active: false }]]))[0].tickets[0].status, 'ok')

  // several numbers, each once, as asked; what is no number is left out
  assert.deepEqual(index.lookup(['0620', '0290', '0620', '票']).map((result) => result.serial), ['0620', '0290'])
  assert.deepEqual(resolveLookup(index.lookup(['0290', '0620'])).serial, '0620')
})

test('what the copy knows of a number, for the camera', () => {
  const index = createEntryIndex(indexData(), { defaultRanges: '301-1526' })
  assert.equal(index.known('0620'), 'ticket')
  assert.equal(index.known('620'), 'ticket')
  assert.equal(index.known('0999'), 'printed')
  assert.equal(index.known('1526'), 'printed')
  assert.equal(index.known('1527'), '')
  assert.equal(index.known('9372'), '')
  assert.equal(index.known('0300'), '')
  assert.equal(index.known(''), '')
  // the print run as saved for 票號清點 takes the default's place
  const saved = createEntryIndex({ ...indexData(), rangesText: '2000-2100 補印' }, { defaultRanges: '301-1526' })
  assert.equal(saved.known('2050'), 'printed')
  assert.equal(saved.known('0999'), '')
  assert.equal(saved.known('0620'), 'ticket')
  // nothing to go by
  const empty = createEntryIndex(null)
  assert.equal(empty.orders, 0)
  assert.equal(empty.known('0620'), '')
  assert.deepEqual(empty.lookup(['0620'])[0].tickets.map((ticket) => ticket.status), ['unregistered'])
})

test('the functions\' answer takes the copy\'s place only where it differs', () => {
  const index = createEntryIndex(indexData())
  const local = index.lookup(['0620'])
  const same = JSON.parse(JSON.stringify(local))
  // the functions also tell of an entry undone; nothing staff act on
  same[0].tickets[0].entry = { id: 't1#620', active: false, undoneByName: '門口' }
  same[0].tickets[0].order.customerName = '王大明'
  assert.equal(sameLookup(local, same), true)
  const paid = JSON.parse(JSON.stringify(local))
  paid[0].tickets[1].status = 'ok'
  assert.equal(sameLookup(local, paid), false)
  const entered = JSON.parse(JSON.stringify(local))
  entered[0].tickets[0].entry = { id: 't1#620', active: true }
  assert.equal(sameLookup(local, entered), false)
  assert.equal(sameLookup(local, [...local, ...index.lookup(['0290'])]), false)
  assert.equal(sameLookup(null, []), true)
})
