import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_ORDER_SCRIPT, orderScriptRuntime, sandboxDocument, toPlain } from '../src/utils/orderScript.js'

const runtime = orderScriptRuntime()

async function runScript(code, orders, { histories = {}, ticketTypes = {} } = {}) {
  const results = []
  const logs = []
  const asked = []
  const outcome = await runtime.run({
    code,
    orders,
    ticketTypes,
    history: async (orderId) => { asked.push(orderId); return histories[orderId] || [] },
    log: (text) => logs.push(text),
    onResult: (index, value) => { results[index] = value }
  })
  return { ...outcome, results, logs, asked }
}

test('each order gets the code; true, a string or false', async () => {
  const orders = [{ id: 'A', paid: true }, { id: 'B', paid: false }, { id: 'C', paid: true }]
  const { error, results } = await runScript(
    "if (order.id === 'C') return 'note for C'\nreturn order.paid", orders)
  assert.equal(error, undefined)
  assert.deepEqual(results, [{ match: true }, { match: false }, { match: true, note: 'note for C' }])
})

test('history() is read only for the orders whose code asks for it', async () => {
  const orders = [{ id: 'A', delivered: true }, { id: 'B', delivered: false }]
  const histories = { B: [{ action: 'delivery', value: false, actorName: '王', overrideReason: '補登' }] }
  const { results, asked } = await runScript(
    'if (order.delivered) return false\nconst events = await history()\nreturn events.length > 0', orders, { histories })
  assert.deepEqual(asked, ['B'])
  assert.deepEqual(results, [{ match: false }, { match: true }])
})

test('the default script runs and notes who reset the pickup', async () => {
  const orders = [
    { id: 'A', delivered: false, items: [{ ticketTypeId: 'early', name: '一售票', quantity: 1 }] },
    { id: 'B', delivered: false, items: [] },
    { id: 'C', delivered: true, items: [] }
  ]
  const histories = {
    A: [
      { action: 'delivery', value: true, actorName: '甲' },
      { action: 'delivery', value: false, actorName: '乙', overrideReason: '誤點' }
    ]
  }
  const { error, results, logs, asked } = await runScript(DEFAULT_ORDER_SCRIPT, orders,
    { histories, ticketTypes: { early: { name: '一售' } } })
  assert.equal(error, undefined)
  assert.deepEqual(results, [{ match: true, note: '乙 重設領票：誤點' }, { match: false }, { match: false }])
  assert.deepEqual(asked.sort(), ['A', 'B'])
  assert.equal(logs.length, 1)
  assert.match(logs[0], /^A \["一售"\] \{ action: "delivery"/)
})

test('a thrown error stops the run with the order and the line', async () => {
  const orders = [{ id: 'A' }, { id: 'B' }]
  const { error } = await runScript("// comment\nif (order.id === 'B') {\n  order.missing.value\n}\nreturn true", orders)
  assert.equal(error.orderId, 'B')
  assert.equal(error.index, 1)
  assert.equal(error.line, 3)
  assert.match(error.message, /^TypeError/)
})

test('a syntax error is reported before any order runs', async () => {
  const { error, results } = await runScript('return (', [{ id: 'A' }])
  assert.equal(error.compile, true)
  assert.match(error.message, /^SyntaxError/)
  assert.deepEqual(results, [])
})

test('console.log prints values readably', () => {
  assert.equal(runtime.formatValue('plain'), 'plain')
  assert.equal(runtime.formatValue({ a: 1, 'b c': ['x', null], d: undefined }), '{ a: 1, "b c": ["x", null], d: undefined }')
  assert.equal(runtime.formatValue(new Date('2026-11-12T06:30:00Z')), '2026/11/12 14:30:00')
  const loop = { name: 'loop' }
  loop.self = loop
  assert.equal(runtime.formatValue(loop), '{ name: "loop", self: [Circular] }')
})

test('toPlain turns Timestamps into Dates and drops what a worker cannot take', () => {
  const when = new Date('2026-11-01T00:00:00Z')
  const timestamp = { seconds: 1, nanoseconds: 0, toDate: () => when }
  const plain = toPlain({
    createdAt: timestamp,
    items: [{ name: 'x', at: timestamp }],
    ref: { path: 'orders/A', firestore: {} },
    fn: () => {},
    nested: { ok: true }
  })
  assert.deepEqual(plain, { createdAt: when, items: [{ name: 'x', at: when }], ref: 'orders/A', nested: { ok: true } })
  assert.ok(plain.createdAt instanceof Date)
})

test('the sandbox document has no network and its script cannot be cut short', () => {
  const html = sandboxDocument()
  assert.match(html, /default-src 'none'/)
  assert.doesNotMatch(html, /connect-src/)
  // only the iframe's own </script> closes it
  assert.equal(html.split('</script>').length, 2)
  assert.ok(!html.includes('allow-same-origin'))
})
