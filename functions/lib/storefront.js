import * as functions from 'firebase-functions/v1'
import { FieldValue } from 'firebase-admin/firestore'

import { db } from './common.js'
import { REGION } from './constants.js'
import { getStockLimit, isAdminOnlyType } from './orderValidation.js'
import { parseTaipeiDateTime } from './time.js'

// The ticket configuration (settings/ticketTypes) and the sold-out marks
// (settings/ticketSoldOut) are read by staff only (firestore.rules): they hold
// each type's stock, 測試票, and types hidden until their sale opens, with
// their price and opening time. The public storefront reads instead
//
//   settings/storefront     { types: [...], updatedAt }: the types the
//                           storefront may list, with only the fields it
//                           shows, and `soldOut` in place of the stock
//   sellerStats/ticketType  { id, name, price } of the type sellers take
//                           from (settings/sellerProgram), for the seller
//                           page; read by sellers and admins
//
// both written only here: whenever one of their sources is saved, and every
// minute, so a type hidden until its sale opens is added STOREFRONT_LEAD_MS
// before then, without anyone saving anything. The storefront still hides
// it until the moment its sale opens (src/services/ticketTypeService.js).

// How long before its sale opens a hidden type is published, so pages
// already open get it in time (they watch settings/storefront)
export const STOREFRONT_LEAD_MS = 10 * 60 * 1000

// What the storefront reads of a ticket type (src/pages/HomePage.vue,
// ProductPage.vue and src/data/ticketTypes.js). Never the stock.
const PUBLIC_FIELDS = [
  'id',
  'name',
  'price',
  'eligibleBuyerIdentity',
  'salesStartTime',
  'salesEndTime',
  'hideUntilSale',
  'unlimited',
  'purchaseLimitPerPerson',
  'studentOnlyUntil',
  'friendSchoolsOnly',
  'notice',
  'requireIdCard'
]

const SOURCE_SETTINGS = new Set(['ticketTypes', 'ticketSoldOut', 'sellerProgram'])

const ticketTypesRef = db.doc('settings/ticketTypes')
const soldOutRef = db.doc('settings/ticketSoldOut')
const sellerProgramRef = db.doc('settings/sellerProgram')
export const storefrontRef = db.doc('settings/storefront')
export const sellerTicketRef = db.doc('sellerStats/ticketType')

const typesOf = (data) => (Array.isArray(data?.types) ? data.types : []).filter((type) => type?.id && type?.name)

// Whether the public may know of the type at `now`: never a 測試票; one
// hidden until its sale opens (hideUntilSale, missing = hidden) only from
// STOREFRONT_LEAD_MS before then. One without both sale times never opens,
// so it stays hidden, as on the storefront.
export function isPublicType(ticketType, now = new Date()) {
  if (isAdminOnlyType(ticketType)) return false
  if (ticketType.hideUntilSale === false) return true

  const start = parseTaipeiDateTime(ticketType.salesStartTime)
  const end = parseTaipeiDateTime(ticketType.salesEndTime)
  return !!start && !!end && now.getTime() >= start.getTime() - STOREFRONT_LEAD_MS
}

// settings/storefront's types, from settings/ticketTypes' and
// settings/ticketSoldOut's data. A type is sold out when createOrder found
// it so at its current stock (an entry for another stock is out of date).
export function storefrontTypesOf(ticketTypesData, soldOutData, now = new Date()) {
  const types = typesOf(ticketTypesData).filter((type) => isPublicType(type, now))
  const ids = new Set(types.map((type) => String(type.id)))
  const soldOut = soldOutData || {}

  return types.map((type) => {
    const entry = {}
    PUBLIC_FIELDS.forEach((key) => {
      if (type[key] !== undefined) entry[key] = type[key]
    })
    entry.id = String(type.id)
    // only types the public may know of, which the product page names
    if (Array.isArray(type.excludedTicketTypeIds)) {
      entry.excludedTicketTypeIds = type.excludedTicketTypeIds.map(String).filter((id) => ids.has(id))
    }
    const stock = getStockLimit(type)
    entry.soldOut = stock !== null && soldOut[entry.id] === stock
    return entry
  })
}

// sellerStats/ticketType's data: the type sellers take from, or {} when none
export function sellerTicketOf(ticketTypesData, sellerProgramData) {
  const id = String(sellerProgramData?.ticketTypeId || '')
  const type = typesOf(ticketTypesData).find((item) => String(item.id) === id)
  if (!id || !type || isAdminOnlyType(type)) return {}
  return { id, name: String(type.name), price: Number(type.price) || 0 }
}

// JSON with sorted keys: Firestore may give a map's keys back in another order
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    if (typeof value.toMillis === 'function') return `t${value.toMillis()}`
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

// Rewrites both documents from their sources when they changed. In a
// transaction, so a slower run cannot put back what a newer one replaced.
export async function publishStorefront(now = () => new Date()) {
  return db.runTransaction(async (tx) => {
    const [typesSnap, soldOutSnap, programSnap, storefrontSnap, sellerSnap] = await tx.getAll(
      ticketTypesRef,
      soldOutRef,
      sellerProgramRef,
      storefrontRef,
      sellerTicketRef
    )
    const types = storefrontTypesOf(typesSnap.data(), soldOutSnap.data(), now())
    const sellerTicket = sellerTicketOf(typesSnap.data(), programSnap.data())

    const changed = { storefront: false, sellerTicket: false }
    if (!storefrontSnap.exists || stable(storefrontSnap.data().types) !== stable(types)) {
      tx.set(storefrontRef, { types, updatedAt: FieldValue.serverTimestamp() })
      changed.storefront = true
    }
    const { updatedAt: _sellerUpdatedAt, ...storedSeller } = sellerSnap.data() || {}
    if (!sellerSnap.exists || stable(storedSeller) !== stable(sellerTicket)) {
      tx.set(sellerTicketRef, { ...sellerTicket, updatedAt: FieldValue.serverTimestamp() })
      changed.sellerTicket = true
    }
    return changed
  })
}

// As soon as the ticket types, the sold-out marks or the seller program are
// saved. Retried on failure; every run gives the same result.
export const updateStorefront = functions
  .region(REGION)
  .runWith({ failurePolicy: true })
  .firestore.document('settings/{settingId}')
  .onWrite(async (_change, context) => {
    if (!SOURCE_SETTINGS.has(context.params.settingId)) return
    await publishStorefront()
  })

// Every minute: hidden types whose sale opens soon, and a missed trigger
export const refreshStorefront = functions
  .region(REGION)
  .runWith({ maxInstances: 1 })
  .pubsub.schedule('every 1 minutes')
  .timeZone('Asia/Taipei')
  .onRun(() => publishStorefront())
