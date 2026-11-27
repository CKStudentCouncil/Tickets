// The stock gate (lib/stockGate.js) against a local Redis behind an
// Upstash-style REST front (test/redis/upstash.js; needs redis-server), and
// createOrder with the gate on, against the Firestore emulator.
import { after, before, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { HOUR, PROJECT_ID, db, fft, functions, iso, soldOf, isEmulator, asOwnPerson } from './setup.js'
import { hasRedisServer, startUpstash } from '../redis/upstash.js'
import {
  COUNT_TTL_S, admitToStock, gateKey, gateSlack, giveBackToStock, holdKey, resetStockGate, seedStockGate
} from '../../lib/stockGate.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')
assert.ok(hasRedisServer(), 'the stock gate tests need redis-server (e.g. apt install redis-server) or REDIS_PORT')

const callCreate = ((wrapped) => (data, context = {}) => wrapped({ data: asOwnPerson(data, context), ...context }))(fft.wrap(functions.createOrder))
const callRelease = fft.wrap(functions.releaseOrderStock)
const callPlan = fft.wrap(functions.planStockShards)

const TICKET_TYPES = [
  { id: 'small', name: '限量票', price: 500, eligibleBuyerIdentity: 'all_users', salesStartTime: iso(-HOUR), salesEndTime: iso(HOUR), totalTicketQuantity: 5, purchaseLimitPerPerson: 2 },
  { id: 'open', name: '一階票', price: 900, eligibleBuyerIdentity: 'all_users', salesStartTime: iso(-HOUR), salesEndTime: iso(HOUR), unlimitedStock: true, purchaseLimitPerPerson: 4 }
]

const as = (email) => ({ auth: { uid: `uid-${email}`, token: { email, email_verified: true } } })
const order = (items, requestId) => ({
  orderPayload: { customerName: '測試', customerPhone: '0900000000', school: '北一女中', class: '101', number: '1', items },
  ...(requestId ? { requestId } : {})
})

let upstash
const env = {}
const setEnv = (values) => Object.entries(values).forEach(([key, value]) => {
  if (!(key in env)) env[key] = process.env[key]
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
})
const gateOn = () => setEnv({
  STOCK_GATE: 'true', UPSTASH_REDIS_REST_URL: upstash.url, UPSTASH_REDIS_REST_TOKEN: upstash.token
})
const left = async (id) => {
  const value = await upstash.redis.call(['GET', gateKey(id)])
  return value === null ? null : Number(value)
}

before(async () => {
  upstash = await startUpstash()
})

after(async () => {
  setEnv(Object.fromEntries(Object.keys(env).map((key) => [key, env[key]])))
  await upstash.stop()
  fft.cleanup()
})

beforeEach(async () => {
  gateOn()
  await upstash.redis.call(['FLUSHALL'])
  const res = await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' }
  )
  assert.ok(res.ok)
  await db.doc('settings/ticketTypes').set({ types: TICKET_TYPES })
  await db.doc('settings/shop').set({ openAt: new Date(Date.now() - HOUR) })
})

describe('stock gate', () => {
  test('lets checkouts through while it has no count, and says which types lack one', async () => {
    assert.deepEqual(await admitToStock('req-a', { small: 1, open: 2 }), {
      admitted: true, holdId: 'req-a', missing: ['small', 'open'], generations: { small: 0, open: 0 }
    })
  })

  test('takes from the counts until they run out, then turns checkouts away without taking', async () => {
    await seedStockGate([{ id: 'small', left: 0 }])
    assert.equal(await left('small'), gateSlack(0))
    await upstash.redis.call(['SET', gateKey('small'), 3])

    assert.equal((await admitToStock('req-a', { small: 2 })).admitted, true)
    assert.equal(await left('small'), 1)
    assert.deepEqual(await admitToStock('req-b', { small: 2 }), { admitted: false, ticketTypeId: 'small' })
    assert.equal(await left('small'), 1)
    assert.equal(await upstash.redis.call(['EXISTS', holdKey('req-b')]), 0)
  })

  test('lets a retry of the same checkout through again without taking more', async () => {
    await upstash.redis.call(['SET', gateKey('small'), 2])
    assert.equal((await admitToStock('req-a', { small: 2 })).admitted, true)
    assert.equal((await admitToStock('req-a', { small: 2 })).admitted, true)
    assert.equal(await left('small'), 0)
  })

  test('takes nothing when one of the types is short', async () => {
    await upstash.redis.call(['SET', gateKey('small'), 5])
    await upstash.redis.call(['SET', gateKey('open'), 1])
    assert.deepEqual(await admitToStock('req-a', { small: 1, open: 2 }), { admitted: false, ticketTypeId: 'open' })
    assert.equal(await left('small'), 5)
  })

  test('gives back what a checkout took, once, and never to a count that was reset', async () => {
    await upstash.redis.call(['SET', gateKey('small'), 4])
    await upstash.redis.call(['SET', gateKey('open'), 4])
    await admitToStock('req-a', { small: 1, open: 3 })
    await giveBackToStock('req-a')
    await giveBackToStock('req-a')
    assert.deepEqual([await left('small'), await left('open')], [4, 4])

    await admitToStock('req-b', { small: 1, open: 1 })
    await resetStockGate(['open'])
    await giveBackToStock('req-b')
    assert.deepEqual([await left('small'), await left('open')], [4, null])
  })

  test('never overwrites a count when setting one', async () => {
    await upstash.redis.call(['SET', gateKey('small'), 1])
    await seedStockGate([{ id: 'small', left: 100 }])
    assert.equal(await left('small'), 1)
  })

  test('sets a count that expires soon, so whatever it drifted by does not last', async () => {
    await seedStockGate([{ id: 'small', left: 3 }])
    const ttl = await upstash.redis.call(['TTL', gateKey('small')])
    assert.ok(ttl > 0 && ttl <= COUNT_TTL_S, `TTL ${ttl}`)
  })

  test('does not set a count from a look taken before the type was reset', async () => {
    const before = await admitToStock('req-a', { small: 1 })
    // e.g. an order deleted while this checkout was reading the shards
    await resetStockGate(['small'])
    await seedStockGate([{ id: 'small', left: 0, generation: before.generations.small }])
    assert.equal(await left('small'), null)

    // a checkout let through after the reset sets it
    const after = await admitToStock('req-b', { small: 1 })
    assert.notEqual(after.generations.small, before.generations.small)
    await seedStockGate([{ id: 'small', left: 1, generation: after.generations.small }])
    assert.equal(await left('small'), 1 + gateSlack(1))
  })

  test('a reset that cannot reach Redis throws when asked to, but never while the gate is not set up', async () => {
    setEnv({ UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:9' })
    await assert.doesNotReject(resetStockGate(['small']))
    await assert.rejects(resetStockGate(['small'], { throwOnError: true }), /reset failed/)
    setEnv({ UPSTASH_REDIS_REST_URL: 'placeholder' })
    await assert.doesNotReject(resetStockGate(['small'], { throwOnError: true }))
  })

  test('is skipped when off, not set up or unreachable, but still resets while off', async () => {
    await upstash.redis.call(['SET', gateKey('small'), 0])
    setEnv({ STOCK_GATE: 'false' })
    assert.equal(await admitToStock('req-a', { small: 1 }), null)
    await resetStockGate(['small'])
    assert.equal(await left('small'), null)

    setEnv({ STOCK_GATE: 'true', UPSTASH_REDIS_REST_URL: 'placeholder' })
    assert.equal(await admitToStock('req-a', { small: 1 }), null)

    setEnv({ UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:9' })
    assert.equal(await admitToStock('req-a', { small: 1 }), null)
  })
})

describe('createOrder with the stock gate', () => {
  test('the first checkout sets the count from the shards', async () => {
    await callCreate(order([{ id: 'small', quantity: 1 }], 'req-first-0123456789'), as('a@example.com'))
    // counted before this order took its ticket: 5 left, plus the slack
    assert.equal(await left('small'), 5 + gateSlack(5))
    assert.equal(await left('open'), null, 'unlimited types get no count')
  })

  test('concurrent checkouts sell exactly the stock; the rest are told 售完', async () => {
    await upstash.redis.call(['SET', gateKey('small'), 5 + gateSlack(5)])
    // retried on "try again" with the same requestId, as the storefront does
    const checkout = async (i) => {
      const payload = order([{ id: 'small', quantity: 1 }], `req-many-${String(i).padStart(12, '0')}`)
      for (let tries = 1; ; tries++) {
        try {
          return await callCreate(payload, as(`b${i}@example.com`))
        } catch (error) {
          if (error?.code !== 'aborted' || tries >= 3) throw error
        }
      }
    }
    const results = await Promise.allSettled(Array.from({ length: 25 }, (_, i) => checkout(i)))
    const codes = new Set(results.filter((r) => r.status === 'rejected').map((r) => r.reason?.code))
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 5)
    assert.deepEqual([...codes], ['resource-exhausted'])
    assert.equal(await soldOf('small'), 5)
    // 25 checkouts took one number each, none given back: 10 were turned
    // away by the gate alone
    assert.equal(await left('small'), 0)
  })

  test('turned away by the gate, a checkout reads no stock and its rejection is final', async () => {
    await upstash.redis.call(['SET', gateKey('small'), 0])
    const payload = order([{ id: 'small', quantity: 1 }], 'req-gated-0123456789')
    await assert.rejects(callCreate(payload, as('c@example.com')), { code: 'resource-exhausted' })
    assert.equal(await soldOf('small'), 0)
    assert.equal((await db.doc(`orderRequests/${payload.requestId}`).get()).data().status, 'rejected')
    // the same checkout again gets the same answer, from its marker
    await assert.rejects(callCreate(payload, as('c@example.com')), { code: 'resource-exhausted', details: { checkoutRejected: true } })

    // saving the ticket types drops the count: checkouts reach the shards again
    await callPlan(fft.makeChange(null, await db.doc('settings/ticketTypes').get()), {})
    assert.equal(await left('small'), null)
    await assert.doesNotReject(callCreate(order([{ id: 'small', quantity: 1 }], 'req-after-0123456789'), as('d@example.com')))
  })

  test('a checkout rejected for another reason gives its numbers back', async () => {
    await upstash.redis.call(['SET', gateKey('small'), 10])
    await callCreate(order([{ id: 'small', quantity: 2 }], 'req-limit-a-0123456789'), as('e@example.com'))
    assert.equal(await left('small'), 8)
    // over the per-person limit of 2
    await assert.rejects(
      callCreate(order([{ id: 'small', quantity: 1 }], 'req-limit-b-0123456789'), as('e@example.com')),
      { code: 'failed-precondition' }
    )
    assert.equal(await left('small'), 8)
    // and without a requestId, so with no marker to write
    await assert.rejects(callCreate(order([{ id: 'small', quantity: 1 }]), as('e@example.com')), { code: 'failed-precondition' })
    assert.equal(await left('small'), 8)
  })

  test('checkouts with made-up tokens never hold the counts down, even while their tokens are checked', async () => {
    await upstash.redis.call(['SET', gateKey('small'), 10])
    setEnv({ ENFORCE_TURNSTILE: 'true', TURNSTILE_SECRET: 'test-secret', TURNSTILE_HOSTNAMES: 'tickets.cksc.tw' })
    // siteverify answers once the test has looked: a checkout that went to
    // the gate while its token was still being checked has taken from it by then
    let asked, answer
    const checking = new Promise((resolve) => { asked = resolve })
    const answered = new Promise((resolve) => { answer = resolve })
    let gateCalls = 0
    const realFetch = globalThis.fetch
    globalThis.fetch = (url, options) => {
      if (String(url).startsWith('https://challenges.cloudflare.com/')) {
        asked()
        return answered.then(() => new Response(
          JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }),
          { headers: { 'Content-Type': 'application/json' } }
        ))
      }
      if (String(url).startsWith(upstash.url)) gateCalls++
      return realFetch(url, options)
    }
    try {
      const payload = { ...order([{ id: 'small', quantity: 2 }], 'req-made-up-0123456789'), turnstileToken: 'made-up' }
      const checkout = callCreate(payload, as('j@example.com'))
      await checking
      assert.equal(gateCalls, 0, 'the gate is asked nothing while the token is checked')
      assert.equal(await left('small'), 10)
      answer()
      await assert.rejects(checkout, { code: 'permission-denied' })
    } finally {
      globalThis.fetch = realFetch
      setEnv({ ENFORCE_TURNSTILE: 'false' })
    }
    assert.equal(gateCalls, 0, 'nor once it was refused')
    assert.equal(await left('small'), 10)
  })

  test('a checkout whose token cannot be checked ("try again") takes nothing from the counts', async () => {
    await upstash.redis.call(['SET', gateKey('small'), 10])
    // siteverify cannot be reached: the checkout fails with unavailable
    setEnv({ ENFORCE_TURNSTILE: 'true', TURNSTILE_SECRET: 'test-secret', TURNSTILE_HOSTNAMES: 'tickets.cksc.tw' })
    const realFetch = globalThis.fetch
    globalThis.fetch = (url, options) =>
      String(url).startsWith('https://challenges.cloudflare.com/')
        ? Promise.reject(new Error('unreachable'))
        : realFetch(url, options)
    try {
      const payload = { ...order([{ id: 'small', quantity: 2 }], 'req-busy-0123456789'), turnstileToken: 'token' }
      await assert.rejects(callCreate(payload, as('h@example.com')), { code: 'unavailable' })
    } finally {
      globalThis.fetch = realFetch
      setEnv({ ENFORCE_TURNSTILE: 'false' })
    }
    assert.equal(await left('small'), 10)
    assert.equal(await upstash.redis.call(['EXISTS', holdKey('req-busy-0123456789')]), 0)
  })

  test('a release that cannot reach Redis fails, so the trigger is retried', async () => {
    const { id } = await callCreate(order([{ id: 'small', quantity: 1 }], 'req-retry-0123456789'), as('i@example.com'))
    const snap = await db.doc(`orders/${id}`).get()
    await db.doc(`orders/${id}`).delete()

    setEnv({ UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:9' })
    await assert.rejects(callRelease(snap, { params: { orderId: id } }), /reset failed/)
    assert.equal(await soldOf('small'), 0, 'the tickets are back even so')

    // the retry finds the release done and only resets the gate
    gateOn()
    await upstash.redis.call(['SET', gateKey('small'), 0])
    await callRelease(snap, { params: { orderId: id } })
    assert.equal(await soldOf('small'), 0)
    assert.equal(await left('small'), null)
  })

  test('deleting an order drops the count, so its tickets can be sold again', async () => {
    await upstash.redis.call(['SET', gateKey('small'), 1])
    const { id } = await callCreate(order([{ id: 'small', quantity: 1 }], 'req-delete-0123456789'), as('f@example.com'))
    assert.equal(await left('small'), 0)

    const snap = await db.doc(`orders/${id}`).get()
    await db.doc(`orders/${id}`).delete()
    await callRelease(snap, { params: { orderId: id } })
    assert.equal(await left('small'), null)
    await assert.doesNotReject(callCreate(order([{ id: 'small', quantity: 1 }], 'req-resold-0123456789'), as('g@example.com')))
  })
})
