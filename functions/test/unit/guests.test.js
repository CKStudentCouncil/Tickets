import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  GUEST_ORDER_PREFIX,
  LINK_ID_PATTERN,
  guestOrderOf,
  importCountsOf,
  importSignupId,
  importedFieldsOf,
  newInviteId,
  planSignupImport,
  remainingOf,
  sanitizeClaimInput,
  sanitizeGuestInput,
  sanitizeInviteId,
  sanitizeInviteInput,
  sanitizeLinkId,
  sanitizeSignupEdit,
  sanitizeSignupImport,
  sanitizeSignupInput,
  sanitizeSignupLinkInput,
  sanitizeSignupSend,
  ticketCountOf,
  updatedFieldsOf
} from '../../lib/guests.js'
import { includesGuests } from '../../lib/notifications.js'
import { stockReleaseOf } from '../../lib/orders.js'
import { ORDER_ID_PATTERN, generateOrderId } from '../../lib/orderValidation.js'
import { MAX_SIGNUP_IMPORT_ROWS, SITE_URL, guestRelationText } from '../../lib/constants.js'
import { generateGuestInvitationHTML } from '../../templates/guestInvitation.js'

const REQUEST_ID = 'guest-request-0001'
const GUEST = { name: ' 王大明 ', email: ' Alumni@Example.com ' }

const code = (fn) => {
  try {
    fn()
  } catch (error) {
    return error.code
  }
  return null
}

test('a send keeps the trimmed name and a lower-case email', () => {
  assert.deepEqual(sanitizeGuestInput({ requestId: REQUEST_ID, quantity: 2, ...GUEST, relation: 'ignored' }), {
    requestId: REQUEST_ID,
    quantity: 2,
    guest: { name: '王大明', email: 'alumni@example.com' }
  })
})

test('malformed sends are refused', () => {
  const cases = [
    { ...GUEST, quantity: 1 }, // no requestId
    { requestId: 'short', ...GUEST },
    { requestId: REQUEST_ID, ...GUEST, quantity: 0 },
    { requestId: REQUEST_ID, ...GUEST, quantity: 11 },
    { requestId: REQUEST_ID, ...GUEST, quantity: 1.5 },
    { requestId: REQUEST_ID, ...GUEST, name: '  ' },
    { requestId: REQUEST_ID, ...GUEST, email: 'not-an-email' }
  ]
  cases.forEach((data) => assert.equal(code(() => sanitizeGuestInput(data)), 'invalid-argument', JSON.stringify(data)))
})

test('an invite link takes a request id, a quantity and an optional note', () => {
  assert.deepEqual(sanitizeInviteInput({ requestId: REQUEST_ID, quantity: 3 }), { requestId: REQUEST_ID, quantity: 3, note: '', council: false })
  assert.deepEqual(sanitizeInviteInput({ requestId: REQUEST_ID, quantity: 1, note: ' 給學長 ', council: true }), {
    requestId: REQUEST_ID,
    quantity: 1,
    note: '給學長',
    council: true
  })
  assert.equal(sanitizeInviteInput({ requestId: REQUEST_ID, note: 'x'.repeat(150) }).note.length, 100)
  // only exactly true asks for a council link
  assert.equal(sanitizeInviteInput({ requestId: REQUEST_ID, council: 'yes' }).council, false)
  assert.equal(code(() => sanitizeInviteInput({ requestId: REQUEST_ID, quantity: 11 })), 'invalid-argument')
  assert.equal(code(() => sanitizeInviteInput({ quantity: 1 })), 'invalid-argument')
})

test('invite ids are random, link-safe and checked before any read', () => {
  const id = newInviteId()
  assert.match(id, LINK_ID_PATTERN)
  assert.notEqual(newInviteId(), id)
  assert.equal(sanitizeInviteId({ inviteId: id }), id)
  for (const inviteId of [undefined, '', 'short', '../orders/PR20261026K7Q2MX', `${id}x`]) {
    assert.equal(code(() => sanitizeInviteId({ inviteId })), 'not-found', String(inviteId))
  }
  assert.deepEqual(sanitizeClaimInput({ inviteId: id, name: ' 陳小華 ' }), { inviteId: id, name: '陳小華' })
  assert.equal(code(() => sanitizeClaimInput({ inviteId: id, name: ' ' })), 'invalid-argument')
})

test('a sign-up link takes a request id, a name and each person\'s tickets', () => {
  assert.deepEqual(sanitizeSignupLinkInput({ requestId: REQUEST_ID, title: ' 熱舞社校友 ', quantity: 2 }), {
    requestId: REQUEST_ID,
    title: '熱舞社校友',
    quantity: 2
  })
  assert.equal(sanitizeSignupLinkInput({ requestId: REQUEST_ID, title: 'x'.repeat(80) }).title.length, 50)
  assert.equal(sanitizeSignupLinkInput({ requestId: REQUEST_ID, title: '校友' }).quantity, 1)
  for (const data of [
    { requestId: REQUEST_ID, title: '  ' },
    { requestId: REQUEST_ID },
    { requestId: REQUEST_ID, title: '校友', quantity: 11 },
    { title: '校友' }
  ]) {
    assert.equal(code(() => sanitizeSignupLinkInput(data)), 'invalid-argument', JSON.stringify(data))
  }
})

test('a sign-up keeps the trimmed name and note; its link and uid are checked before any read', () => {
  const linkId = newInviteId()
  assert.equal(sanitizeLinkId({ linkId }), linkId)
  for (const bad of [undefined, '', 'short', '../orders/PR20261026K7Q2MX', `${linkId}x`]) {
    assert.equal(code(() => sanitizeLinkId({ linkId: bad })), 'not-found', String(bad))
  }

  assert.deepEqual(sanitizeSignupInput({ linkId, name: ' 陳小華 ', note: ' 熱舞社 80 屆 ' }), { linkId, name: '陳小華', note: '熱舞社 80 屆' })
  assert.equal(sanitizeSignupInput({ linkId, name: '陳' }).note, '')
  assert.equal(sanitizeSignupInput({ linkId, name: '陳', note: 'x'.repeat(150) }).note.length, 100)
  assert.equal(code(() => sanitizeSignupInput({ linkId, name: ' ' })), 'invalid-argument')

})

test('a send names the sign-up and the version of it the super admin confirmed', () => {
  const linkId = newInviteId()
  const updatedAt = 1_793_000_000_123
  assert.deepEqual(sanitizeSignupSend({ linkId, uid: 'guest-uid', updatedAt }), { linkId, uid: 'guest-uid', updatedAt, allowDuplicate: false })
  // only exactly true sends to an email that already has a 公關票
  assert.equal(sanitizeSignupSend({ linkId, uid: 'guest-uid', updatedAt, allowDuplicate: true }).allowDuplicate, true)
  assert.equal(sanitizeSignupSend({ linkId, uid: 'guest-uid', updatedAt, allowDuplicate: 'yes' }).allowDuplicate, false)

  for (const uid of [undefined, '', 'a/b', '..', 'x'.repeat(129)]) {
    assert.equal(code(() => sanitizeSignupSend({ linkId, uid, updatedAt })), 'not-found', String(uid))
  }
  for (const bad of [undefined, null, 0, -1, 1.5, '1793000000123x', Number.MAX_SAFE_INTEGER + 2]) {
    assert.equal(code(() => sanitizeSignupSend({ linkId, uid: 'guest-uid', updatedAt: bad })), 'invalid-argument', String(bad))
  }
})

test('what an officer may still give out', () => {
  assert.equal(remainingOf({ quota: 10, used: 3 }), 7)
  assert.equal(remainingOf({ quota: 10 }), 10)
  assert.equal(remainingOf({ quota: 2, used: 5 }), 0)
  assert.equal(remainingOf(null), 0)
})

test('a 公關票 is an NT$0 paid order that no stock or allowance counts', () => {
  const order = guestOrderOf({
    guest: { name: '王大明', email: 'alumni@example.com' },
    quantity: 2,
    userId: null,
    invitedByUid: 'officer-uid',
    ticketCode: 'code',
    officer: { email: 'officer@example.com', name: '林幹部' }
  })

  assert.equal(order.complimentary, true)
  assert.equal(order.finalTotal, 0)
  assert.equal(order.paid, true)
  assert.equal(order.delivered, false)
  assert.equal(order.customerEmail, 'alumni@example.com')
  assert.equal(order.officerEmail, 'officer@example.com')
  assert.equal(order.officerName, '林幹部')
  assert.equal(order.inviteId, null)
  assert.equal(ticketCountOf(order), 2)
  assert.deepEqual(order.items.map(({ name, price, quantity }) => ({ name, price, quantity })), [
    { name: '公關票', price: 0, quantity: 2 }
  ])
  // deleting it gives nothing back to the stock or the buyer's allowance
  assert.equal(stockReleaseOf(order), null)
})

test('a ticket a super admin sends names no officer', () => {
  const order = guestOrderOf({ guest: { name: '王', email: 'a@b.co' }, quantity: 1, userId: null, invitedByUid: 'u', ticketCode: 'c' })
  assert.equal(order.officerEmail, null)
  assert.equal(order.officerName, null)
})

test('a ticket sent through a sign-up link names the link, and others carry no such field', () => {
  const base = { guest: { name: '王', email: 'a@b.co' }, quantity: 1, userId: 'guest-uid', invitedByUid: 'u', ticketCode: 'c' }
  const order = guestOrderOf({ ...base, signupLinkId: 'AbCdEfGhIjKlMnOpQrStUvWx', signupId: 'guest-uid' })
  assert.equal(order.signupLinkId, 'AbCdEfGhIjKlMnOpQrStUvWx')
  assert.equal(order.officerEmail, null)
  assert.equal(order.userId, 'guest-uid')
  assert.equal(order.signupId, 'guest-uid')
  assert.equal(Object.hasOwn(guestOrderOf(base), 'signupLinkId'), false)
  assert.equal(Object.hasOwn(guestOrderOf(base), 'signupId'), false)
})

test("an imported reply's ticket names its sign-up, keeps its phone and belongs to no account", () => {
  const order = guestOrderOf({
    guest: { name: '王', email: 'a@b.co', phone: '0912345678' },
    quantity: 1,
    userId: null,
    invitedByUid: 'super-uid',
    ticketCode: 'c',
    signupLinkId: 'AbCdEfGhIjKlMnOpQrStUvWx',
    signupId: importSignupId('a@b.co')
  })
  assert.equal(order.customerPhone, '0912345678')
  assert.equal(order.userId, null)
  assert.equal(order.signupId, importSignupId('a@b.co'))
})

/* ---------- 匯入表單回覆 ---------- */

const reply = (extra = {}) => ({
  line: 2, name: ' 王大明 ', email: ' Alumni@Example.com ', phone: '0912345678', cohort: '77', note: '', attending: true,
  respondedAt: 1_793_000_000_000, ...extra
})

test('an import takes the replies into an imported list, or a new one with a name and tickets each', () => {
  const into = sanitizeSignupImport({ requestId: REQUEST_ID, linkId: 'AbCdEfGhIjKlMnOpQrStUvWx', rows: [reply()], title: 'ignored' })
  assert.equal(into.linkId, 'AbCdEfGhIjKlMnOpQrStUvWx')
  assert.equal(into.title, null)
  assert.equal(into.quantity, null)
  assert.equal(into.dryRun, false)
  assert.deepEqual(into.rows, [{
    line: 2, name: '王大明', email: 'alumni@example.com', phone: '0912345678', cohort: '77', note: '', attending: true, respondedAt: 1_793_000_000_000
  }])

  const fresh = sanitizeSignupImport({ requestId: REQUEST_ID, title: ' 歷屆大學長 ', quantity: 2, rows: [reply()] })
  assert.equal(fresh.linkId, null)
  assert.equal(fresh.title, '歷屆大學長')
  assert.equal(fresh.quantity, 2)
  assert.equal(code(() => sanitizeSignupImport({ requestId: REQUEST_ID, quantity: 2, rows: [reply()] })), 'invalid-argument')
  assert.equal(code(() => sanitizeSignupImport({ requestId: REQUEST_ID, title: 'x', quantity: 11, rows: [reply()] })), 'invalid-argument')

  // a dry run needs no request id, nor yet a new list's name
  const dry = sanitizeSignupImport({ dryRun: true, quantity: 1, rows: [reply()] })
  assert.equal(dry.requestId, null)
  assert.equal(dry.title, null)
  // a real one does
  assert.equal(code(() => sanitizeSignupImport({ linkId: 'AbCdEfGhIjKlMnOpQrStUvWx', rows: [reply()] })), 'invalid-argument')
})

test('an import refuses no rows, too many, a malformed list id and replies without a name or email', () => {
  const base = { requestId: REQUEST_ID, linkId: 'AbCdEfGhIjKlMnOpQrStUvWx' }
  assert.equal(code(() => sanitizeSignupImport({ ...base, rows: [] })), 'invalid-argument')
  assert.equal(code(() => sanitizeSignupImport({ ...base, rows: 'x' })), 'invalid-argument')
  assert.equal(code(() => sanitizeSignupImport({ ...base, rows: Array.from({ length: MAX_SIGNUP_IMPORT_ROWS + 1 }, () => reply()) })), 'invalid-argument')
  assert.doesNotThrow(() => sanitizeSignupImport({ ...base, rows: Array.from({ length: MAX_SIGNUP_IMPORT_ROWS }, () => reply()) }))
  assert.equal(code(() => sanitizeSignupImport({ ...base, linkId: '../x', rows: [reply()] })), 'not-found')

  assert.throws(() => sanitizeSignupImport({ ...base, rows: [reply({ line: 7, name: ' ' })] }), { code: 'invalid-argument', message: '第 7 列沒有姓名' })
  assert.throws(() => sanitizeSignupImport({ ...base, rows: [reply({ line: 7, email: 'nope' })] }), { code: 'invalid-argument', message: '第 7 列的 Email 格式不正確' })

  // the rest is trimmed to size, and what is not an answer is no answer
  const [row] = sanitizeSignupImport({
    ...base, rows: [reply({ line: 'x', phone: '0'.repeat(30), cohort: '7'.repeat(30), note: 'n'.repeat(300), attending: '是', respondedAt: 'soon' })]
  }).rows
  assert.equal(row.line, null)
  assert.equal(row.phone.length, 20)
  assert.equal(row.cohort.length, 10)
  assert.equal(row.note.length, 100)
  assert.equal(row.attending, null)
  assert.equal(row.respondedAt, null)
})

test("an imported reply's sign-up id is its email's: stable, link-safe and never an account's uid", () => {
  const id = importSignupId('alumni@example.com')
  assert.equal(id, importSignupId('alumni@example.com'))
  assert.notEqual(id, importSignupId('other@example.com'))
  assert.match(id, /^form-[A-Za-z0-9_-]{24}$/)
  // sanitizeSignupSend takes it as it takes a uid
  assert.equal(sanitizeSignupSend({ linkId: 'AbCdEfGhIjKlMnOpQrStUvWx', uid: id, updatedAt: 1 }).uid, id)
})

const rowOf = (extra = {}) => ({ line: 2, name: '王大明', email: 'a@example.com', phone: '0912345678', cohort: '77', note: '', attending: true, respondedAt: 1000, ...extra })
const signupOf = (extra = {}) => ({ name: '王大明', email: 'a@example.com', phone: '0912345678', cohort: '77', note: '', attending: true, respondedAt: { toMillis: () => 1000 }, status: 'pending', ...extra })
const existingOf = (...signups) => new Map(signups.map((signup) => [importSignupId(signup.email), signup]))
const actionsOf = (plan) => plan.map(({ action, status }) => [action, status ?? null])

test('new replies are added pending, or rejected when not coming', () => {
  const plan = planSignupImport(new Map(), [rowOf(), rowOf({ email: 'b@example.com', attending: false }), rowOf({ email: 'c@example.com', attending: null })])
  assert.deepEqual(actionsOf(plan), [['add', 'pending'], ['add', 'rejected'], ['add', 'pending']])
  assert.deepEqual(plan.map((entry) => entry.index), [0, 1, 2])
  assert.equal(plan[0].id, importSignupId('a@example.com'))
  assert.deepEqual(importCountsOf(plan), { add: 3, update: 0, same: 0, sent: 0, sentChanged: 0, stale: 0, duplicate: 0, rejected: 1 })
})

test("of one email's replies the latest counts, wherever it is in the sheet", () => {
  const plan = planSignupImport(new Map(), [
    rowOf({ respondedAt: 3000, attending: false }),
    rowOf({ respondedAt: 1000 }),
    rowOf({ respondedAt: 2000 })
  ])
  assert.deepEqual(actionsOf(plan), [['add', 'rejected'], ['duplicate', null], ['duplicate', null]])
  // without times, the later row
  assert.deepEqual(actionsOf(planSignupImport(new Map(), [rowOf({ respondedAt: null }), rowOf({ respondedAt: null, name: '王小明' })])), [
    ['duplicate', null], ['add', 'pending']
  ])
})

test('a reply already in is left alone unless it changed; a changed one is updated', () => {
  assert.deepEqual(actionsOf(planSignupImport(existingOf(signupOf()), [rowOf()])), [['same', 'pending']])
  // a new time alone, the same answers: nothing to do
  assert.deepEqual(actionsOf(planSignupImport(existingOf(signupOf()), [rowOf({ respondedAt: 5000 })])), [['same', 'pending']])

  const changed = rowOf({ phone: '0987654321', respondedAt: 5000 })
  assert.deepEqual(actionsOf(planSignupImport(existingOf(signupOf()), [changed])), [['update', 'pending']])
  // approved as it read before: back to review
  assert.deepEqual(actionsOf(planSignupImport(existingOf(signupOf({ status: 'approved' })), [changed])), [['update', 'pending']])
  // a rejection stands
  assert.deepEqual(actionsOf(planSignupImport(existingOf(signupOf({ status: 'rejected' })), [changed])), [['update', 'rejected']])
  // not coming now, or coming after all
  assert.deepEqual(actionsOf(planSignupImport(existingOf(signupOf({ status: 'approved' })), [rowOf({ attending: false, respondedAt: 5000 })])), [['update', 'rejected']])
  assert.deepEqual(actionsOf(planSignupImport(existingOf(signupOf({ status: 'rejected', attending: false })), [rowOf({ respondedAt: 5000 })])), [['update', 'pending']])
  // a reply missing a field the list has (another form's export) is a change
  assert.deepEqual(actionsOf(planSignupImport(existingOf(signupOf()), [rowOf({ cohort: '' })])), [['update', 'pending']])
})

test('an earlier export changes nothing, and a sent reply is never changed', () => {
  const older = rowOf({ phone: '0987654321', respondedAt: 500 })
  assert.deepEqual(actionsOf(planSignupImport(existingOf(signupOf()), [older])), [['stale', 'pending']])

  const sent = signupOf({ status: 'sent', orderId: 'PR20261026K7Q2MX' })
  assert.deepEqual(actionsOf(planSignupImport(existingOf(sent), [rowOf()])), [['sent', 'sent']])
  assert.deepEqual(actionsOf(planSignupImport(existingOf(sent), [rowOf({ attending: false, respondedAt: 5000 })])), [['sentChanged', 'sent']])
  assert.deepEqual(actionsOf(planSignupImport(existingOf(sent), [rowOf({ attending: false, respondedAt: 500 })])), [['sent', 'sent']])

  const counts = importCountsOf(planSignupImport(existingOf(sent, signupOf({ email: 'b@example.com' })), [
    rowOf({ attending: false, respondedAt: 5000 }), rowOf({ email: 'b@example.com', respondedAt: 500, phone: '0' })
  ]))
  assert.deepEqual(counts, { add: 0, update: 0, same: 0, sent: 0, sentChanged: 1, stale: 1, duplicate: 0, rejected: 0 })
})

test('公關票 order ids are valid order ids', () => {
  assert.match(generateOrderId(GUEST_ORDER_PREFIX, '20261026'), ORDER_ID_PATTERN)
})

test('guests are left out of payment notices only', () => {
  assert.equal(includesGuests('payment'), false)
  assert.equal(includesGuests('both'), false)
  assert.equal(includesGuests('pickup'), true)
  assert.equal(includesGuests('custom'), true)
})

test('the invitation escapes the guest and names the officer who invited them', () => {
  const html = generateGuestInvitationHTML('PR20261026K7Q2MX', {
    customerName: '<b>王</b>',
    officerEmail: 'officer@example.com',
    officerName: '林<i>幹部</i>',
    items: [{ name: '公關票', price: 0, quantity: 2 }]
  })

  assert.ok(html.includes('&lt;b&gt;王&lt;/b&gt;'))
  assert.ok(!html.includes('<b>王</b>'))
  assert.ok(html.includes('林&lt;i&gt;幹部&lt;/i&gt; 誠摯邀請您'))
  assert.ok(html.includes('邀請人'))
  assert.ok(html.includes('2 張'))
  assert.ok(html.includes('cid:qrcode'))
  assert.ok(html.includes(`${SITE_URL}/survey`))
  assert.ok(!html.includes('NT$'))
})

test('an earlier invitation still shows how the guest knew the council', () => {
  const guest = { relation: 'friend', relationDetail: '班聯會 陳同學' }
  const html = generateGuestInvitationHTML('PR20261026K7Q2MX', {
    customerName: '王',
    guest,
    items: [{ name: '公關票', price: 0, quantity: 1 }]
  })

  assert.ok(html.includes(guestRelationText(guest)))
  assert.ok(!html.includes('邀請人'))
})

test("a super admin's corrections outlast later imports; the form's answers are kept apart", () => {
  const before = rowOf({ name: '王大明', email: 'a@example.com', phone: '0912345678', cohort: '77' })
  const imported = importedFieldsOf(before)
  assert.deepEqual(imported.form, { name: '王大明', email: 'a@example.com', phone: '0912345678', cohort: '77', note: '', attending: true })
  assert.equal(imported.respondedAt.toMillis(), 1000)

  // corrected: the email had a typo, the 屆數 was missing a 上
  const corrected = { ...imported, email: 'fixed@example.com', cohort: '77上', status: 'pending' }
  // the form unchanged: nothing to do, and the corrections stay
  assert.deepEqual(actionsOf(planSignupImport(new Map([[importSignupId('a@example.com'), corrected]]), [before])), [['same', 'pending']])

  // the form changed (a new phone): the new answers, but not over a correction
  const after = rowOf({ name: '王大明', email: 'a@example.com', phone: '0987654321', cohort: '77', respondedAt: 5000 })
  assert.deepEqual(actionsOf(planSignupImport(new Map([[importSignupId('a@example.com'), corrected]]), [after])), [['update', 'pending']])
  const fields = updatedFieldsOf(corrected, after)
  assert.equal(fields.email, 'fixed@example.com')
  assert.equal(fields.cohort, '77上')
  assert.equal(fields.phone, '0987654321')
  assert.equal(fields.form.phone, '0987654321')
  assert.equal(fields.form.email, 'a@example.com')
  assert.equal(fields.respondedAt.toMillis(), 5000)
  // nothing corrected: plainly the new answers
  assert.equal(updatedFieldsOf(imported, after).phone, '0987654321')
})

test('a correction names the sign-up as shown, and needs a name and a usable email', () => {
  const base = { linkId: 'AbCdEfGhIjKlMnOpQrStUvWx', uid: importSignupId('a@example.com'), updatedAt: 1 }
  assert.deepEqual(sanitizeSignupEdit({ ...base, name: ' 王大明 ', email: ' Fixed@Example.com ', phone: ' 0912 ', cohort: ' 77上 ', note: 'n'.repeat(300), status: 'sent' }), {
    ...base,
    fields: { name: '王大明', email: 'fixed@example.com', phone: '0912', cohort: '77上', note: 'n'.repeat(100) }
  })
  assert.equal(code(() => sanitizeSignupEdit({ ...base, name: '', email: 'a@b.co' })), 'invalid-argument')
  assert.equal(code(() => sanitizeSignupEdit({ ...base, name: '王', email: 'nope' })), 'invalid-argument')
  assert.equal(code(() => sanitizeSignupEdit({ ...base, updatedAt: undefined, name: '王', email: 'a@b.co' })), 'invalid-argument')
  assert.equal(code(() => sanitizeSignupEdit({ ...base, uid: '../x', name: '王', email: 'a@b.co' })), 'not-found')
})
