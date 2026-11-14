import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AGREE_MS,
  ENTRY_STATUS,
  REPEAT_MS,
  canEnter,
  createReadTracker,
  enteredText,
  entryTime,
  itemsText,
  lookupSerials,
  resolveLookup,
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

test('a read is looked up when sure, or when a second frame agrees either way up', () => {
  const tracker = createReadTracker()
  const read = (serial, confidence, alternatives = []) => ({ serial, confidence, alternatives })
  assert.equal(tracker.add(read('0620', 70), 0), null)
  // the same ticket upside down agrees; the surer read is the one taken
  assert.deepEqual(tracker.add(read('0290', 60), 1000), read('0620', 70))
  // another number does not agree; nor one that came too late
  assert.equal(tracker.add(read('0620', 70), 2000), null)
  assert.equal(tracker.add(read('0621', 70), 2500), null)
  assert.equal(tracker.add(read('0621', 70), 2500 + AGREE_MS + 1), null)
  // a sure read at once
  assert.deepEqual(tracker.add(read('0700', 95), 9000), read('0700', 95))

  // the ticket just dealt with is left alone a while, either way up
  tracker.skip('0620', 10000)
  assert.equal(tracker.add(read('0290', 99), 10500), null)
  assert.equal(tracker.add(read('0620', 99), 10000 + REPEAT_MS - 1), null)
  assert.ok(tracker.add(read('0620', 99), 10000 + REPEAT_MS + 1))
  assert.equal(tracker.add(null, 0), null)
})

test('a read is looked up with the numbers it may also be', () => {
  assert.deepEqual(lookupSerials({ serial: '0620', alternatives: ['0290'] }), ['0620', '0290'])
  assert.deepEqual(lookupSerials({ serial: '0620', alternatives: ['0690', '0290', '0999'] }), ['0620', '0690', '0290'])
  assert.deepEqual(lookupSerials({ serial: '0734' }), ['0734'])
})
