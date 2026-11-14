// Shared by the emulator tests and the load test: points the functions at
// the Firestore emulator. The emulator project is a demo- project, so
// nothing ever reaches production. The load test can instead run against a
// real test project's Firestore with LOADTEST_PROJECT=<project id>; the
// functions still run on this machine, and the production project (the
// default in .firebaserc) is refused.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import functionsTest from 'firebase-functions-test'

const PRODUCTION_PROJECT = JSON.parse(readFileSync(new URL('../../../.firebaserc', import.meta.url))).projects.default
const target = process.env.LOADTEST_PROJECT

if (target === PRODUCTION_PROJECT) {
  throw new Error(`LOADTEST_PROJECT must not be the production project ${PRODUCTION_PROJECT}`)
}
if (target ? process.env.FIRESTORE_EMULATOR_HOST : !process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('run through `yarn test:emulator` or `yarn test:load`, or set LOADTEST_PROJECT without the emulator')
}

export const PROJECT_ID = target || 'demo-cksc-ticket'
export const isEmulator = !target
process.env.GCLOUD_PROJECT = PROJECT_ID
process.env.FIREBASE_CONFIG = JSON.stringify({
  projectId: PROJECT_ID,
  storageBucket: `${PROJECT_ID}.appspot.com`
})

export const fft = functionsTest({ projectId: PROJECT_ID })
export const functions = await import('../../index.js')
export const { db } = await import('../../lib/common.js')

// createOrder asks for a birthday, and the same name and birthday is one
// person who buys with one account (一人一帳號). A checkout sent without a
// birthday gets one, and a name of its account's own, so the tests' accounts
// are different people unless a test names the person itself.
export function asOwnPerson(data, context) {
  const payload = data?.orderPayload
  if (!payload || typeof payload !== 'object' || payload.customerBirthday !== undefined) return data
  const tag = createHash('sha256').update(String(context?.auth?.uid || '')).digest('hex').slice(0, 12)
  return {
    ...data,
    orderPayload: { ...payload, customerName: `${payload.customerName || ''}${tag}`, customerBirthday: '095/08/17' }
  }
}

export const HOUR = 60 * 60 * 1000
export const iso = (offsetMs) => new Date(Date.now() + offsetMs).toISOString()

// tickets counted against a type's stock: the shards plus the legacy counter
export async function soldOf(ticketTypeId) {
  const [legacy, shards] = await Promise.all([
    db.doc(`ticketSales/${ticketTypeId}`).get(),
    db.collection(`ticketSales/${ticketTypeId}/shards`).get()
  ])
  return shards.docs.reduce((sum, d) => sum + (d.data().sold || 0), legacy.data()?.sold || 0)
}

// 紙本票號: collecting needs a number for every ticket (orderActions.js). A
// wrapped updateOrderDelivery that sends a number per ticket of the order,
// as the desk would, unless the test sends its own ticketSerials
export function withSerials(wrapped) {
  let next = 1
  return async (data, context) => {
    if (data?.delivered !== true || data.ticketSerials !== undefined || typeof data.orderId !== 'string') return wrapped(data, context)
    const { orderStacks } = await import('../../lib/ticketSerials.js')
    const order = /^[A-Z0-9]+$/.test(data.orderId) ? (await db.doc(`orders/${data.orderId}`).get()).data() : null
    const ticketSerials = orderStacks(order).map(({ stack, count }) => ({
      stack,
      serials: Array.from({ length: count }, () => String(next++).padStart(4, '0'))
    }))
    return wrapped({ ...data, ticketSerials }, context)
  }
}
