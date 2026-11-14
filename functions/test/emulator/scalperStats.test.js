// Runs publishScalperStats / updateScalperStats against the Firestore
// emulator: `yarn test:emulator` (needs Java).
import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { PROJECT_ID, db, fft, functions, isEmulator } from './setup.js'
import { publishScalperStats } from '../../lib/scalperStats.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')

const stats = async () => (await db.doc('settings/scalperStats').get()).data()
const numbers = (data) => data && { tickets: data.tickets, confirmed: data.confirmed, invalid: data.invalid }
const record = (fields) => ({ orderId: '', serials: [], status: 'suspected', customerName: '', customerEmail: '', source: '', note: '', ...fields })
const items = (quantity) => [{ id: 't1', name: '一售票', price: 350, quantity }]

beforeEach(async () => {
  const response = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  assert.ok(response.ok)
})

after(() => fft.cleanup())

test('the count reads orders and cancelled ones, publishes only the numbers, and rewrites only on a change', async () => {
  await db.doc('orders/CKS20261112AAAAAA').set({ items: items(2), customerName: '王小明' })
  await db.doc('cancelledOrders/CKS20261104BBBBBB').set({ items: items(3), customerName: '李大華' })
  await db.doc('scalperReports/a').set(record({ orderId: 'cks20261112aaaaaa', status: 'confirmed' }))
  await db.doc('scalperReports/b').set(record({ orderId: 'CKS20261104BBBBBB' }))
  await db.doc('scalperReports/c').set(record({ serials: ['0901'] }))
  // 已排除, and an id no document can have
  await db.doc('scalperReports/d').set(record({ orderId: 'CKS20261112CCCCCC', status: 'cleared' }))
  await db.doc('scalperReports/e').set(record({ orderId: 'A/B', serials: ['0902'] }))

  assert.equal(await publishScalperStats(), true)
  const first = await stats()
  assert.deepEqual(Object.keys(first).sort(), ['confirmed', 'invalid', 'tickets', 'updatedAt'])
  assert.deepEqual(numbers(first), { tickets: 7, confirmed: 2, invalid: 3 })

  // nothing changed: the document stays as it was
  assert.equal(await publishScalperStats(), false)
  assert.equal((await stats()).updatedAt.toMillis(), first.updatedAt.toMillis())

  // the order made invalid is picked up on the next run
  await db.doc('orders/CKS20261112AAAAAA').update({ invalid: { via: 'admin' } })
  assert.equal(await publishScalperStats(), true)
  assert.deepEqual(numbers(await stats()), { tickets: 7, confirmed: 2, invalid: 5 })
})

test('no records: zero, published all the same', async () => {
  assert.equal(await publishScalperStats(), true)
  assert.deepEqual(numbers(await stats()), { tickets: 0, confirmed: 0, invalid: 0 })
})

test('the trigger counts again when a record changes where it counts, not for its note', async () => {
  const wrapped = fft.wrap(functions.updateScalperStats)
  const write = async (id, fields) => {
    const ref = db.doc(`scalperReports/${id}`)
    const before = await ref.get()
    await ref.set(fields)
    await wrapped(fft.makeChange(before, await ref.get()), { params: { reportId: id } })
  }

  await write('a', record({ serials: ['0901', '0902'] }))
  assert.deepEqual(numbers(await stats()), { tickets: 2, confirmed: 0, invalid: 0 })

  // a note alone: not counted again, so a number changed behind its back stays
  await db.doc('settings/scalperStats').update({ tickets: 99 })
  await write('a', record({ serials: ['0901', '0902'], note: '在 IG 看到' }))
  assert.equal((await stats()).tickets, 99)

  await write('a', record({ serials: ['0901', '0902'], note: '在 IG 看到', status: 'confirmed' }))
  assert.deepEqual(numbers(await stats()), { tickets: 2, confirmed: 2, invalid: 0 })

  await write('a', record({ serials: ['0901', '0902'], status: 'cleared' }))
  assert.deepEqual(numbers(await stats()), { tickets: 0, confirmed: 0, invalid: 0 })
})
