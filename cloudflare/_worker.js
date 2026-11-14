// Cloudflare Pages worker (advanced mode): serves the staff pages' code only
// to signed-in staff.
//
// The build (cloudflare/staffChunks.js) gives every chunk of our own code
// that only staff pages use a path under /assets/admin/<rank>/, where <rank>
// is the lowest role that may open a page using it (1 友校幹部, 2 建班幹部,
// 3 舞會總副召; the ranks of src/data/roles.js). Those files are not among
// the static files at all: the build moves them into this worker
// (./staffFiles.js), so no spelling of their path reaches them past it.
// _routes.json sends only /assets/admin/* and /__session here; everything
// else is served by Pages as before, without this worker.
//
// The page posts its Firebase ID token to /__session; the token goes back as
// an HttpOnly cookie that browsers send only with /assets/admin/ requests.
// Each such request checks the token's signature and reads the role from
// users/{uid} with that same token, so firestore.rules decide, as they do for
// the data. This only hides code: the data stays guarded by firestore.rules
// and the functions' own role checks.

import builtFiles from './staffFiles.js'

const DEFAULT_PROJECT_ID = 'cksc-ticket'
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
const COOKIE = '__Secure-staff'
const COOKIE_PATH = '/assets/admin/'
const STAFF_PREFIX = '/assets/admin/'
const SESSION_PATH = '/__session'

// Keep in sync with ROLE_RANK in src/data/roles.js (tests/staffWorker.test.js)
const ROLE_RANK = { manager: 1, admin: 2, super_admin: 3, developer: 4 }
const TOP_RANK = 3

// a role read stays good this long in one worker instance, so taking a role
// away hides the code again within this time
const ROLE_TTL_MS = 60 * 1000
const CLOCK_SKEW_S = 60

let jwksCache = { keys: null, until: 0 }
const roleCache = new Map()
// path → code of each staff chunk
let staffFiles = builtFiles

function projectIdOf(env) {
  return env?.FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID
}

function base64UrlBytes(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

function base64UrlJson(value) {
  return JSON.parse(new TextDecoder().decode(base64UrlBytes(value)))
}

async function signingKeys() {
  if (jwksCache.keys && Date.now() < jwksCache.until) return jwksCache.keys
  const response = await fetch(JWKS_URL)
  if (!response.ok) throw new Error(`signing keys: ${response.status}`)
  const { keys } = await response.json()
  const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') || '')?.[1] || 3600)
  jwksCache = { keys: keys || [], until: Date.now() + Math.min(maxAge, 6 * 3600) * 1000 }
  return jwksCache.keys
}

// The uid of a valid Firebase ID token for this project, or null.
async function verifyIdToken(token, projectId, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 4096) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null

  let header, payload
  try {
    header = base64UrlJson(parts[0])
    payload = base64UrlJson(parts[1])
  } catch {
    return null
  }

  const seconds = Math.floor(now / 1000)
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null
  if (payload.aud !== projectId || payload.iss !== `https://securetoken.google.com/${projectId}`) return null
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) return null
  if (typeof payload.exp !== 'number' || payload.exp <= seconds) return null
  if (typeof payload.iat !== 'number' || payload.iat > seconds + CLOCK_SKEW_S) return null
  if (typeof payload.auth_time === 'number' && payload.auth_time > seconds + CLOCK_SKEW_S) return null

  const jwk = (await signingKeys()).find((key) => key.kid === header.kid)
  if (!jwk) return null

  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  )
  let signature
  try {
    signature = base64UrlBytes(parts[2])
  } catch {
    return null
  }
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    signature,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  )
  return valid ? { uid: payload.sub, exp: payload.exp } : null
}

// The role rank in users/{uid}, read with the user's own token (the rules let
// staff read their own document); 0 for anyone without one.
async function roleRank(uid, token, projectId, now = Date.now()) {
  const cached = roleCache.get(uid)
  if (cached && now < cached.until) return cached.rank

  const url =
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/` +
    `${encodeURIComponent(uid)}?mask.fieldPaths=role`
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })

  let rank = 0
  if (response.ok) {
    const role = (await response.json())?.fields?.role?.stringValue
    rank = Object.hasOwn(ROLE_RANK, role) ? ROLE_RANK[role] : 0
  } else if (response.status !== 403 && response.status !== 404) {
    throw new Error(`role lookup: ${response.status}`)
  }

  if (roleCache.size > 1000) roleCache.clear()
  roleCache.set(uid, { rank, until: now + ROLE_TTL_MS })
  return rank
}

function readCookie(request, name) {
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return null
}

function sessionCookie(token, maxAge) {
  return `${COOKIE}=${token}; Path=${COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }
  })
}

function denied(status = 403) {
  return new Response(status === 401 ? 'Sign in as staff' : 'Forbidden', {
    status,
    headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' }
  })
}

// The rank a path under /assets/admin/ needs; 0 for any other path. Decoded
// and lower-cased first, so no other spelling of a staff path gets past.
function requiredRank(pathname) {
  let path = pathname
  try {
    path = decodeURIComponent(pathname)
  } catch {
    return TOP_RANK
  }
  path = path.replace(/\/{2,}/g, '/').toLowerCase()
  if (!path.startsWith(STAFF_PREFIX)) return 0
  const rank = Number(/^\/assets\/admin\/(\d)\//.exec(path)?.[1])
  return rank >= 1 && rank <= TOP_RANK ? rank : TOP_RANK
}

async function handleSession(request, env) {
  const url = new URL(request.url)
  const origin = request.headers.get('origin')
  if (origin && origin !== url.origin) return denied()

  if (request.method === 'DELETE') {
    return json({ rank: 0 }, 200, { 'set-cookie': sessionCookie('', 0) })
  }
  if (request.method !== 'POST') return json({ error: 'method' }, 405, { allow: 'POST, DELETE' })

  const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') || '')?.[1]
  const projectId = projectIdOf(env)
  const verified = await verifyIdToken(token, projectId)
  if (!verified) return json({ rank: 0 }, 401, { 'set-cookie': sessionCookie('', 0) })

  const rank = await roleRank(verified.uid, token, projectId)
  if (rank < 1) return json({ rank: 0 }, 200, { 'set-cookie': sessionCookie('', 0) })

  const maxAge = Math.max(0, verified.exp - Math.floor(Date.now() / 1000))
  return json({ rank, expiresAt: verified.exp * 1000 }, 200, { 'set-cookie': sessionCookie(token, maxAge) })
}

async function handleStaffAsset(request, env, need) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return denied(405)

  const token = readCookie(request, COOKIE)
  if (!token) return denied(401)
  const projectId = projectIdOf(env)
  const verified = await verifyIdToken(token, projectId)
  if (!verified) return denied(401)
  if ((await roleRank(verified.uid, token, projectId)) < need) return denied()

  const path = new URL(request.url).pathname
  const code = Object.hasOwn(staffFiles, path) ? staffFiles[path] : null
  if (code === null) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })

  // the file name carries its content hash
  const etag = `"${path.split('/').pop()}"`
  const headers = {
    'content-type': 'text/javascript; charset=utf-8',
    // each load is checked again; never kept by a shared cache
    'cache-control': 'private, no-cache',
    etag,
    vary: 'Cookie',
    'x-content-type-options': 'nosniff'
  }
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers })
  return new Response(request.method === 'HEAD' ? null : code, { headers })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    try {
      if (url.pathname === SESSION_PATH) return await handleSession(request, env)
      const need = requiredRank(url.pathname)
      if (need > 0) return await handleStaffAsset(request, env, need)
    } catch (error) {
      console.error('staff worker:', error)
      return new Response('Try again', { status: 503, headers: { 'cache-control': 'no-store', 'retry-after': '5' } })
    }
    return env.ASSETS.fetch(request)
  },

  // for tests/staffWorker.test.js
  _test: {
    ROLE_RANK,
    verifyIdToken,
    requiredRank,
    reset(files = builtFiles) {
      jwksCache = { keys: null, until: 0 }
      roleCache.clear()
      staffFiles = files
    }
  }
}
