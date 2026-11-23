import { test } from 'node:test'
import assert from 'node:assert/strict'

import { CHECKOUT_ACTION, parseHostnames, verifyTurnstile } from '../../lib/turnstile.js'

const hostnames = parseHostnames(' tickets.cksc.tw , ')

function siteverify(result, { ok = true } = {}) {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: Object.fromEntries(init.body) })
    return { ok, status: ok ? 200 : 500, json: async () => result }
  }
  return { calls, fetchImpl }
}

const verify = (fetchImpl, overrides = {}) =>
  verifyTurnstile({
    token: 'token',
    action: CHECKOUT_ACTION,
    hostnames,
    secret: 'secret',
    remoteip: '203.0.113.7',
    fetchImpl,
    ...overrides
  })

const passing = { success: true, action: CHECKOUT_ACTION, hostname: 'tickets.cksc.tw' }

test('parseHostnames trims and drops empty entries', () => {
  assert.deepEqual([...hostnames], ['tickets.cksc.tw'])
})

test('a token Cloudflare accepts for the checkout on the site passes', async () => {
  const { calls, fetchImpl } = siteverify(passing)

  assert.equal(await verify(fetchImpl), true)
  assert.equal(calls[0].url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify')
  assert.deepEqual(calls[0].body, { secret: 'secret', response: 'token', remoteip: '203.0.113.7' })
})

test('a missing or oversized token is rejected without calling siteverify', async () => {
  const { calls, fetchImpl } = siteverify(passing)

  for (const token of [undefined, '', 42, 'x'.repeat(2049)]) {
    await assert.rejects(verify(fetchImpl, { token }), { code: 'permission-denied' })
  }
  assert.equal(calls.length, 0)
})

test('a token for another action or hostname is rejected', async () => {
  for (const result of [
    { ...passing, action: 'login' },
    { ...passing, hostname: 'localhost' },
    { success: false, 'error-codes': ['invalid-input-response'] }
  ]) {
    await assert.rejects(verify(siteverify(result).fetchImpl), { code: 'permission-denied' })
  }
})

test('an already redeemed token is reported, not thrown, so retries can be let through', async () => {
  const { fetchImpl } = siteverify({ success: false, 'error-codes': ['timeout-or-duplicate'] })

  assert.equal(await verify(fetchImpl), false)
})

test('fails closed when siteverify cannot be reached', async () => {
  await assert.rejects(verify(siteverify(passing, { ok: false }).fetchImpl), { code: 'unavailable' })
  await assert.rejects(
    verify(async () => {
      throw new Error('network down')
    }),
    { code: 'unavailable' }
  )
})

test('refuses every order when the secret or hostnames are not set', async () => {
  const { fetchImpl } = siteverify(passing)

  await assert.rejects(verify(fetchImpl, { secret: undefined }), { code: 'failed-precondition' })
  await assert.rejects(verify(fetchImpl, { hostnames: new Set() }), { code: 'failed-precondition' })
})

test('checkTurnstile skips the check while ENFORCE_TURNSTILE is off', async () => {
  const { checkTurnstile, requireTurnstile, SURVEY_ACTION } = await import('../../lib/turnstile.js')
  const previous = process.env.ENFORCE_TURNSTILE
  process.env.ENFORCE_TURNSTILE = 'false'
  try {
    assert.equal(await checkTurnstile({}, {}, SURVEY_ACTION), undefined)
    await requireTurnstile({}, {}, SURVEY_ACTION)
  } finally {
    if (previous === undefined) delete process.env.ENFORCE_TURNSTILE
    else process.env.ENFORCE_TURNSTILE = previous
  }
})

test('a token solved before the sale opened (less the grace) is refused; later ones pass', async () => {
  const floor = new Date('2026-11-23T03:59:55.000Z') // 12:00 Taipei less 5 s
  const solved = (iso) => siteverify({ ...passing, challenge_ts: iso }).fetchImpl

  await assert.rejects(
    verify(solved('2026-11-23T03:59:54.900Z'), { issuedAfter: async () => floor }),
    (error) => error.code === 'permission-denied' && /開賣後/.test(error.message)
  )
  assert.equal(await verify(solved('2026-11-23T03:59:55.000Z'), { issuedAfter: async () => floor }), true)
  assert.equal(await verify(solved('2026-11-23T04:00:01.000Z'), { issuedAfter: async () => floor }), true)
  // no floor (no sale start), no issuedAfter, or an unreadable challenge_ts: not refused for it
  assert.equal(await verify(solved('2026-11-23T03:00:00.000Z'), { issuedAfter: async () => null }), true)
  assert.equal(await verify(solved('2026-11-23T03:00:00.000Z')), true)
  assert.equal(await verify(solved(undefined), { issuedAfter: async () => floor }), true)
})

test('issuedAfter is only asked once Cloudflare accepted the token', async () => {
  let asked = 0
  const { fetchImpl } = siteverify({ success: false, 'error-codes': ['timeout-or-duplicate'] })
  assert.equal(await verify(fetchImpl, { issuedAfter: async () => { asked++; return new Date() } }), false)
  assert.equal(asked, 0)
})
