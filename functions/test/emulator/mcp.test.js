// MCP 唯讀連線 against the Firestore emulator: the tools read real queries,
// and the HTTP function lets only super admins and developers in, and only
// grants made after their last revocation: `yarn test:emulator` (needs Java).
import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { Timestamp } from 'firebase-admin/firestore'

import { db, isEmulator } from './setup.js'
import { handleMessage } from '../../lib/mcp/rpc.js'
import { accountAllowed, handle } from '../../lib/mcp/index.js'
import { signToken } from '../../lib/mcp/tokens.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')

const KEY = 'test-signing-key-'.padEnd(48, 'x')
process.env.MCP_SIGNING_KEY = KEY

const at = (text) => Timestamp.fromDate(new Date(text))

async function clear() {
  for (const ref of await db.listCollections()) await db.recursiveDelete(ref)
}

const ORDERS = {
  A1: { customerName: '王小明', customerPhone: '0912-345-678', school: '建國中學', paid: true, finalTotal: 1800, createdAt: at('2026-11-05T04:00:00Z'), items: [{ id: 'open', name: '一階票', price: 900, quantity: 2 }] },
  A2: { customerName: '李大華', customerPhone: '0987654321', school: '北一女中', paid: false, finalTotal: 2100, createdAt: at('2026-11-05T17:00:00Z'), items: [{ id: 'open', name: '一階票', price: 900, quantity: 1 }, { id: 'late', name: '二階票', price: 1200, quantity: 1 }] },
  A3: { customerName: '陳小美', customerPhone: '0911111111', school: '建國中學', paid: true, finalTotal: 1200, createdAt: at('2026-11-06T03:00:00Z'), items: [{ id: 'late', name: '二階票', price: 1200, quantity: 1 }] }
}

let nextId = 1
async function call(name, args = {}) {
  const response = await handleMessage({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } }, { db })
  assert.equal(response.result.isError, false, response.result.content[0].text)
  return JSON.parse(response.result.content[0].text)
}

describe('MCP tools', () => {
  before(async () => {
    await clear()
    for (const [id, data] of Object.entries(ORDERS)) await db.doc(`orders/${id}`).set(data)
    await db.doc('orders/A1/history/h1').set({ action: 'payment', at: at('2026-11-05T05:00:00Z') })
    await db.doc('orders/A3/history/h2').set({ action: 'delivery', at: at('2026-11-06T04:00:00Z') })
    await db.doc('settings/ticketTypes').set({ types: [{ id: 'open' }] })
  })

  test('list_collections and get_document see everything, subcollections included', async () => {
    const root = await call('list_collections', { counts: true })
    assert.deepEqual(root.collections.map((c) => [c.id, c.count]), [['orders', 3], ['settings', 1]])
    const doc = await call('get_document', { path: 'orders/A1' })
    assert.equal(doc.data.customerName, '王小明')
    assert.deepEqual(doc.data.createdAt, { $timestamp: '2026-11-05T04:00:00.000Z' })
    assert.deepEqual(doc.subcollections, ['history'])
    assert.equal((await call('get_document', { path: 'orders/none' })).exists, false)
    const some = await call('get_document', { path: 'orders/A1', fields: ['school'] })
    assert.deepEqual(some.data, { school: '建國中學' })
  })

  test('query filters with tagged values, orders, selects and pages to the end', async () => {
    const paid = await call('query', {
      collection: 'orders',
      where: [{ field: 'paid', op: '==', value: true }, { field: 'createdAt', op: '>=', value: { $timestamp: '2026-11-05T00:00:00+08:00' } }],
      order_by: [{ field: 'createdAt', direction: 'desc' }],
      fields: ['customerName']
    })
    assert.deepEqual(paid.docs.map((d) => [d.id, d.data]), [['A3', { customerName: '陳小美' }], ['A1', { customerName: '王小明' }]])

    const either = await call('query', { collection: 'orders', where: { or: [{ field: 'school', op: '==', value: '北一女中' }, { field: 'finalTotal', op: '<', value: 1500 }] } })
    assert.deepEqual(either.docs.map((d) => d.id).sort(), ['A2', 'A3'])

    const seen = []
    let cursor
    do {
      const page = await call('query', { collection: 'orders', order_by: '__name__', limit: 2, ...(cursor ? { start_after: cursor } : {}) })
      seen.push(...page.docs.map((d) => d.id))
      cursor = page.next_cursor
    } while (cursor)
    assert.deepEqual(seen, ['A1', 'A2', 'A3'])

    const histories = await call('query', { collection: 'history', collection_group: true })
    assert.deepEqual(histories.docs.map((d) => d.path).sort(), ['orders/A1/history/h1', 'orders/A3/history/h2'])
  })

  test('aggregate counts and sums on the server', async () => {
    const all = await call('aggregate', { collection: 'orders', sum: ['finalTotal'], avg: ['finalTotal'] })
    assert.deepEqual(all, { count: 3, sum: { finalTotal: 5100 }, avg: { finalTotal: 1700 } })
    assert.equal((await call('aggregate', { collection: 'orders', where: { field: 'paid', op: '==', value: false } })).count, 1)
  })

  test('group_by unwinds items and buckets days in Taiwan time', async () => {
    const byType = await call('group_by', { collection: 'orders', unwind: 'items', group_by: ['items.name'], sum: ['items.quantity'] })
    assert.equal(byType.docs_read, 3)
    assert.deepEqual(byType.groups, [
      { group: { 'items.name': '一階票' }, count: 2, sum: { 'items.quantity': 3 } },
      { group: { 'items.name': '二階票' }, count: 2, sum: { 'items.quantity': 2 } }
    ])
    const byDay = await call('group_by', { collection: 'orders', time_bucket: { field: 'createdAt', unit: 'day' }, sum: ['finalTotal'], sort: 'group' })
    // A2 at 17:00 UTC is 01:00 on the 6th in Taipei
    assert.deepEqual(byDay.groups.map((g) => [g.group['createdAt(day)'], g.count, g.sum.finalTotal]), [['2026-11-05', 1, 1800], ['2026-11-06', 2, 3300]])
  })

  test('scan finds parts of names and phones however they are typed', async () => {
    assert.deepEqual((await call('scan', { collection: 'orders', text: '小' })).docs.map((d) => d.id), ['A1', 'A3'])
    const phone = await call('scan', { collection: 'orders', text: '0912345678', in_fields: ['customerPhone'], fields: ['customerName'] })
    assert.deepEqual(phone.docs, [{ path: 'orders/A1', id: 'A1', data: { customerName: '王小明' } }])
    assert.equal((await call('scan', { collection: 'orders', text: '小', limit: 1 })).matched, 1)
  })
})

/* ---------- who gets in ---------- */

function fakeRes() {
  const res = {
    statusCode: 200, headers: {}, body: undefined, ended: false,
    set(name, value) { this.headers[name.toLowerCase()] = value; return this },
    status(code) { this.statusCode = code; return this },
    type() { return this },
    json(body) { this.body = body; this.ended = true; return this },
    send(body) { this.body = body; this.ended = true; return this },
    end() { this.ended = true; return this },
    redirect(code, url) { this.statusCode = code; this.headers.location = url; this.ended = true },
    headersSent: false
  }
  return res
}

const fakeReq = ({ method = 'POST', path = '/mcp', headers = {}, body, query = {} }) => ({
  method, path, body, query,
  get: (name) => ({ host: 'mcp-test.a.run.app', ...headers })[name.toLowerCase()]
})

const accessFor = (uid, grantedAt = Date.now()) =>
  signToken('access', { sub: uid, c: 'client', at: grantedAt, exp: Date.now() + 60_000 }, KEY)

describe('MCP access', () => {
  before(async () => {
    await clear()
    await db.doc('users/super').set({ role: 'super_admin' })
    await db.doc('users/dev').set({ role: 'developer' })
    await db.doc('users/admin').set({ role: 'admin' })
  })

  test('only super admins and developers, with grants after their last revocation', async () => {
    const now = Date.now()
    assert.equal(await accountAllowed('super', now), true)
    assert.equal(await accountAllowed('dev', now), true)
    assert.equal(await accountAllowed('admin', now), false)
    assert.equal(await accountAllowed('nobody', now), false)

    await db.doc('mcpAccess/super').set({ revokedBefore: Timestamp.fromMillis(now), revokedByUid: 'super' })
    assert.equal(await accountAllowed('super', now - 1), false)
    assert.equal(await accountAllowed('super', now + 1), true)
  })

  test('the endpoint asks for OAuth without a token and answers with one', async () => {
    const none = fakeRes()
    await handle(fakeReq({ body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }), none)
    assert.equal(none.statusCode, 401)
    assert.match(none.headers['www-authenticate'], /resource_metadata="https:\/\/mcp-test\.a\.run\.app\/\.well-known\/oauth-protected-resource\/mcp"/)

    const demoted = fakeRes()
    await handle(fakeReq({ headers: { authorization: `Bearer ${accessFor('admin')}` }, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }), demoted)
    assert.equal(demoted.statusCode, 401)

    const ok = fakeRes()
    await handle(fakeReq({ headers: { authorization: `Bearer ${accessFor('dev')}` }, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }), ok)
    assert.equal(ok.statusCode, 200)
    assert.ok(ok.body.result.tools.some((tool) => tool.name === 'query'))

    const meta = fakeRes()
    await handle(fakeReq({ method: 'GET', path: '/.well-known/oauth-authorization-server' }), meta)
    assert.equal(meta.body.token_endpoint, 'https://mcp-test.a.run.app/token')
  })
})
