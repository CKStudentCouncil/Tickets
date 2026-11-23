import { doc, getDoc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore'
import { db } from 'src/boot/firebase'
import { parseDate } from 'src/utils/datetime'
import { serverNow } from 'src/utils/serverClock'

// Single source of ticket configuration; also read by functions/lib/orders.js.
// Staff only (firestore.rules): it holds each type's stock, 測試票 and the
// types hidden until their sale opens. Everyone else reads settings/storefront
// (watchStorefront), which functions/lib/storefront.js makes from it.
const ticketTypesRef = () => doc(db, 'settings', 'ticketTypes')
const storefrontRef = () => doc(db, 'settings', 'storefront')

import { isAdminOnlyType } from 'src/data/ticketTypes'

export { ELIGIBLE_IDENTITIES, isAdminOnlyType, isFriendSchoolsOnlyType } from 'src/data/ticketTypes'

const typesOf = (snapshot) => {
  const types = snapshot.exists() ? snapshot.data().types : null
  return Array.isArray(types) ? types.filter((type) => type?.id && type?.name) : []
}

// Staff only (友校幹部 and above)
export async function fetchTicketTypes() {
  return typesOf(await getDoc(ticketTypesRef()))
}

// Only the editor's uid is stored, never a name or email (PARTY-26: the
// document used to be public). setDoc replaces the old `updatedBy` field.
export function saveTicketTypes(types, updatedByUid) {
  return setDoc(ticketTypesRef(), { types, updatedAt: serverTimestamp(), updatedByUid })
}

// { [ticketTypeId]: stock } of the types createOrder found sold out at that
// stock (functions/lib/orders.js); an entry for another stock is out of date.
// Staff only, like the ticket configuration.
export async function fetchSoldOut() {
  const snapshot = await getDoc(doc(db, 'settings', 'ticketSoldOut'))
  return snapshot.data() || {}
}

// The public storefront: settings/storefront's types, which are the ones the
// storefront may list (a type hidden until its sale opens arrives shortly
// before it does), with `soldOut` in place of the stock. One listener is
// shared by the router's prefetch (src/router/index.js), which starts it
// while the sign-in state loads, and the pages watching it; it stops
// LINGER_MS after the last of them leaves, or when nobody comes.
const LINGER_MS = 30000
let shared = null // { unsubscribe, listeners: Set, types, timer }

function stopShared() {
  if (!shared) return
  clearTimeout(shared.timer)
  shared.unsubscribe()
  shared = null
}

function startShared() {
  if (shared) return shared
  const current = { listeners: new Set(), types: undefined, timer: null }
  shared = current
  current.unsubscribe = onSnapshot(
    storefrontRef(),
    (snapshot) => {
      current.types = typesOf(snapshot)
      current.listeners.forEach(({ onChange }) => onChange(current.types))
    },
    (error) => {
      // the listener has ended; the next watcher starts a new one
      if (shared === current) shared = null
      current.listeners.forEach(({ onError }) => onError?.(error))
    }
  )
  return current
}

function lingerShared() {
  if (!shared || shared.listeners.size > 0) return
  clearTimeout(shared.timer)
  shared.timer = setTimeout(stopShared, LINGER_MS)
}

export function prefetchStorefront() {
  startShared()
  lingerShared()
}

// Calls onChange(types) now if they are loaded and on every change; returns
// the function that stops watching
export function watchStorefront(onChange, onError) {
  const current = startShared()
  clearTimeout(current.timer)
  const listener = { onChange, onError }
  current.listeners.add(listener)
  if (current.types !== undefined) onChange(current.types)

  return () => {
    current.listeners.delete(listener)
    if (shared === current) lingerShared()
  }
}

// soldOut is what fetchSoldOut returned ({} for the storefront's types)
export function getTicketStatus(ticketType, now = serverNow(), soldOut = {}) {
  const start = parseDate(ticketType.salesStartTime)
  const end = parseDate(ticketType.salesEndTime)

  if (!start || !end) {
    return { state: 'unavailable', label: '尚未開放', className: 'upcoming' }
  }

  if (now < start) {
    return { state: 'upcoming', label: '尚未開賣', className: 'upcoming' }
  }

  if (now > end) {
    return { state: 'ended', label: '已結束', className: 'ended' }
  }

  // `soldOut` on the storefront's types (settings/storefront); staff go
  // by the marks and the stock
  const stock = getStockLimit(ticketType)
  if (ticketType.soldOut === true || (stock !== null && soldOut[ticketType.id] === stock)) {
    return { state: 'soldOut', label: '售罄', className: 'ended' }
  }

  return { state: 'selling', label: '販售中', className: 'selling' }
}

// Hidden from the storefront until sales open, so the opening date isn't
// out before the announcement, unless the admin unticked 開賣前隱藏
// (hideUntilSale: false). A missing flag counts as hidden. Once sales have
// opened the type stays listed, also after they end; it just can't be bought.
// 測試票 are listed for staff only (`isStaff`: 友校幹部 and above); createOrder
// refuses them to everyone else.
export function isTicketTypeListed(ticketType, now = serverNow(), { isStaff = false } = {}) {
  if (isAdminOnlyType(ticketType) && !isStaff) return false

  const { state } = getTicketStatus(ticketType, now)

  if (state !== 'upcoming' && state !== 'unavailable') return true

  return ticketType.hideUntilSale === false
}

// same as functions/lib/orderValidation.js: null when unlimited
export function getStockLimit(ticketType) {
  if (ticketType.unlimitedStock === true) return null
  const total = Number(ticketType.totalTicketQuantity)
  return Number.isInteger(total) && total > 0 ? total : 0
}

export function getPurchaseLimit(ticketType) {
  return ticketType.unlimited ? null : Number(ticketType.purchaseLimitPerPerson) || null
}
