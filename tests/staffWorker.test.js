// The Cloudflare Pages worker that serves the staff pages' code to staff only
// (cloudflare/_worker.js). Tokens are signed here with a test key that the
// mocked Google key endpoint serves.
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import worker from '../cloudflare/_worker.js'
import { ROLE_RANK } from '../src/data/roles.js'

const PROJECT = 'cksc-ticket'
const ORIGIN = 'https://tickets.cksc.tw'
const { subtle } = globalThis.crypto

const keyPair = await subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify']
)
const otherPair = await subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify']
)
const jwk = { ...(await subtle.exportKey('jwk', keyPair.publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' }

const b64url = (bytes) => Buffer.from(bytes).toString('base64url')

async function idToken(claims = {}, { key = keyPair.privateKey, kid = 'test-key', alg = 'RS256' } = {}) {
  const now = Math.floor(Date.now() / 1000)
  const header = b64url(JSON.stringify({ alg, kid, typ: 'JWT' }))
  const payload = b64url(
    JSON.stringify({
      aud: PROJECT,
      iss: `https://securetoken.google.com/${PROJECT}`,
      sub: 'uid-staff',
      iat: now - 10,
      auth_time: now - 10,
      exp: now + 3600,
      ...claims
    })
  )
  const signature = await subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${payload}`))
  return `${header}.${payload}.${b64url(signature)}`
}

// roles in users/{uid}; the mocked Firestore answers 404 for anyone else
let roles
let firestoreCalls
const realFetch = globalThis.fetch

// the staff chunks the build would embed
const FILES = {
  '/assets/admin/1/AdminPage-abc.js': 'export const admin = 1',
  '/assets/admin/1/A.js': 'a',
  '/assets/admin/1/B.js': 'b',
  '/assets/admin/2/SellerAdminPage-abc.js': 'export const seller = 2',
  '/assets/admin/3/AnalyticsPage-abc.js': 'export const analytics = 3'
}

beforeEach(() => {
  worker._test.reset(FILES)
  roles = { 'uid-staff': 'manager', 'uid-admin': 'admin', 'uid-super': 'super_admin' }
  firestoreCalls = 0
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url)
    if (href.startsWith('https://www.googleapis.com/')) {
      return new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'cache-control': 'public, max-age=600' } })
    }
    const doc = /documents\/users\/([^?]+)/.exec(href)
    if (doc) {
      firestoreCalls++
      assert.match(init.headers.Authorization, /^Bearer /)
      const role = roles[decodeURIComponent(doc[1])]
      if (!role) return new Response('{}', { status: 404 })
      return new Response(JSON.stringify({ fields: { role: { stringValue: role } } }))
    }
    throw new Error(`unexpected fetch ${href}`)
  }
})

afterEach(() => {
  globalThis.fetch = realFetch
})

const assets = { fetch: async (request) => new Response(`asset ${new URL(request.url).pathname}`) }
const env = { ASSETS: assets }

function get(path, cookie, headers = {}) {
  return worker.fetch(new Request(`${ORIGIN}${path}`, { headers: { ...(cookie ? { cookie } : {}), ...headers } }), env)
}

function postSession(token, headers = {}) {
  return worker.fetch(
    new Request(`${ORIGIN}/__session`, {
      method: 'POST',
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), origin: ORIGIN, ...headers }
    }),
    env
  )
}

test('the worker ranks roles exactly as the client does', () => {
  assert.deepEqual(worker._test.ROLE_RANK, ROLE_RANK)
})

test('public paths pass straight to the static files', async () => {
  const response = await get('/assets/HomePage-abc.js')
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'asset /assets/HomePage-abc.js')
})

test('a staff chunk needs the cookie', async () => {
  const response = await get('/assets/admin/1/AdminPage-abc.js')
  assert.equal(response.status, 401)
  assert.equal(response.headers.get('cache-control'), 'no-store')
})

test('other spellings of a staff path are still staff paths', () => {
  const { requiredRank } = worker._test
  assert.equal(requiredRank('/assets/admin/1/A.js'), 1)
  assert.equal(requiredRank('/assets/admin/3/A.js'), 3)
  assert.equal(requiredRank('/assets/%61dmin/2/A.js'), 2)
  assert.equal(requiredRank('/ASSETS/ADMIN/2/A.js'), 2)
  assert.equal(requiredRank('//assets//admin/2/A.js'), 2)
  assert.equal(requiredRank('/assets/admin/A.js'), 3)
  assert.equal(requiredRank('/assets/admin/9/A.js'), 3)
  assert.equal(requiredRank('/assets/%E0%A4%A/x'), 3)
  assert.equal(requiredRank('/assets/AdminPage.js'), 0)
  assert.equal(requiredRank('/admin'), 0)
})

test('staff get the chunks of their rank and below, never cached for others', async () => {
  const token = await idToken()
  const cookie = `other=1; __Secure-staff=${token}`
  const ok = await get('/assets/admin/1/AdminPage-abc.js', cookie)
  assert.equal(ok.status, 200)
  assert.equal(await ok.text(), 'export const admin = 1')
  assert.equal(ok.headers.get('cache-control'), 'private, no-cache')
  assert.match(ok.headers.get('content-type'), /^text\/javascript/)

  // a reload of an unchanged file
  const again = await get('/assets/admin/1/AdminPage-abc.js', cookie, { 'if-none-match': ok.headers.get('etag') })
  assert.equal(again.status, 304)

  assert.equal((await get('/assets/admin/1/Missing-abc.js', cookie)).status, 404)

  assert.equal((await get('/assets/admin/2/SellerAdminPage-abc.js', cookie)).status, 403)
  assert.equal((await get('/assets/admin/3/AnalyticsPage-abc.js', cookie)).status, 403)

  const superCookie = `__Secure-staff=${await idToken({ sub: 'uid-super' })}`
  assert.equal((await get('/assets/admin/3/AnalyticsPage-abc.js', superCookie)).status, 200)
})

test('a role read is reused for a while, not read for every chunk', async () => {
  const cookie = `__Secure-staff=${await idToken()}`
  await get('/assets/admin/1/A.js', cookie)
  await get('/assets/admin/1/B.js', cookie)
  assert.equal(firestoreCalls, 1)
})

test('buyers, and tokens that are forged, expired or for another project, are refused', async () => {
  const cases = [
    await idToken({ sub: 'uid-buyer' }),
    await idToken({}, { key: otherPair.privateKey }),
    await idToken({ exp: Math.floor(Date.now() / 1000) - 5 }),
    await idToken({ aud: 'another-project' }),
    await idToken({ iss: 'https://securetoken.google.com/another-project' }),
    await idToken({}, { kid: 'unknown-key' }),
    await idToken({}, { alg: 'none' }),
    await idToken({ sub: '' }),
    'not.a.token',
    'garbage'
  ]
  for (const token of cases) {
    const response = await get('/assets/admin/1/AdminPage-abc.js', `__Secure-staff=${token}`)
    assert.ok([401, 403].includes(response.status), `${token.slice(0, 20)}… got ${response.status}`)
  }
})

test('/__session sets the cookie for staff only, for the token\'s lifetime', async () => {
  const response = await postSession(await idToken())
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.rank, 1)
  const cookie = response.headers.get('set-cookie')
  assert.match(cookie, /^__Secure-staff=ey/)
  assert.match(cookie, /Path=\/assets\/admin\//)
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /Secure/)
  assert.match(cookie, /SameSite=Strict/)
  const maxAge = Number(/Max-Age=(\d+)/.exec(cookie)[1])
  assert.ok(maxAge > 3500 && maxAge <= 3600)

  const buyer = await postSession(await idToken({ sub: 'uid-buyer' }))
  assert.equal((await buyer.json()).rank, 0)
  assert.match(buyer.headers.get('set-cookie'), /Max-Age=0/)

  assert.equal((await postSession(null)).status, 401)
  assert.equal((await postSession(await idToken({}, { key: otherPair.privateKey }))).status, 401)
})

test('/__session refuses other sites and other methods, and DELETE clears the cookie', async () => {
  assert.equal((await postSession(await idToken(), { origin: 'https://evil.example' })).status, 403)
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/__session`), env)).status, 405)
  const cleared = await worker.fetch(new Request(`${ORIGIN}/__session`, { method: 'DELETE' }), env)
  assert.equal(cleared.status, 200)
  assert.match(cleared.headers.get('set-cookie'), /^__Secure-staff=;.*Max-Age=0/)
})

test('staff chunks never come from the static files', async () => {
  let asked = false
  const response = await worker.fetch(new Request(`${ORIGIN}/assets/admin/1/AdminPage-abc.js`), {
    ASSETS: { fetch: async () => ((asked = true), new Response('static')) }
  })
  assert.equal(response.status, 401)
  assert.equal(asked, false)
})

test('a Firestore outage answers 503 rather than serving or refusing for good', async () => {
  const token = await idToken()
  const working = globalThis.fetch
  globalThis.fetch = async (url, init) =>
    String(url).includes('firestore') ? new Response('down', { status: 500 }) : working(url, init)
  const response = await get('/assets/admin/1/AdminPage-abc.js', `__Secure-staff=${token}`)
  assert.equal(response.status, 503)
})
