// Runs publishStorefront / updateStorefront against the Firestore emulator:
// `yarn test:emulator` (needs Java).
import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { HOUR, PROJECT_ID, db, fft, functions, iso, isEmulator } from './setup.js'
import { STOREFRONT_LEAD_MS, publishStorefront } from '../../lib/storefront.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')

const MINUTE = 60 * 1000
const TICKET_TYPES = [
  { id: 'open', name: '一般票', price: 400, eligibleBuyerIdentity: 'all_users', salesStartTime: iso(-HOUR), salesEndTime: iso(HOUR), hideUntilSale: true, totalTicketQuantity: 450 },
  { id: 'announced', name: '二售票', price: 450, eligibleBuyerIdentity: 'all_users', salesStartTime: iso(HOUR), salesEndTime: iso(2 * HOUR), hideUntilSale: false, totalTicketQuantity: 100 },
  { id: 'secret', name: '晚鳥票', price: 500, eligibleBuyerIdentity: 'all_users', salesStartTime: iso(HOUR), salesEndTime: iso(2 * HOUR), hideUntilSale: true, totalTicketQuantity: 50 },
  { id: 'test', name: '測試票', price: 1, eligibleBuyerIdentity: 'admins_only', salesStartTime: iso(-HOUR), salesEndTime: iso(HOUR), unlimitedStock: true }
]

const storefront = async () => (await db.doc('settings/storefront').get()).data()
const ids = (data) => data.types.map((type) => type.id)

beforeEach(async () => {
  const response = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  assert.ok(response.ok)
  await db.doc('settings/ticketTypes').set({ types: TICKET_TYPES, updatedByUid: 'super-uid' })
})

after(() => fft.cleanup())

test('the storefront lists the public types without their stock, and only rewrites on a change', async () => {
  assert.deepEqual(await publishStorefront(), { storefront: true, sellerTicket: true })
  const first = await storefront()
  assert.deepEqual(ids(first), ['open', 'announced'])
  assert.equal(first.types.some((type) => 'totalTicketQuantity' in type || 'unlimitedStock' in type), false)
  assert.equal('updatedByUid' in first, false)
  assert.deepEqual(first.types.map((type) => type.soldOut), [false, false])

  // nothing changed: the document stays as it was
  assert.deepEqual(await publishStorefront(), { storefront: false, sellerTicket: false })
  assert.equal((await storefront()).updatedAt.toMillis(), first.updatedAt.toMillis())
})

test('a hidden type is published from the lead time before its sale opens', async () => {
  const opens = Date.now() + HOUR
  await publishStorefront(() => new Date(opens - STOREFRONT_LEAD_MS - MINUTE))
  assert.deepEqual(ids(await storefront()), ['open', 'announced'])
  await publishStorefront(() => new Date(opens - STOREFRONT_LEAD_MS + MINUTE))
  assert.deepEqual(ids(await storefront()), ['open', 'announced', 'secret'])
})

test('sold-out marks at the current stock, and the seller program, reach their documents through the trigger', async () => {
  const wrapped = fft.wrap(functions.updateStorefront)
  const trigger = async (settingId) => {
    const ref = db.doc(`settings/${settingId}`)
    const snap = await ref.get()
    await wrapped(fft.makeChange(snap, snap), { params: { settingId } })
  }

  await db.doc('settings/ticketSoldOut').set({ open: 450, announced: 99 })
  await db.doc('settings/sellerProgram').set({ enabled: true, ticketTypeId: 'announced', goal: 100 })
  await trigger('ticketSoldOut')
  assert.deepEqual((await storefront()).types.map((type) => type.soldOut), [true, false])
  const seller = (await db.doc('sellerStats/ticketType').get()).data()
  assert.deepEqual({ id: seller.id, name: seller.name, price: seller.price }, { id: 'announced', name: '二售票', price: 450 })

  // its own writes, and other settings, are left alone
  await db.doc('settings/storefront').set({ types: [] })
  await trigger('storefront')
  await trigger('shop')
  assert.deepEqual((await storefront()).types, [])
})
