import { test } from 'node:test'
import assert from 'node:assert/strict'

import { STOREFRONT_LEAD_MS, isPublicType, sellerTicketOf, storefrontTypesOf } from '../../lib/storefront.js'

const OPEN = '2026-11-12T12:00:00+08:00'
const CLOSE = '2026-11-18T23:59:00+08:00'
const opensAt = new Date(OPEN)

const type = (fields) => ({
  id: 'general',
  name: '一般票',
  eligibleBuyerIdentity: 'all_users',
  price: 400,
  salesStartTime: OPEN,
  salesEndTime: CLOSE,
  hideUntilSale: true,
  totalTicketQuantity: 450,
  unlimitedStock: false,
  unlimited: false,
  purchaseLimitPerPerson: 2,
  studentOnlyUntil: null,
  friendSchoolsOnly: false,
  notice: '',
  requireIdCard: true,
  excludedTicketTypeIds: [],
  ...fields
})

test('a type hidden until its sale opens is public only from the lead time before it', () => {
  assert.equal(isPublicType(type(), new Date(opensAt.getTime() - STOREFRONT_LEAD_MS - 1)), false)
  assert.equal(isPublicType(type(), new Date(opensAt.getTime() - STOREFRONT_LEAD_MS)), true)
  assert.equal(isPublicType(type(), new Date('2026-12-01T00:00:00+08:00')), true)
  // a missing flag counts as hidden, as on the storefront
  assert.equal(isPublicType(type({ hideUntilSale: undefined }), new Date('2026-11-01T00:00:00+08:00')), false)
  // without both sale times the sale never opens
  assert.equal(isPublicType(type({ salesEndTime: '' }), new Date('2026-12-01T00:00:00+08:00')), false)
})

test('a type announced before its sale (hideUntilSale: false) is public at once; a 測試票 never', () => {
  const early = new Date('2026-10-01T00:00:00+08:00')
  assert.equal(isPublicType(type({ hideUntilSale: false }), early), true)
  assert.equal(isPublicType(type({ hideUntilSale: false, eligibleBuyerIdentity: 'admins_only' }), early), false)
  assert.equal(isPublicType(type({ eligibleBuyerIdentity: 'admins_only' }), new Date('2026-12-01T00:00:00+08:00')), false)
})

test('the storefront gets the fields it shows, never the stock', () => {
  const [entry] = storefrontTypesOf({ types: [type({ hideUntilSale: false })] }, {}, new Date('2026-11-01T00:00:00+08:00'))
  assert.deepEqual(entry, {
    id: 'general',
    name: '一般票',
    eligibleBuyerIdentity: 'all_users',
    price: 400,
    salesStartTime: OPEN,
    salesEndTime: CLOSE,
    hideUntilSale: false,
    unlimited: false,
    purchaseLimitPerPerson: 2,
    studentOnlyUntil: null,
    friendSchoolsOnly: false,
    notice: '',
    requireIdCard: true,
    excludedTicketTypeIds: [],
    soldOut: false
  })
  // fields an older type never had stay missing (the notice falls back to its default)
  const { notice: _notice, excludedTicketTypeIds: _excluded, ...legacy } = type({ hideUntilSale: false })
  const [legacyEntry] = storefrontTypesOf({ types: [legacy] }, {}, opensAt)
  assert.equal('notice' in legacyEntry, false)
  assert.equal('excludedTicketTypeIds' in legacyEntry, false)
})

test('sold out only when marked at the current stock', () => {
  const now = new Date('2026-12-01T00:00:00+08:00')
  const types = { types: [type(), type({ id: 'free', unlimitedStock: true, totalTicketQuantity: null })] }
  assert.deepEqual(storefrontTypesOf(types, { general: 450, free: 0 }, now).map((t) => t.soldOut), [true, false])
  // marked at an older stock: the stock was raised since
  assert.deepEqual(storefrontTypesOf(types, { general: 400 }, now).map((t) => t.soldOut), [false, false])
  assert.deepEqual(storefrontTypesOf(types, undefined, now).map((t) => t.soldOut), [false, false])
})

test('only public types are named among the excluded ones, and broken entries are left out', () => {
  const now = new Date('2026-11-01T00:00:00+08:00')
  const types = {
    types: [
      type({ id: 'a', hideUntilSale: false, excludedTicketTypeIds: ['b', 'secret', 'test'] }),
      type({ id: 'b', hideUntilSale: false }),
      type({ id: 'secret' }),
      type({ id: 'test', hideUntilSale: false, eligibleBuyerIdentity: 'admins_only' }),
      { id: 'nameless' },
      null
    ]
  }
  const result = storefrontTypesOf(types, {}, now)
  assert.deepEqual(result.map((t) => t.id), ['a', 'b'])
  assert.deepEqual(result[0].excludedTicketTypeIds, ['b'])
  assert.deepEqual(storefrontTypesOf(undefined, undefined, now), [])
})

test('sellers get the name and price of the type they take from', () => {
  const types = { types: [type({ id: 'seller', name: '一售票', price: 350 }), type({ id: 'test', eligibleBuyerIdentity: 'admins_only' })] }
  assert.deepEqual(sellerTicketOf(types, { ticketTypeId: 'seller' }), { id: 'seller', name: '一售票', price: 350 })
  assert.deepEqual(sellerTicketOf(types, { ticketTypeId: 'test' }), {})
  assert.deepEqual(sellerTicketOf(types, { ticketTypeId: 'gone' }), {})
  assert.deepEqual(sellerTicketOf(types, undefined), {})
})
