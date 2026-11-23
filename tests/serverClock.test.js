import test from 'node:test'
import assert from 'node:assert/strict'
import { nextOffset, offsetFromSample } from '../src/utils/serverClock.js'

const at = (iso) => Date.parse(iso)

test('a device two hours ahead learns an offset of minus two hours', () => {
  // the server said 11:59:58 (Taipei 03:59:58Z) while the device read 13:59:58.2–.4
  const offset = offsetFromSample({
    sentAt: at('2026-11-23T05:59:58.200Z'),
    receivedAt: at('2026-11-23T05:59:58.400Z'),
    dateHeader: 'Mon, 23 Nov 2026 03:59:58 GMT'
  })
  assert.equal(offset, -2 * 3600 * 1000 + 200)
  // so 12:00 is not reached yet by the server's clock
  assert.ok(at('2026-11-23T05:59:58.300Z') + offset < at('2026-11-23T04:00:00Z'))
})

test('a device clock that is right gives an offset under a second', () => {
  const offset = offsetFromSample({
    sentAt: at('2026-11-23T04:00:00.100Z'),
    receivedAt: at('2026-11-23T04:00:00.180Z'),
    dateHeader: 'Mon, 23 Nov 2026 04:00:00 GMT'
  })
  assert.ok(Math.abs(offset) < 1000)
})

test('a missing or broken Date header gives no offset', () => {
  assert.equal(offsetFromSample({ sentAt: 1, receivedAt: 2, dateHeader: null }), null)
  assert.equal(offsetFromSample({ sentAt: 1, receivedAt: 2, dateHeader: 'nonsense' }), null)
  assert.equal(offsetFromSample({ sentAt: 5, receivedAt: 2, dateHeader: 'Mon, 23 Nov 2026 04:00:00 GMT' }), null)
})

test('samples within a second of the offset in use are noise; bigger changes are taken', () => {
  assert.equal(nextOffset(null, 300), 300)
  assert.equal(nextOffset(300, 900), 300)
  assert.equal(nextOffset(300, -7_200_000), -7_200_000)
  assert.equal(nextOffset(300, null), 300)
  assert.equal(nextOffset(null, null), null)
})
