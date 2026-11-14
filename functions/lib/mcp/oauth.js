// MCP 唯讀連線: the OAuth 2.1 authorization server the MCP spec asks for, so
// any MCP client (claude.ai and the Claude apps as a connector, Claude Code,
// Cursor, ...) connects with a super admin's sign-in on the site:
//   1. the client registers itself (RFC 7591, /register) and is handed a
//      signed client_id carrying its redirect URIs
//   2. /authorize sends the browser to the site's /mcp/authorize page with a
//      signed request; a super admin signed in there approves it through the
//      mcpAuthorization callable (index.js), which hands back a code
//   3. /token trades the code and its PKCE verifier for an access token
//      (1 hour) and a refresh token (30 days, renewed while used, at most
//      GRANT_MAX_MS after the approval)
// Nothing is stored: every value is signed (tokens.js). A grant stops
// working once its account is below super_admin, or a super admin revokes
// grants made before a time (mcpAccess/{uid}, /super_admin/mcp).
// Pure: account checks come in as a function, so tests need no Firebase.
import { pkceMatches, sha256, signToken, verifyToken } from './tokens.js'

export const SCOPE = 'read'
export const REQUEST_TTL_MS = 15 * 60 * 1000
export const CODE_TTL_MS = 2 * 60 * 1000
export const ACCESS_TTL_MS = 60 * 60 * 1000
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const GRANT_MAX_MS = 90 * 24 * 60 * 60 * 1000

export const MCP_PATH = '/mcp'
export const AUTHORIZE_PAGE = '/mcp/authorize'
export const AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic']

export function protectedResourceMetadata(base) {
  return {
    resource: `${base}${MCP_PATH}`,
    authorization_servers: [base],
    bearer_methods_supported: ['header'],
    scopes_supported: [SCOPE],
    resource_name: 'CK Tickets（唯讀）'
  }
}

export function authorizationServerMetadata(base) {
  return {
    issuer: base,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/token`,
    registration_endpoint: `${base}/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: AUTH_METHODS,
    scopes_supported: [SCOPE]
  }
}

/* ---------- redirect URIs ---------- */

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

// Where a code may be sent: only the AI tools the council uses. Anyone can
// register a client under any name, so a client sending the code to a site
// of its own could pass for one of these on the approval page and be handed
// everything a super admin can read. A new tool is added here, by its exact
// host or scheme, once someone needs it.
//   https  these hosts alone, not their subdomains
//   http   this computer only (RFC 8252): Claude Code, VS Code
//   other  these apps' own schemes
export const REDIRECT_HOSTS = new Set(['claude.ai', 'claude.com', 'vscode.dev', 'insiders.vscode.dev'])
export const REDIRECT_SCHEMES = new Set(['cursor:', 'vscode:', 'vscode-insiders:'])

// Never a fragment or a password, nor a port on an https host
export function isRedirectUri(value) {
  if (typeof value !== 'string' || !value || value.length > 2000) return false
  let url
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.hash || url.username || url.password) return false
  if (url.protocol === 'https:') return REDIRECT_HOSTS.has(url.hostname) && !url.port
  if (url.protocol === 'http:') return LOOPBACK.has(url.hostname)
  return REDIRECT_SCHEMES.has(url.protocol)
}

// A loopback redirect may use any port (RFC 8252 7.3): native apps take a
// free one each time they sign in
export function redirectMatches(registered, given) {
  if (registered === given) return true
  let a, b
  try {
    a = new URL(registered)
    b = new URL(given)
  } catch {
    return false
  }
  return a.protocol === 'http:' && LOOPBACK.has(a.hostname) && a.hostname === b.hostname &&
    b.protocol === 'http:' && a.pathname === b.pathname && a.search === b.search
}

export function withParams(uri, params) {
  const url = new URL(uri)
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(name, String(value))
  }
  return url.toString()
}

const cleanName = (value) =>
  String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100)

/* ---------- 1. client registration (RFC 7591) ---------- */

const registrationError = (description) => ({
  status: 400,
  body: { error: 'invalid_client_metadata', error_description: description }
})

export function registerClient(body, key, now = Date.now()) {
  const data = body && typeof body === 'object' ? body : {}
  const uris = data.redirect_uris
  if (!Array.isArray(uris) || !uris.length || uris.length > 10) {
    return { status: 400, body: { error: 'invalid_redirect_uri', error_description: 'redirect_uris: 1–10 URIs' } }
  }
  if (!uris.every(isRedirectUri)) {
    return { status: 400, body: { error: 'invalid_redirect_uri', error_description: 'redirect_uris must go to an AI tool this server knows (REDIRECT_HOSTS and REDIRECT_SCHEMES in oauth.js) or to http://localhost, with no fragment' } }
  }
  const method = data.token_endpoint_auth_method || 'none'
  if (!AUTH_METHODS.includes(method)) return registrationError(`token_endpoint_auth_method must be one of ${AUTH_METHODS.join(', ')}`)
  const grantTypes = data.grant_types || ['authorization_code', 'refresh_token']
  if (!Array.isArray(grantTypes) || !grantTypes.includes('authorization_code')) {
    return registrationError('grant_types must include authorization_code')
  }

  const name = cleanName(data.client_name) || '未命名的 AI 工具'
  const clientId = signToken('client', { r: [...new Set(uris)], n: name, m: method, iat: now }, key)
  const response = {
    client_id: clientId,
    client_id_issued_at: Math.floor(now / 1000),
    client_name: name,
    redirect_uris: [...new Set(uris)],
    token_endpoint_auth_method: method,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: SCOPE
  }
  if (method !== 'none') {
    response.client_secret = clientSecretOf(clientId, key)
    response.client_secret_expires_at = 0
  }
  return { status: 201, body: response }
}

// The same client_id always gets the same secret, so it need not be kept
export const clientSecretOf = (clientId, key) => signToken('secret', { c: sha256(clientId) }, key)

export const readClient = (clientId, key) => verifyToken('client', clientId, key)

/* ---------- 2. authorization ---------- */

// The browser's GET /authorize. Returns { redirect } to follow, or
// { status, message } to show when the client or redirect URI cannot be
// trusted (OAuth says never to redirect then).
export function startAuthorization(query, key, siteUrl, now = Date.now()) {
  const q = query || {}
  const client = readClient(q.client_id, key)
  if (!client) return { status: 400, message: '這個 AI 工具的登記無效（client_id），請在工具裡移除這個連線再重新加入' }

  const redirectUri = q.redirect_uri || (client.r.length === 1 ? client.r[0] : '')
  if (!redirectUri || !client.r.some((registered) => redirectMatches(registered, redirectUri))) {
    return { status: 400, message: 'redirect_uri 與這個 AI 工具登記的不同，請在工具裡移除這個連線再重新加入' }
  }
  // a client registered before its address was taken off the list
  if (!isRedirectUri(redirectUri)) {
    return { status: 400, message: '這個 AI 工具要前往的網址不在允許的名單內，無法授權；如果是班聯會要用的工具，請聯繫開發者加入' }
  }

  const fail = (error, description) => ({
    redirect: withParams(redirectUri, { error, error_description: description, state: q.state })
  })
  if (q.response_type !== 'code') return fail('unsupported_response_type', 'response_type must be code')
  if (!q.code_challenge || q.code_challenge_method !== 'S256') {
    return fail('invalid_request', 'PKCE with code_challenge_method S256 is required')
  }
  if (typeof q.code_challenge !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(q.code_challenge)) {
    return fail('invalid_request', 'code_challenge is malformed')
  }
  if (q.state !== undefined && (typeof q.state !== 'string' || q.state.length > 2000)) {
    return fail('invalid_request', 'state is too long')
  }

  const request = signToken('request', {
    c: sha256(q.client_id),
    n: client.n,
    r: redirectUri,
    cc: q.code_challenge,
    s: q.state || '',
    exp: now + REQUEST_TTL_MS
  }, key)
  return { redirect: withParams(`${siteUrl}${AUTHORIZE_PAGE}`, { request }) }
}

export const readRequest = (request, key, now = Date.now()) => verifyToken('request', request, key, now)

// What the site's page shows before the super admin approves
export function describeRequest(payload) {
  const url = new URL(payload.r)
  const target = url.protocol === 'https:' || url.protocol === 'http:' ? url.host : `${url.protocol}//`
  return { clientName: payload.n, redirectTo: target }
}

export function approveRequest(payload, uid, key, now = Date.now()) {
  const code = signToken('code', { sub: uid, c: payload.c, r: payload.r, cc: payload.cc, at: now, exp: now + CODE_TTL_MS }, key)
  return withParams(payload.r, { code, state: payload.s })
}

export function denyRequest(payload) {
  return withParams(payload.r, { error: 'access_denied', error_description: '使用者拒絕授權', state: payload.s })
}

/* ---------- 3. tokens ---------- */

const tokenError = (status, error, description) => ({ status, body: { error, error_description: description } })

// client_id and client_secret from the form, or HTTP Basic
function clientCredentials(params, authorization) {
  const basic = /^Basic\s+(.+)$/i.exec(authorization || '')
  if (basic) {
    const decoded = Buffer.from(basic[1], 'base64').toString('utf8')
    const at = decoded.indexOf(':')
    if (at > 0) {
      return {
        clientId: decodeURIComponent(decoded.slice(0, at)),
        secret: decodeURIComponent(decoded.slice(at + 1))
      }
    }
  }
  return { clientId: params.client_id, secret: params.client_secret }
}

function issueTokens(sub, clientHash, grantedAt, key, now) {
  const access = signToken('access', { sub, c: clientHash, at: grantedAt, exp: now + ACCESS_TTL_MS }, key)
  const refresh = signToken('refresh', {
    sub,
    c: clientHash,
    at: grantedAt,
    iat: now,
    exp: Math.min(now + REFRESH_TTL_MS, grantedAt + GRANT_MAX_MS)
  }, key)
  return {
    status: 200,
    body: {
      access_token: access,
      token_type: 'Bearer',
      expires_in: Math.floor(ACCESS_TTL_MS / 1000),
      refresh_token: refresh,
      scope: SCOPE
    }
  }
}

// POST /token. accountAllowed(uid, grantedAt) says whether the account may
// still read (a super admin or developer, grant not revoked).
export async function exchangeToken(params, authorization, key, { now = Date.now(), accountAllowed }) {
  const p = params && typeof params === 'object' ? params : {}
  const { clientId, secret } = clientCredentials(p, authorization)
  const client = readClient(clientId, key)
  if (!client) return tokenError(401, 'invalid_client', 'unknown client_id')
  if (client.m !== 'none') {
    if (typeof secret !== 'string' || secret !== clientSecretOf(clientId, key)) {
      return tokenError(401, 'invalid_client', 'client authentication failed')
    }
  }
  const clientHash = sha256(clientId)

  if (p.grant_type === 'authorization_code') {
    const code = verifyToken('code', p.code, key, now)
    if (!code || code.c !== clientHash) return tokenError(400, 'invalid_grant', 'the code is invalid or expired')
    if (p.redirect_uri !== undefined && p.redirect_uri !== code.r) {
      return tokenError(400, 'invalid_grant', 'redirect_uri does not match')
    }
    if (!pkceMatches(p.code_verifier, code.cc)) return tokenError(400, 'invalid_grant', 'code_verifier does not match')
    if (!(await accountAllowed(code.sub, code.at))) {
      return tokenError(400, 'invalid_grant', 'this account may no longer use the MCP server')
    }
    return issueTokens(code.sub, clientHash, code.at, key, now)
  }

  if (p.grant_type === 'refresh_token') {
    const refresh = verifyToken('refresh', p.refresh_token, key, now)
    if (!refresh || refresh.c !== clientHash) return tokenError(400, 'invalid_grant', 'the refresh token is invalid or expired')
    if (!(await accountAllowed(refresh.sub, refresh.at))) {
      return tokenError(400, 'invalid_grant', 'this account may no longer use the MCP server')
    }
    return issueTokens(refresh.sub, clientHash, refresh.at, key, now)
  }

  return tokenError(400, 'unsupported_grant_type', 'grant_type must be authorization_code or refresh_token')
}

// The bearer token of an MCP request: { sub, at } or null
export const readAccessToken = (token, key, now = Date.now()) => verifyToken('access', token, key, now)
