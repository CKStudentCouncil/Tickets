// 入場驗票 against the Firestore emulator: `yarn test:emulator` (needs Java).
import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { PROJECT_ID, db, fft, isEmulator } from './setup.js'
import { lookupTicketEntry, markTicketEntry, ticketEntryIndex, undoTicketEntry } from '../../lib/ticketEntries.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')

const lookup = fft.wrap(lookupTicketEntry)
const mark = fft.wrap(markTicketEntry)
const undo = fft.wrap(undoTicketEntry)
const fetchIndex = fft.wrap(ticketEntryIndex)

const FIRST = 'type-first'
const SECOND = 'type-second'
const as = (uid) => ({ auth: { uid, token: { name: 'Token Name', email: `${uid}@example.com`, email_verified: true } } })
const door = as('manager1')

// an order with paper tickets recorded on it, as the desk keeps them
const order = (serials, fields = {}) => ({
  userId: 'buyer', customerName: '王小明', school: '建國中學', paid: true, delivered: true,
  items: [{ id: FIRST, ticketTypeId: FIRST, name: '一售票', price: 350, quantity: serials.length }],
  ticketSerials: [{ stack: FIRST, name: '一售票', serials }],
  serialKeys: serials.map((serial) => `${FIRST}#${serial}`),
  ...fields
})
const record = (fields) => ({ orderId: '', serials: [], status: 'suspected', customerName: '', customerEmail: '', source: '', note: '', ...fields })

async function rejects(promise, code) {
  const error = await promise.then(() => null, (caught) => caught)
  assert.ok(error, `expected ${code}`)
  assert.equal(error.code, code, error.message)
  return error
}

const ticketOf = async (serial, context = door) => {
  const { results } = await lookup({ serials: [serial] }, context)
  return results[0].tickets
}

after(() => fft.cleanup())
beforeEach(async () => {
  const response = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  assert.ok(response.ok)
  const batch = db.batch()
  batch.set(db.doc('users/manager1'), { role: 'manager', name: 'Door One' })
  batch.set(db.doc('users/manager2'), { role: 'manager', name: 'Door Two' })
  batch.set(db.doc('users/admin'), { role: 'admin', name: 'Administrator' })
  batch.set(db.doc('settings/ticketTypes'), { types: [{ id: FIRST, name: '一售票' }, { id: SECOND, name: '本校暨友校二售票' }] })
  batch.set(db.doc('orders/CKS20261104AAAAAA'), order(['0620', '0621']))
  await batch.commit()
})

describe('looking a ticket up', () => {
  test('a number however typed finds its order; another number is on none', async () => {
    const { results } = await lookup({ serials: ['620', '0290'] }, door)
    assert.deepEqual(results.map((result) => result.serial), ['620', '0290'])
    const [ticket] = results[0].tickets
    assert.equal(ticket.status, 'ok')
    assert.equal(ticket.id, `${FIRST}#620`)
    assert.equal(ticket.serial, '0620')
    assert.equal(ticket.name, '一售票')
    assert.equal(ticket.order.id, 'CKS20261104AAAAAA')
    assert.equal(ticket.order.customerName, '王小明')
    assert.equal(ticket.order.customerPhone, undefined)
    assert.deepEqual(results[1].tickets.map((found) => [found.status, found.stack]), [['unregistered', '_']])
  })

  test('only staff look tickets up, a few numbers at a time', async () => {
    await rejects(lookup({ serials: ['0620'] }, as('buyer')), 'permission-denied')
    await rejects(lookup({ serials: ['0620'] }, {}), 'unauthenticated')
    await rejects(lookup({ serials: [] }, door), 'invalid-argument')
    await rejects(lookup({ serials: ['票號'] }, door), 'invalid-argument')
    await rejects(lookup({ serials: ['1', '2', '3', '4'] }, door), 'invalid-argument')
  })

  test('the same number in two stacks is two tickets', async () => {
    await db.doc('orders/CKS20261112BBBBBB').set({
      ...order([]),
      customerName: '李大華',
      items: [{ id: SECOND, ticketTypeId: SECOND, name: '本校暨友校二售票', quantity: 1 }],
      ticketSerials: [{ stack: '二售票', name: '二售票', serials: ['0620'] }],
      serialKeys: ['二售票#0620']
    })
    const tickets = await ticketOf('0620')
    assert.deepEqual(tickets.map((ticket) => [ticket.name, ticket.order.customerName]).sort(), [['一售票', '王小明'], ['二售票', '李大華']])
  })
})

describe('entering', () => {
  test('a ticket comes in once; the second time says who let it in and when', async () => {
    const { entry } = await mark({ serial: '0620', stack: FIRST, orderId: 'CKS20261104AAAAAA' }, door)
    assert.equal(entry.active, true)
    assert.equal(entry.enteredByName, 'Door One')
    assert.ok(entry.enteredAt)

    const again = await rejects(mark({ serial: '620', stack: FIRST, orderId: 'CKS20261104AAAAAA' }, as('manager2')), 'already-exists')
    assert.equal(again.details.entry.enteredByName, 'Door One')
    const [ticket] = await ticketOf('0620')
    assert.equal(ticket.status, 'entered')
    assert.equal(ticket.entry.enteredByName, 'Door One')
    // its order's other ticket is still to come
    assert.equal((await ticketOf('0621'))[0].status, 'ok')

    const saved = (await db.doc(`ticketEntries/${FIRST}#620`).get()).data()
    assert.equal(saved.orderId, 'CKS20261104AAAAAA')
    assert.equal(saved.customerName, '王小明')
    assert.equal(saved.unregistered, false)
    const history = await db.collection('orders/CKS20261104AAAAAA/history').get()
    assert.deepEqual(history.docs.map((doc) => [doc.data().action, doc.data().value, doc.data().ticketSerial]), [['entry', true, '0620']])
  })

  test('two doors with the same ticket at once: one lets it in', async () => {
    const results = await Promise.allSettled([
      mark({ serial: '0620', stack: FIRST, orderId: 'CKS20261104AAAAAA' }, door),
      mark({ serial: '0620', stack: FIRST, orderId: 'CKS20261104AAAAAA' }, as('manager2'))
    ])
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
    assert.equal(results.find((result) => result.status === 'rejected').reason.code, 'already-exists')
    assert.equal((await db.collection(`ticketEntries/${FIRST}#620/events`).get()).size, 1)
  })

  test('a ticket not on the order named, or a stack it is not in, is refused', async () => {
    await rejects(mark({ serial: '0622', stack: FIRST, orderId: 'CKS20261104AAAAAA' }, door), 'failed-precondition')
    await rejects(mark({ serial: '0620', stack: SECOND, orderId: 'CKS20261104AAAAAA' }, door), 'failed-precondition')
    await rejects(mark({ serial: '0620', stack: FIRST, orderId: 'CKS20261104ZZZZZZ' }, door), 'failed-precondition')
    await rejects(mark({ serial: '0620', stack: FIRST, orderId: 'CKS20261104AAAAAA' }, as('buyer')), 'permission-denied')
  })
})

describe('tickets that may not come in', () => {
  test('a 黃牛紀錄 on the order: every ticket of it', async () => {
    await db.doc('scalperReports/a').set(record({ orderId: 'cks20261104aaaaaa ', status: 'confirmed' }))
    for (const serial of ['0620', '0621']) {
      const [ticket] = await ticketOf(serial)
      assert.equal(ticket.status, 'scalper')
      assert.equal(ticket.scalper, 'confirmed')
    }
    const refused = await rejects(mark({ serial: '0620', stack: FIRST, orderId: 'CKS20261104AAAAAA' }, door), 'failed-precondition')
    assert.equal(refused.message, '黃牛票，不得入場')
    assert.equal(refused.details.scalper, 'confirmed')
    assert.equal((await db.doc(`ticketEntries/${FIRST}#620`).get()).exists, false)
  })

  test('疑似黃牛 too; 已排除 does not count', async () => {
    await db.doc('scalperReports/a').set(record({ orderId: 'CKS20261104AAAAAA', status: 'cleared' }))
    assert.equal((await ticketOf('0620'))[0].status, 'ok')
    await db.doc('scalperReports/a').update({ status: 'suspected' })
    const [ticket] = await ticketOf('0620')
    assert.deepEqual([ticket.status, ticket.scalper], ['scalper', 'suspected'])
  })

  test('a 黃牛紀錄 by paper ticket number', async () => {
    // no order named: the number, on any order
    await db.doc('scalperReports/a').set(record({ serials: ['620'] }))
    assert.equal((await ticketOf('0620'))[0].status, 'scalper')
    assert.equal((await ticketOf('0621'))[0].status, 'ok')
    // a number on no order is caught as well
    await db.doc('scalperReports/b').set(record({ serials: ['0999'], status: 'confirmed' }))
    const [loose] = await ticketOf('0999')
    assert.deepEqual([loose.status, loose.scalper], ['scalper', 'confirmed'])
    await rejects(mark({ serial: '0999', unregistered: true }, door), 'failed-precondition')
  })

  test('a record of another order with the same number in another stack does not cover this one; one whose order is gone does', async () => {
    await db.doc('orders/CKS20261112BBBBBB').set({
      ...order([]),
      ticketSerials: [{ stack: '二售票', name: '二售票', serials: ['0620'] }],
      serialKeys: ['二售票#0620']
    })
    await db.doc('scalperReports/a').set(record({ orderId: 'CKS20261112BBBBBB', serials: ['0620'], status: 'confirmed' }))
    const statuses = async () => Object.fromEntries((await ticketOf('0620')).map((ticket) => [ticket.stack, ticket.status]))
    assert.deepEqual(await statuses(), { [FIRST]: 'ok', 二售票: 'scalper' })

    await db.doc('scalperReports/a').update({ orderId: 'CKS20261101GONE00' })
    assert.deepEqual(await statuses(), { [FIRST]: 'scalper', 二售票: 'scalper' })
  })

  test('cancelled, invalid and unpaid orders', async () => {
    await db.doc('cancelledOrders/CKS20261104CCCCCC').set({ ...order(['0700']), cancelReason: 'refund' })
    const [cancelled] = await ticketOf('0700')
    assert.deepEqual([cancelled.status, cancelled.cancelled], ['cancelled', true])
    assert.equal((await rejects(mark({ serial: '0700', stack: FIRST, orderId: 'CKS20261104CCCCCC' }, door), 'failed-precondition')).details.status, 'cancelled')

    // handed out again on a live order: only that one
    await db.doc('orders/CKS20261104DDDDDD').set(order(['0700'], { customerName: '陳小華' }))
    const tickets = await ticketOf('0700')
    assert.deepEqual(tickets.map((ticket) => [ticket.status, ticket.order.customerName]), [['ok', '陳小華']])

    await db.doc('orders/CKS20261104AAAAAA').update({ invalid: { via: 'scalper', at: '2026-11-13T00:00:00.000Z' } })
    assert.equal((await ticketOf('0620'))[0].status, 'invalid')
    await rejects(mark({ serial: '0620', stack: FIRST, orderId: 'CKS20261104AAAAAA' }, door), 'failed-precondition')

    await db.doc('orders/CKS20261104EEEEEE').set(order(['0800'], { paid: false }))
    assert.equal((await ticketOf('0800'))[0].status, 'unpaid')
    await rejects(mark({ serial: '0800', stack: FIRST, orderId: 'CKS20261104EEEEEE' }, door), 'failed-precondition')
  })
})

describe('numbers on no order', () => {
  test('come in once staff confirm them, and count for the number once recorded', async () => {
    await rejects(mark({ serial: '0900' }, door), 'invalid-argument')
    const { entry } = await mark({ serial: '0900', unregistered: true }, door)
    assert.equal(entry.id, '_#900')
    const saved = (await db.doc('ticketEntries/_#900').get()).data()
    assert.deepEqual([saved.unregistered, saved.orderId, saved.stack], [true, null, '_'])
    assert.equal((await ticketOf('900'))[0].status, 'entered')
    await rejects(mark({ serial: '900', unregistered: true }, as('manager2')), 'already-exists')

    // recorded on an order afterwards: still entered
    await db.doc('orders/CKS20261104FFFFFF').set(order(['0900']))
    const [ticket] = await ticketOf('0900')
    assert.deepEqual([ticket.status, ticket.order.id, ticket.entry.id], ['entered', 'CKS20261104FFFFFF', '_#900'])
    await rejects(mark({ serial: '0900', stack: FIRST, orderId: 'CKS20261104FFFFFF' }, door), 'already-exists')
  })

  test('a number that is on an order cannot be let in as one on none', async () => {
    await rejects(mark({ serial: '620', unregistered: true }, door), 'failed-precondition')
  })
})

describe('undoing an entry', () => {
  test('by whoever let it in, or an admin; then the ticket may come in again', async () => {
    const ticket = { serial: '0620', stack: FIRST, orderId: 'CKS20261104AAAAAA' }
    const { entry } = await mark(ticket, door)
    await rejects(undo({ id: entry.id }, as('manager2')), 'permission-denied')
    await rejects(undo({ id: 'nothing#1' }, door), 'not-found')
    await rejects(undo({ id: 'a/b' }, door), 'invalid-argument')

    const undone = await undo({ id: entry.id, reason: '掃錯票' }, door)
    assert.equal(undone.entry.active, false)
    assert.equal(undone.entry.undoneByName, 'Door One')
    await rejects(undo({ id: entry.id }, door), 'failed-precondition')
    assert.equal((await ticketOf('0620'))[0].status, 'ok')

    // in again, by another door; an admin undoes that one
    const second = await mark(ticket, as('manager2'))
    assert.equal(second.entry.enteredByName, 'Door Two')
    const saved = (await db.doc(`ticketEntries/${entry.id}`).get()).data()
    assert.deepEqual([saved.active, saved.undoneAt, saved.undoneByName], [true, undefined, undefined])
    await undo({ id: entry.id }, as('admin'))

    const events = await db.collection(`ticketEntries/${entry.id}/events`).orderBy('at').get()
    assert.deepEqual(events.docs.map((doc) => [doc.data().action, doc.data().byName, doc.data().reason]), [
      ['enter', 'Door One', undefined], ['undo', 'Door One', '掃錯票'], ['enter', 'Door Two', undefined], ['undo', 'Administrator', undefined]
    ])
    const history = await db.collection('orders/CKS20261104AAAAAA/history').orderBy('occurredAt').get()
    assert.deepEqual(history.docs.map((doc) => doc.data().value), [true, false, true, false])
  })
})

describe("the door's own copy", () => {
  test('has every ticket recorded on an order, for staff; looked up in, it says what the lookup says', async () => {
    const batch = db.batch()
    batch.set(db.doc('users/buyer'), { name: 'Buyer' })
    // no paper tickets recorded: not in the copy
    batch.set(db.doc('orders/CKS20261104NNNNNN'), { userId: 'buyer', customerName: '林小美', paid: true, items: [{ id: FIRST, name: '一售票', quantity: 1 }] })
    batch.set(db.doc('cancelledOrders/CKS20261104CCCCCC'), { ...order(['0621', '0700']), cancelReason: 'refund' })
    batch.set(db.doc('orders/CKS20261104DDDDDD'), order(['0800'], { invalid: { via: 'scalper', at: '2026-11-13T00:00:00.000Z' }, customerEmail: 'secret@example.com' }))
    batch.set(db.doc('orders/CKS20261104EEEEEE'), order(['0900'], { paid: false }))
    batch.set(db.doc('orders/CKS20261104FFFFFF'), {
      ...order(['620']),
      items: [{ id: SECOND, ticketTypeId: SECOND, name: '本校暨友校二售票', price: 400, quantity: 1 }],
      ticketSerials: [{ stack: '二售票', name: '二售票', serials: ['620'] }],
      serialKeys: ['二售票#620']
    })
    batch.set(db.doc('scalperReports/r1'), record({ orderId: 'cks20261104eeeeee', status: 'confirmed' }))
    batch.set(db.doc('scalperReports/r2'), record({ orderId: 'CKS20261199GONE00', serials: ['0621', '1000'] }))
    batch.set(db.doc('scalperReports/r3'), record({ orderId: 'CKS20261104AAAAAA', status: 'cleared' }))
    batch.set(db.doc('settings/serialRanges'), { text: '301-1526 全部' })
    await batch.commit()
    await mark({ serial: '0620', stack: FIRST, orderId: 'CKS20261104AAAAAA' }, door)
    await mark({ serial: '1200', unregistered: true }, door)

    await rejects(fetchIndex({}, {}), 'unauthenticated')
    await rejects(fetchIndex({}, as('buyer')), 'permission-denied')
    const data = await fetchIndex({}, door)
    assert.ok(Date.parse(data.at) > 0)
    assert.deepEqual(data.orders.map((entry) => [entry.id, entry.cancelled, entry.invalid]).sort(), [
      ['CKS20261104AAAAAA', false, false],
      ['CKS20261104CCCCCC', true, false],
      ['CKS20261104DDDDDD', false, true],
      ['CKS20261104EEEEEE', false, false],
      ['CKS20261104FFFFFF', false, false]
    ])
    const first = data.orders.find((entry) => entry.id === 'CKS20261104AAAAAA')
    assert.deepEqual(first.tickets, [{ stack: FIRST, name: '一售票', serials: ['0620', '0621'] }])
    // what the page shows of an order, and no more
    assert.deepEqual(Object.keys(first.order).sort(), ['complimentary', 'customerName', 'delivered', 'id', 'items', 'paid', 'school', 'streetSale'])
    assert.ok(!JSON.stringify(data).includes('secret@example.com'))
    assert.deepEqual(data.reports.map((report) => [report.orderId, report.status]).sort(), [['CKS20261104EEEEEE', 'confirmed'], ['CKS20261199GONE00', 'suspected']])
    assert.deepEqual(data.missing, ['CKS20261199GONE00'])
    assert.equal(data.rangesText, '301-1526 全部')

    // the page's copy against the lookup, number by number
    const page = await import(new URL('../../../src/utils/ticketEntries.js', import.meta.url))
    const index = page.createEntryIndex(data)
    const active = await db.collection('ticketEntries').where('active', '==', true).get()
    const entries = new Map(active.docs.map((doc) => [doc.id, { id: doc.id, active: true }]))
    for (const serial of ['0620', '620', '0621', '0700', '0800', '0900', '1000', '1200', '1300']) {
      const { results } = await lookup({ serials: [serial] }, door)
      assert.equal(page.sameLookup(index.lookup([serial], entries), results), true, `${serial}: ${JSON.stringify(index.lookup([serial], entries))} / ${JSON.stringify(results)}`)
    }
    assert.equal(index.known('0621'), 'ticket')
    assert.equal(index.known('1300'), 'printed')
    assert.equal(index.known('9372'), '')
  })
})
