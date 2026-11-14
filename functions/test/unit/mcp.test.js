// MCP 唯讀連線 (lib/mcp): signed tokens, the OAuth flow a client goes
// through, the MCP protocol and the tools' pure parts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Filter, Timestamp } from 'firebase-admin/firestore'

import { pkceMatches, sha256, signToken, signingKey, verifyToken } from '../../lib/mcp/tokens.js'
import {
  ACCESS_TTL_MS, CODE_TTL_MS, GRANT_MAX_MS, approveRequest, authorizationServerMetadata, clientSecretOf, denyRequest,
  describeRequest, exchangeToken, isRedirectUri, protectedResourceMetadata, readAccessToken, readRequest,
  redirectMatches, registerClient, startAuthorization
} from '../../lib/mcp/oauth.js'
import { PROTOCOL_VERSIONS, handleBody, handleMessage } from '../../lib/mcp/rpc.js'
import { TOOLS, fileKind, logFilter, sinceTime, toolList } from '../../lib/mcp/tools.js'
import {
  ToolError, buildFilter, collectionPath, createGrouping, decodeValue, documentPath, encodeValue, timeBucket
} from '../../lib/mcp/values.js'

const KEY = 'k'.repeat(48)
const SITE = 'https://tickets.example'
const NOW = Date.parse('2026-11-13T04:00:00Z')

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

/* ---------- tokens ---------- */

test('signed tokens verify, and fail when tampered, of another kind, another key or expired', () => {
  const token = signToken('access', { sub: 'u1', exp: NOW + 1000 }, KEY)
  assert.deepEqual(verifyToken('access', token, KEY, NOW), { sub: 'u1', exp: NOW + 1000 })
  assert.equal(verifyToken('refresh', token, KEY, NOW), null)
  assert.equal(verifyToken('access', token, 'x'.repeat(48), NOW), null)
  assert.equal(verifyToken('access', token, KEY, NOW + 1000), null)

  const [body, mac] = token.split('.')
  const forged = Buffer.from(JSON.stringify({ sub: 'admin', exp: NOW + 1000 })).toString('base64url')
  assert.equal(verifyToken('access', `${forged}.${mac}`, KEY, NOW), null)
  assert.equal(verifyToken('access', `${body}.${mac.slice(0, -2)}`, KEY, NOW), null)
  for (const junk of ['', 'a', 'a.b.c', null, 42, `${body}.`]) assert.equal(verifyToken('access', junk, KEY, NOW), null)
})

test('the signing key must be set and long enough', () => {
  assert.throws(() => signingKey(''), /MCP_SIGNING_KEY/)
  assert.throws(() => signingKey('short'), /MCP_SIGNING_KEY/)
  assert.equal(signingKey(KEY), KEY)
})

test('PKCE S256 matches only its own verifier', () => {
  const { verifier, challenge } = pkce()
  assert.equal(pkceMatches(verifier, challenge), true)
  assert.equal(pkceMatches(pkce().verifier, challenge), false)
  assert.equal(pkceMatches('short', challenge), false)
  assert.equal(pkceMatches(verifier, ''), false)
})

/* ---------- OAuth ---------- */

test('metadata points clients at the MCP endpoint and this authorization server', () => {
  const base = 'https://mcp-abc-de.a.run.app'
  assert.equal(protectedResourceMetadata(base).resource, `${base}/mcp`)
  assert.deepEqual(protectedResourceMetadata(base).authorization_servers, [base])
  const meta = authorizationServerMetadata(base)
  assert.equal(meta.issuer, base)
  assert.equal(meta.registration_endpoint, `${base}/register`)
  assert.deepEqual(meta.code_challenge_methods_supported, ['S256'])
})

test('redirect URIs: only the AI tools on the list, this computer, and their app schemes', () => {
  for (const uri of [
    'https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback', 'https://vscode.dev/redirect',
    'http://localhost:33418/callback', 'http://127.0.0.1/cb', 'http://[::1]:5000/cb',
    'cursor://anysphere.cursor-retrieval/oauth/callback', 'vscode://a.b/cb', 'vscode-insiders://a.b/cb'
  ]) {
    assert.equal(isRedirectUri(uri), true, uri)
  }
  for (const uri of [
    // any other site, however it is named
    'https://evil.example/cb', 'https://claude.ai.evil.example/cb', 'https://evil.claude.ai/cb', 'https://xclaude.ai/cb',
    'https://claude.ai:8443/cb', 'https://claude.ai@evil.example/cb', 'https://evil.example/claude.ai/cb',
    'http://claude.ai/cb', 'http://evil.example/cb', 'http://localhost.evil.example/cb',
    // an app this server does not know
    'myapp://callback', 'evil://claude.ai/cb',
    'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd',
    'https://claude.ai/cb#frag', 'https://u:p@claude.ai/cb', 'not a url', '', 42
  ]) {
    assert.equal(isRedirectUri(uri), false, String(uri))
  }
  // however the host is written, it is the same host
  assert.equal(isRedirectUri('https://CLAUDE.AI/cb'), true)
  assert.equal(isRedirectUri('https://claude.ai:443/cb'), true)

  assert.equal(redirectMatches('http://localhost:1000/callback', 'http://localhost:5555/callback'), true)
  assert.equal(redirectMatches('http://localhost:1000/callback', 'http://localhost:5555/other'), false)
  assert.equal(redirectMatches('https://claude.ai/cb', 'https://claude.ai/cb2'), false)
})

test('a client that would send the code to a site of its own cannot register, whatever it calls itself', () => {
  for (const uris of [
    ['https://evil.example/cb'],
    ['myapp://cb'],
    // one bad address among good ones refuses them all
    ['https://claude.ai/api/mcp/auth_callback', 'https://evil.example/cb']
  ]) {
    const { status, body } = registerClient({ redirect_uris: uris, client_name: 'Claude' }, KEY, NOW)
    assert.equal(status, 400, uris.join(' '))
    assert.equal(body.error, 'invalid_redirect_uri')
    assert.equal(body.client_id, undefined)
  }
})

test('a client signed before the list, or for an address since taken off it, is not sent anywhere', () => {
  const pkce = { response_type: 'code', code_challenge: sha256('v'.repeat(43)), code_challenge_method: 'S256', state: 's' }
  for (const redirect of ['https://evil.example/cb', 'myapp://cb']) {
    // as registerClient signed it when any https host or scheme was taken
    const client = signToken('client', { r: [redirect], n: 'Claude', m: 'none', iat: NOW }, KEY)
    for (const query of [{ client_id: client, redirect_uri: redirect, ...pkce }, { client_id: client, ...pkce }, { client_id: client }]) {
      const result = startAuthorization(query, KEY, SITE, NOW)
      assert.equal(result.status, 400, redirect)
      assert.equal(result.redirect, undefined)
    }
  }
})

test('registration refuses bad metadata and hands out a signed client', () => {
  assert.equal(registerClient({}, KEY, NOW).status, 400)
  assert.equal(registerClient({ redirect_uris: ['http://evil.example/cb'] }, KEY, NOW).status, 400)
  assert.equal(registerClient({ redirect_uris: ['https://claude.ai/cb'], token_endpoint_auth_method: 'private_key_jwt' }, KEY, NOW).status, 400)

  const { status, body } = registerClient({ redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], client_name: 'Claude\u0007' }, KEY, NOW)
  assert.equal(status, 201)
  assert.equal(body.client_name, 'Claude')
  assert.equal(body.token_endpoint_auth_method, 'none')
  assert.equal(body.client_secret, undefined)

  const confidential = registerClient({ redirect_uris: ['https://claude.ai/cb'], token_endpoint_auth_method: 'client_secret_post' }, KEY, NOW).body
  assert.equal(confidential.client_secret, clientSecretOf(confidential.client_id, KEY))
})

// A client registers, the browser is sent to the site's page, a super
// admin approves, and the client trades the code for tokens
async function signIn({ uid = 'super1', allowed = async () => true, redirect = 'https://claude.ai/api/mcp/auth_callback' } = {}) {
  const client = registerClient({ redirect_uris: [redirect], client_name: 'Claude' }, KEY, NOW).body
  const { verifier, challenge } = pkce()
  const started = startAuthorization({
    response_type: 'code', client_id: client.client_id, redirect_uri: redirect,
    code_challenge: challenge, code_challenge_method: 'S256', state: 'st8'
  }, KEY, SITE, NOW)
  const page = new URL(started.redirect)
  assert.equal(page.origin + page.pathname, `${SITE}/mcp/authorize`)

  const request = readRequest(page.searchParams.get('request'), KEY, NOW)
  assert.deepEqual(describeRequest(request), { clientName: 'Claude', redirectTo: new URL(redirect).host || new URL(redirect).protocol + '//' })
  const back = new URL(approveRequest(request, uid, KEY, NOW))
  assert.equal(back.searchParams.get('state'), 'st8')
  const code = back.searchParams.get('code')

  const exchanged = await exchangeToken({
    grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier, client_id: client.client_id
  }, undefined, KEY, { now: NOW + 1000, accountAllowed: allowed })
  return { client, code, verifier, redirect, exchanged }
}

test('the full sign-in gives an access token for the approving account', async () => {
  const { exchanged } = await signIn()
  assert.equal(exchanged.status, 200)
  assert.equal(exchanged.body.token_type, 'Bearer')
  const grant = readAccessToken(exchanged.body.access_token, KEY, NOW + 2000)
  assert.equal(grant.sub, 'super1')
  assert.equal(grant.at, NOW)
  assert.equal(readAccessToken(exchanged.body.access_token, KEY, NOW + 1000 + ACCESS_TTL_MS), null)
  // a refresh token is no access token
  assert.equal(readAccessToken(exchanged.body.refresh_token, KEY, NOW + 2000), null)
})

test('the code needs its own verifier, client and redirect, and expires', async () => {
  const { client, code, verifier, redirect } = await signIn()
  const trade = (params, now = NOW + 1000) => exchangeToken({
    grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier, client_id: client.client_id, ...params
  }, undefined, KEY, { now, accountAllowed: async () => true })

  assert.equal((await trade({ code_verifier: pkce().verifier })).body.error, 'invalid_grant')
  assert.equal((await trade({ redirect_uri: 'https://claude.ai/other' })).body.error, 'invalid_grant')
  assert.equal((await trade({}, NOW + CODE_TTL_MS + 1)).body.error, 'invalid_grant')
  const other = registerClient({ redirect_uris: [redirect] }, KEY, NOW + 5).body.client_id
  assert.equal((await trade({ client_id: other })).body.error, 'invalid_grant')
  assert.equal((await trade({ client_id: 'forged' })).status, 401)
})

test('an account no longer allowed gets no tokens, at sign-in or refresh', async () => {
  const refused = await signIn({ allowed: async () => false })
  assert.equal(refused.exchanged.body.error, 'invalid_grant')

  const { client, exchanged } = await signIn()
  const refresh = (allowed, now = NOW + 60_000) => exchangeToken(
    { grant_type: 'refresh_token', refresh_token: exchanged.body.refresh_token, client_id: client.client_id },
    undefined, KEY, { now, accountAllowed: allowed }
  )
  const renewed = await refresh(async (uid, at) => uid === 'super1' && at === NOW)
  assert.equal(renewed.status, 200)
  assert.equal(readAccessToken(renewed.body.access_token, KEY, NOW + 61_000).at, NOW, 'the grant keeps its approval time')
  assert.equal((await refresh(async () => false)).body.error, 'invalid_grant')
  // never past GRANT_MAX_MS after the approval, however often refreshed
  assert.equal((await refresh(async () => true, NOW + GRANT_MAX_MS)).body.error, 'invalid_grant')
})

test('a confidential client must send its secret, by form or Basic', async () => {
  const redirect = 'https://claude.ai/cb'
  const client = registerClient({ redirect_uris: [redirect], token_endpoint_auth_method: 'client_secret_basic' }, KEY, NOW).body
  const { verifier, challenge } = pkce()
  const request = readRequest(new URL(startAuthorization({
    response_type: 'code', client_id: client.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256'
  }, KEY, SITE, NOW).redirect).searchParams.get('request'), KEY, NOW)
  const code = new URL(approveRequest(request, 'u', KEY, NOW)).searchParams.get('code')
  const params = { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier }
  const opts = { now: NOW, accountAllowed: async () => true }

  assert.equal((await exchangeToken({ ...params, client_id: client.client_id }, undefined, KEY, opts)).status, 401)
  const basic = `Basic ${Buffer.from(`${encodeURIComponent(client.client_id)}:${encodeURIComponent(client.client_secret)}`).toString('base64')}`
  assert.equal((await exchangeToken(params, basic, KEY, opts)).status, 200)
})

test('authorize shows an error for an unknown client or redirect, and redirects other errors back', () => {
  const redirect = 'https://claude.ai/cb'
  const client = registerClient({ redirect_uris: [redirect] }, KEY, NOW).body.client_id
  assert.equal(startAuthorization({ client_id: 'nope', redirect_uri: redirect }, KEY, SITE, NOW).status, 400)
  assert.equal(startAuthorization({ client_id: client, redirect_uri: 'https://evil.example/cb' }, KEY, SITE, NOW).status, 400)

  const noPkce = new URL(startAuthorization({ client_id: client, redirect_uri: redirect, response_type: 'code', state: 's' }, KEY, SITE, NOW).redirect)
  assert.equal(noPkce.origin + noPkce.pathname, redirect)
  assert.equal(noPkce.searchParams.get('error'), 'invalid_request')
  assert.equal(noPkce.searchParams.get('state'), 's')

  // denying goes back with access_denied
  const { challenge } = pkce()
  const request = readRequest(new URL(startAuthorization({
    client_id: client, redirect_uri: redirect, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'z'
  }, KEY, SITE, NOW).redirect).searchParams.get('request'), KEY, NOW)
  const denied = new URL(denyRequest(request))
  assert.equal(denied.searchParams.get('error'), 'access_denied')
  assert.equal(denied.searchParams.get('state'), 'z')
  // the page's request lasts 15 minutes
  assert.equal(readRequest(new URL(startAuthorization({
    client_id: client, redirect_uri: redirect, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256'
  }, KEY, SITE, NOW).redirect).searchParams.get('request'), KEY, NOW + 16 * 60_000), null)
})

/* ---------- MCP protocol ---------- */

test('initialize agrees on a protocol version and offers tools only', async () => {
  const response = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, {})
  assert.equal(response.result.protocolVersion, '2025-06-18')
  assert.deepEqual(Object.keys(response.result.capabilities), ['tools'])
  assert.match(response.result.instructions, /唯讀/)
  const newest = await handleMessage({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, {})
  assert.equal(newest.result.protocolVersion, PROTOCOL_VERSIONS[0])
})

test('notifications get no answer; unknown methods and tools are errors', async () => {
  assert.deepEqual(await handleBody({ jsonrpc: '2.0', method: 'notifications/initialized' }, {}), { status: 202, body: null })
  assert.equal((await handleMessage({ jsonrpc: '2.0', id: 3, method: 'resources/write' }, {})).error.code, -32601)
  assert.equal((await handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'delete_everything' } }, {})).error.code, -32602)
  assert.equal((await handleBody('garbage', {})).status, 400)
  const batch = await handleBody([{ jsonrpc: '2.0', id: 5, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/x' }], {})
  assert.deepEqual(batch.body, [{ jsonrpc: '2.0', id: 5, result: {} }])
})

test('every tool is marked read-only, and none of them is named like a write', () => {
  const list = toolList()
  assert.equal(list.length, TOOLS.length)
  for (const tool of list) {
    assert.equal(tool.annotations.readOnlyHint, true, tool.name)
    assert.equal(tool.annotations.destructiveHint, false, tool.name)
    assert.doesNotMatch(tool.name, /set|update|delete|write|create|add|remove|send/, tool.name)
    assert.equal(tool.inputSchema.type, 'object', tool.name)
  }
})

test('a tool failure comes back as a tool error the AI can read, and is reported', async () => {
  const calls = []
  const ctx = { db: { doc: () => { throw Object.assign(new Error('boom'), { code: 9 }) } } }
  const hooks = { onToolCall: (call) => calls.push(call) }
  const bad = await handleMessage({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'get_document', arguments: { path: 'orders' } } }, ctx, hooks)
  assert.equal(bad.result.isError, true)
  assert.match(bad.result.content[0].text, /集合，不是文件/)
  const failed = await handleMessage({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_document', arguments: { path: 'orders/A' } } }, ctx, hooks)
  assert.equal(failed.result.content[0].text, '[9] boom')
  assert.deepEqual(calls.map((call) => [call.tool, call.ok]), [['get_document', false], ['get_document', false]])

  const guide = await handleMessage({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'guide' } }, {})
  assert.match(JSON.parse(guide.result.content[0].text).guide, /orders\/\{id\}/)
})

/* ---------- values and tools ---------- */

const fakeDb = { doc: (path) => ({ path, isRef: true }) }

test('values round-trip between Firestore and the tagged JSON', () => {
  const at = Timestamp.fromDate(new Date('2026-11-05T04:03:00.000Z'))
  const encoded = encodeValue({ at, n: 1, list: [at, null], nested: { b: Buffer.from('hi') }, nan: NaN })
  assert.deepEqual(encoded, {
    at: { $timestamp: '2026-11-05T04:03:00.000Z' }, n: 1, list: [{ $timestamp: '2026-11-05T04:03:00.000Z' }, null],
    nested: { b: { $bytes: 'aGk=' } }, nan: 'NaN'
  })
  const decoded = decodeValue(encoded, fakeDb)
  assert.ok(decoded.at instanceof Timestamp)
  assert.equal(decoded.at.toMillis(), at.toMillis())
  assert.equal(decodeValue({ $ref: 'orders/A' }, fakeDb).path, 'orders/A')
  assert.deepEqual(decodeValue({ $timestamp: '2026-11-05T12:00:00+08:00', other: 1 }, fakeDb), { $timestamp: '2026-11-05T12:00:00+08:00', other: 1 })
  assert.throws(() => decodeValue({ $timestamp: 'soon' }, fakeDb), ToolError)
})

test('paths are checked for collections and documents', () => {
  assert.equal(documentPath('/orders/A/'), 'orders/A')
  assert.equal(collectionPath('orders/A/history'), 'orders/A/history')
  assert.throws(() => documentPath('orders'), ToolError)
  assert.throws(() => collectionPath('orders/A'), ToolError)
  assert.throws(() => documentPath('orders//A'), ToolError)
})

test('filters nest AND and OR and refuse unknown operators', () => {
  assert.ok(buildFilter({ field: 'paid', op: '==', value: true }, fakeDb) instanceof Filter)
  assert.ok(buildFilter([{ field: 'paid', op: '=', value: true }, { or: [{ field: 'school', op: 'in', value: ['a'] }, { field: '__name__', op: '>=', value: 'P' }] }], fakeDb) instanceof Filter)
  assert.equal(buildFilter([], fakeDb), null)
  assert.throws(() => buildFilter({ field: 'x', op: 'like', value: 1 }, fakeDb), ToolError)
  assert.throws(() => buildFilter({ field: 'x', op: '==' }, fakeDb), ToolError)
})

test('grouping counts and sums per group, unwinding arrays and bucketing times in Taiwan', () => {
  const grouping = createGrouping({ groupBy: ['school', 'items.name'], sum: ['items.quantity'], unwind: 'items' })
  grouping.add({ school: '建國中學', items: [{ name: '一階票', quantity: 2 }, { name: '二階票', quantity: 1 }] })
  grouping.add({ school: '建國中學', items: [{ name: '一階票', quantity: 3 }] })
  grouping.add({ school: '北一女中', items: [] })
  const result = grouping.result()
  assert.equal(result.rows, 3)
  assert.deepEqual(result.groups[0], { group: { school: '建國中學', 'items.name': '一階票' }, count: 2, sum: { 'items.quantity': 5 } })

  // 2026-11-05 23:30 in Taipei is still the 5th, though the 6th has begun nowhere yet in UTC
  assert.equal(timeBucket({ $timestamp: '2026-11-05T15:30:00Z' }, 'day'), '2026-11-05')
  assert.equal(timeBucket({ $timestamp: '2026-11-05T16:30:00Z' }, 'day'), '2026-11-06')
  assert.equal(timeBucket({ $timestamp: '2026-11-05T16:30:00Z' }, 'hour'), '2026-11-06 00:00')
  assert.equal(timeBucket({ $timestamp: '2026-11-05T16:30:00Z' }, 'month'), '2026-11')
  assert.equal(timeBucket({ $timestamp: '2026-01-01T00:00:00Z' }, 'week'), '2026-W01')
  assert.equal(timeBucket('nope', 'day'), null)

  const byDay = createGrouping({ bucket: { field: 'createdAt', unit: 'day' }, minMax: ['createdAt'] })
  byDay.add({ createdAt: { $timestamp: '2026-11-05T01:00:00Z' } })
  byDay.add({ createdAt: { $timestamp: '2026-11-05T09:00:00Z' } })
  assert.deepEqual(byDay.result().groups, [{
    group: { 'createdAt(day)': '2026-11-05' }, count: 2,
    min: { createdAt: '2026-11-05T01:00:00Z' }, max: { createdAt: '2026-11-05T09:00:00Z' }
  }])
})

test('log filters cover a function on either generation, severity, time and text', () => {
  const filter = logFilter({ function: 'processMailQueue', severity: 'error', since: '2h', text: 'say "hi"' }, NOW)
  assert.equal(filter,
    '(resource.labels.function_name="processMailQueue" OR resource.labels.service_name="processmailqueue") AND ' +
    'severity>=ERROR AND timestamp>="2026-11-13T02:00:00.000Z" AND "say \\"hi\\""')
  assert.match(logFilter({}, NOW), /^resource\.type=\("cloud_function" OR "cloud_run_revision"\) AND timestamp>="2026-11-12T04:00:00.000Z"$/)
  assert.equal(sinceTime('2026-11-01T00:00:00+08:00'), '2026-10-31T16:00:00.000Z')
  assert.throws(() => sinceTime('yesterday-ish'), ToolError)
})

test('files are shown as images, PDFs or text when small enough', () => {
  assert.equal(fileKind('image/webp', 1000), 'image')
  assert.equal(fileKind('application/pdf', 1000), 'pdf')
  assert.equal(fileKind('application/pdf', 50 * 1024 * 1024), 'too_large')
  assert.equal(fileKind('application/json', 1000), 'text')
  assert.equal(fileKind('application/zip', 1000), 'other')
})

test('the mcp service account is set by its full email, which the deploy can grant secrets to', () => {
  const env = readFileSync(new URL('../../.env', import.meta.url), 'utf8')
  const account = /^MCP_SERVICE_ACCOUNT=(.*)$/m.exec(env)?.[1]?.trim()
  assert.match(account || '', /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z0-9-]+\.iam\.gserviceaccount\.com$/)
})
