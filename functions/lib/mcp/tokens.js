// MCP 唯讀連線: the OAuth values the MCP server hands out (clients, sign-in
// requests, codes, access and refresh tokens) are signed, not stored, so the
// server never writes to Firestore and can run as a read-only service
// account (see functions/README.md, MCP). Each is
//   base64url(JSON payload) "." base64url(HMAC-SHA256(key, kind "." payload))
// with the kind in the MAC so one kind is never accepted as another.
// Pure: no Firebase here, so tests import it freely.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export const SIGNING_SECRET = 'MCP_SIGNING_KEY'

export const KINDS = ['client', 'secret', 'request', 'code', 'access', 'refresh']

const b64 = (buffer) => Buffer.from(buffer).toString('base64url')

function mac(kind, body, key) {
  return createHmac('sha256', key).update(`${kind}.${body}`).digest()
}

// The key from functions/.env.cksc-ticket; refuses one too short to be safe
export function signingKey(value = process.env[SIGNING_SECRET]) {
  const key = String(value || '')
  if (key.length < 32) throw new Error(`${SIGNING_SECRET} is not set or shorter than 32 characters`)
  return key
}

export function signToken(kind, payload, key) {
  if (!KINDS.includes(kind)) throw new Error(`unknown token kind ${kind}`)
  const body = b64(JSON.stringify(payload))
  return `${body}.${b64(mac(kind, body, key))}`
}

// The payload, or null when the token is malformed, signed for another
// kind or with another key, or past its `exp` (ms)
export function verifyToken(kind, token, key, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 8192) return null
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null

  const expected = mac(kind, parts[0], key)
  const given = Buffer.from(parts[1], 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null

  let payload
  try {
    payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  if (typeof payload.exp === 'number' && payload.exp <= now) return null
  return payload
}

export const sha256 = (value) => createHash('sha256').update(String(value)).digest('base64url')

// PKCE S256 (RFC 7636): the verifier hashes to the challenge sent first
export function pkceMatches(verifier, challenge) {
  if (typeof verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false
  if (typeof challenge !== 'string' || !challenge) return false
  const a = Buffer.from(sha256(verifier))
  const b = Buffer.from(challenge)
  return a.length === b.length && timingSafeEqual(a, b)
}
