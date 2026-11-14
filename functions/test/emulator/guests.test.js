// Runs the 公關票 callables (functions/lib/guests.js) against the Firestore
// emulator: `yarn test:emulator` (needs Java).
import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { HOUR, PROJECT_ID, db, fft, functions, isEmulator } from './setup.js'
import { getTaiwanYear } from '../../lib/time.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')

const callSend = fft.wrap(functions.sendGuestInvitation)
const callOfficerSend = fft.wrap(functions.sendOfficerTicket)
const callCreateInvite = fft.wrap(functions.createOfficerInvite)
const callRevokeInvite = fft.wrap(functions.revokeOfficerInvite)
const callClaimInvite = fft.wrap(functions.claimOfficerInvite)
const callRelease = fft.wrap(functions.releaseOfficerQuota)
const callPrepare = fft.wrap(functions.prepareOrderNotification)
const callCreateSignupLink = fft.wrap(functions.createGuestSignupLink)
const callSignUp = fft.wrap(functions.submitGuestSignup)
const callSendSignup = fft.wrap(functions.sendGuestSignupTicket)
const callReopen = fft.wrap(functions.reopenGuestSignup)
const callImport = fft.wrap(functions.importGuestSignups)
const callEditSignup = fft.wrap(functions.updateImportedSignup)

const SUPER = { uid: 'super-uid', email: 'super@example.com' }
const ADMIN = { uid: 'admin-uid', email: 'admin@example.com' }
const OFFICER = { uid: 'officer-uid', email: 'Officer@Example.com' }
const OTHER_OFFICER = { uid: 'officer2-uid', email: 'officer2@example.com' }
const GUEST = { uid: 'guest-uid', email: 'Guest@Example.com' }
const STRANGER = { uid: 'stranger-uid', email: 'stranger@example.com' }
const as = ({ uid, email }, verified = true) => ({ auth: { uid, token: { email, email_verified: verified } } })

let requestCount = 0
const nextRequestId = () => `guest-request-${String(++requestCount).padStart(8, '0')}`
const send = (extra = {}) => ({
  requestId: nextRequestId(),
  name: '王大明',
  email: 'Alumni@Example.com',
  quantity: 1,
  ...extra
})
const invite = (quantity = 1, extra = {}) => ({ requestId: nextRequestId(), quantity, ...extra })

const orderOf = async (id) => (await db.doc(`orders/${id}`).get()).data()
const officerOf = async (email = 'officer@example.com') => (await db.doc(`officers/${email}`).get()).data()
const inviteOf = async (id) => (await db.doc(`officerInvites/${id}`).get()).data()
const noteOf = async (id) => (await db.doc(`officerInviteNotes/${id}`).get()).data()

// what deleting an order does: the trigger (releaseOfficerQuota unless
// named) gets the deleted snapshot
async function deleteOrder(id, trigger = callRelease) {
  const snap = await db.doc(`orders/${id}`).get()
  await db.doc(`orders/${id}`).delete()
  return () => trigger(snap, { params: { orderId: id } })
}

after(() => fft.cleanup())

beforeEach(async () => {
  const response = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  assert.ok(response.ok)
  const batch = db.batch()
  batch.set(db.doc(`users/${SUPER.uid}`), { email: SUPER.email, role: 'super_admin' })
  batch.set(db.doc(`users/${ADMIN.uid}`), { email: ADMIN.email, role: 'admin' })
  batch.set(db.doc('settings/shop'), { openAt: new Date(Date.now() - HOUR) })
  batch.set(db.doc('officers/officer@example.com'), { email: 'officer@example.com', name: '林幹部', quota: 5, used: 0, createdAt: new Date() })
  batch.set(db.doc('officers/officer2@example.com'), { email: 'officer2@example.com', name: '張幹部', quota: 5, used: 0, createdAt: new Date() })
  await batch.commit()
})

describe('sendGuestInvitation (super admins, outside any quota)', () => {
  test('creates an NT$0 公關票 order for the guest, touching no stock', async () => {
    const { id } = await callSend(send({ quantity: 2 }), as(SUPER))

    assert.match(id, /^PR\d{8}/)
    const order = await orderOf(id)
    assert.equal(order.complimentary, true)
    assert.equal(order.customerName, '王大明')
    assert.equal(order.customerEmail, 'alumni@example.com')
    assert.equal(order.officerEmail, null)
    assert.equal(order.items[0].quantity, 2)
    assert.equal(order.finalTotal, 0)
    assert.equal(order.paid, true)
    assert.equal(order.delivered, false)
    assert.equal(order.emailStatus, 'pending')
    assert.equal(order.userId, null)
    assert.equal(order.invitedByUid, SUPER.uid)
    assert.ok(order.ticketCode)
    assert.equal(order.stockCounted, undefined)
    assert.equal((await db.collection('ticketSales').get()).size, 0)
    assert.equal((await db.collection('buyerPurchases').get()).size, 0)
    assert.equal((await officerOf()).used, 0)
  })

  test('a retried request returns the same ticket instead of a second one', async () => {
    const request = send()
    const first = await callSend(request, as(SUPER))
    const again = await callSend(request, as(SUPER))

    assert.equal(again.id, first.id)
    assert.equal((await db.collection('orders').get()).size, 1)
  })

  test('only super admins may send', async () => {
    await assert.rejects(callSend(send(), {}), { code: 'unauthenticated' })
    await assert.rejects(callSend(send(), as(ADMIN)), { code: 'permission-denied' })
    await assert.rejects(callSend(send(), as(OFFICER)), { code: 'permission-denied' })
    assert.equal((await db.collection('orders').get()).size, 0)
  })
})

describe('sendOfficerTicket', () => {
  test('sends from the officer\'s quota and names them on the ticket', async () => {
    const { id } = await callOfficerSend(send({ quantity: 2 }), as(OFFICER))

    const order = await orderOf(id)
    assert.equal(order.complimentary, true)
    assert.equal(order.customerEmail, 'alumni@example.com')
    assert.equal(order.officerEmail, 'officer@example.com')
    assert.equal(order.officerName, '林幹部')
    assert.equal(order.invitedByUid, OFFICER.uid)
    assert.equal(order.items[0].quantity, 2)
    assert.equal((await officerOf()).used, 2)
  })

  test('a retried request returns the same ticket and counts once', async () => {
    const request = send({ quantity: 2 })
    const first = await callOfficerSend(request, as(OFFICER))
    const again = await callOfficerSend(request, as(OFFICER))

    assert.equal(again.id, first.id)
    assert.equal((await db.collection('orders').get()).size, 1)
    assert.equal((await officerOf()).used, 2)
  })

  test('never goes over the quota', async () => {
    await callOfficerSend(send({ quantity: 4 }), as(OFFICER))
    await assert.rejects(callOfficerSend(send({ quantity: 2, email: 'b@example.com' }), as(OFFICER)), {
      code: 'failed-precondition',
      message: '額度只剩 1 張'
    })
    await callOfficerSend(send({ quantity: 1, email: 'b@example.com' }), as(OFFICER))
    await assert.rejects(callOfficerSend(send({ email: 'c@example.com' }), as(OFFICER)), { message: '額度已用完' })
    assert.equal((await officerOf()).used, 5)
  })

  test('simultaneous sends share the quota', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, (_, i) => callOfficerSend(send({ quantity: 2, email: `g${i}@example.com` }), as(OFFICER)))
    )
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2)
    assert.equal((await officerOf()).used, 4)
  })

  test('an email that already has a 公關票 waits for a second yes', async () => {
    await callSend(send(), as(SUPER))

    await assert.rejects(callOfficerSend(send(), as(OFFICER)), (error) => {
      assert.equal(error.code, 'already-exists')
      assert.deepEqual(error.details, { duplicate: true })
      return true
    })
    assert.equal((await officerOf()).used, 0)

    const { id } = await callOfficerSend(send({ allowDuplicate: true }), as(OFFICER))
    assert.equal((await orderOf(id)).officerEmail, 'officer@example.com')
  })

  test('only officers may send', async () => {
    await assert.rejects(callOfficerSend(send(), {}), { code: 'unauthenticated' })
    await assert.rejects(callOfficerSend(send(), as(OFFICER, false)), { code: 'failed-precondition' })
    await assert.rejects(callOfficerSend(send(), as(STRANGER)), { code: 'permission-denied' })
    // super admins send through sendGuestInvitation
    await assert.rejects(callOfficerSend(send(), as(SUPER)), { code: 'permission-denied' })
    assert.equal((await db.collection('orders').get()).size, 0)
  })
})

describe('invite links', () => {
  test('a link holds its tickets from the quota until it is claimed', async () => {
    const { id } = await callCreateInvite(invite(3), as(OFFICER))

    assert.match(id, /^[A-Za-z0-9_-]{24}$/)
    const link = await inviteOf(id)
    assert.equal(link.status, 'open')
    assert.equal(link.quantity, 3)
    assert.equal(link.officerEmail, 'officer@example.com')
    assert.equal(link.officerName, '林幹部')
    assert.equal((await officerOf()).used, 3)
    await assert.rejects(callCreateInvite(invite(3), as(OFFICER)), { code: 'failed-precondition' })
  })

  test('a retried request returns the same link and holds once', async () => {
    const request = invite(2)
    const first = await callCreateInvite(request, as(OFFICER))
    const again = await callCreateInvite(request, as(OFFICER))

    assert.equal(again.id, first.id)
    assert.equal((await db.collection('officerInvites').get()).size, 1)
    assert.equal((await officerOf()).used, 2)
  })

  test('the guest claims it once, with their own account', async () => {
    const { id: inviteId } = await callCreateInvite(invite(2), as(OFFICER))
    const { id } = await callClaimInvite({ inviteId, name: ' 陳小華 ', email: 'ignored@example.com' }, as(GUEST))

    const order = await orderOf(id)
    assert.equal(order.customerName, '陳小華')
    assert.equal(order.customerEmail, 'guest@example.com')
    assert.equal(order.userId, GUEST.uid)
    assert.equal(order.officerEmail, 'officer@example.com')
    assert.equal(order.officerName, '林幹部')
    assert.equal(order.inviteId, inviteId)
    assert.equal(order.items[0].quantity, 2)

    const link = await inviteOf(inviteId)
    assert.equal(link.status, 'claimed')
    assert.equal(link.orderId, id)
    assert.equal(link.claimedByUid, GUEST.uid)
    // claiming takes nothing more from the quota
    assert.equal((await officerOf()).used, 2)

    // the same account gets the same ticket; anyone else is refused
    assert.equal((await callClaimInvite({ inviteId, name: '陳小華' }, as(GUEST))).id, id)
    await assert.rejects(callClaimInvite({ inviteId, name: '冒名' }, as(STRANGER)), { code: 'failed-precondition' })
    assert.equal((await db.collection('orders').get()).size, 1)
  })

  test('simultaneous claims create one ticket', async () => {
    const { id: inviteId } = await callCreateInvite(invite(1), as(OFFICER))
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, (_, i) => callClaimInvite({ inviteId, name: '來賓' }, as({ uid: `guest${i}`, email: `g${i}@example.com` })))
    )
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal((await db.collection('orders').get()).size, 1)
  })

  test('revoking an open link gives its tickets back; a claimed one cannot be revoked', async () => {
    const open = await callCreateInvite(invite(2), as(OFFICER))
    const claimed = await callCreateInvite(invite(1), as(OFFICER))
    await callClaimInvite({ inviteId: claimed.id, name: '陳小華' }, as(GUEST))
    assert.equal((await officerOf()).used, 3)

    // not someone else's links
    await assert.rejects(callRevokeInvite({ inviteId: open.id }, as(OTHER_OFFICER)), { code: 'permission-denied' })

    assert.deepEqual(await callRevokeInvite({ inviteId: open.id }, as(OFFICER)), { revoked: true })
    assert.equal(await inviteOf(open.id), undefined)
    assert.equal((await officerOf()).used, 1)
    // again is a no-op, and the link no longer works
    assert.deepEqual(await callRevokeInvite({ inviteId: open.id }, as(OFFICER)), { revoked: false })
    assert.equal((await officerOf()).used, 1)
    await assert.rejects(callClaimInvite({ inviteId: open.id, name: '陳小華' }, as(GUEST)), { code: 'not-found' })

    await assert.rejects(callRevokeInvite({ inviteId: claimed.id }, as(OFFICER)), { code: 'failed-precondition' })
    assert.equal((await officerOf()).used, 1)
  })

  test('super admins may revoke any officer\'s link', async () => {
    const { id } = await callCreateInvite(invite(2), as(OFFICER))
    assert.deepEqual(await callRevokeInvite({ inviteId: id }, as(SUPER)), { revoked: true })
    assert.equal((await officerOf()).used, 0)
  })

  test('the links of an officer taken off the list stop working', async () => {
    const { id } = await callCreateInvite(invite(1), as(OFFICER))
    await db.doc('officers/officer@example.com').delete()

    await assert.rejects(callClaimInvite({ inviteId: id, name: '陳小華' }, as(GUEST)), { code: 'not-found' })
    await assert.rejects(callCreateInvite(invite(1), as(OFFICER)), { code: 'permission-denied' })
    assert.equal((await db.collection('orders').get()).size, 0)
  })

  test('an officer removed and added again starts afresh: old links stop working, old tickets do not count', async () => {
    const { id: openLink } = await callCreateInvite(invite(2), as(OFFICER))
    const { id: sent } = await callOfficerSend(send({ quantity: 3 }), as(OFFICER))
    await db.doc('officers/officer@example.com').delete()
    await db.doc('officers/officer@example.com').set({ email: 'officer@example.com', name: '林幹部', quota: 5, used: 0, createdAt: new Date(Date.now() + 1000) })

    await assert.rejects(callClaimInvite({ inviteId: openLink, name: '陳小華' }, as(GUEST)), { code: 'not-found' })
    assert.deepEqual(await callRevokeInvite({ inviteId: openLink }, as(OFFICER)), { revoked: true })
    await (await deleteOrder(sent))()
    assert.equal((await officerOf()).used, 0)

    // the new entry's quota is whole
    await callOfficerSend(send({ quantity: 5, email: 'b@example.com' }), as(OFFICER))
    assert.equal((await officerOf()).used, 5)
  })

  test('a request id is only a retry key for the same caller and kind of call', async () => {
    const request = invite(1)
    await callCreateInvite(request, as(OFFICER))

    await assert.rejects(callOfficerSend(send({ requestId: request.requestId }), as(OFFICER)), { code: 'invalid-argument' })
    await assert.rejects(callCreateInvite(request, as(OTHER_OFFICER)), { code: 'invalid-argument' })
    await assert.rejects(callSend(send({ requestId: request.requestId }), as(SUPER)), { code: 'invalid-argument' })
    assert.equal((await db.collection('orders').get()).size, 0)
    assert.equal((await officerOf('officer2@example.com')).used, 0)
  })

  test('unknown links and malformed claims are refused', async () => {
    await assert.rejects(callClaimInvite({ inviteId: 'A'.repeat(24), name: '陳小華' }, as(GUEST)), { code: 'not-found' })
    await assert.rejects(callClaimInvite({ inviteId: '../orders/x', name: '陳小華' }, as(GUEST)), { code: 'not-found' })
    const { id } = await callCreateInvite(invite(1), as(OFFICER))
    await assert.rejects(callClaimInvite({ inviteId: id, name: ' ' }, as(GUEST)), { code: 'invalid-argument' })
    await assert.rejects(callClaimInvite({ inviteId: id, name: '陳小華' }, {}), { code: 'unauthenticated' })
  })

  test('only officers make links', async () => {
    await assert.rejects(callCreateInvite(invite(), as(STRANGER)), { code: 'permission-denied' })
    await assert.rejects(callCreateInvite(invite(), as(SUPER)), { code: 'permission-denied' })
  })

  test('a link\'s note is kept apart, for its officer, and goes when the link is revoked', async () => {
    const { id } = await callCreateInvite(invite(1, { note: ' 給小明的學長 ' }), as(OFFICER))
    assert.equal((await inviteOf(id)).note, undefined)
    const note = await noteOf(id)
    assert.equal(note.note, '給小明的學長')
    assert.equal(note.officerEmail, 'officer@example.com')

    const { id: plain } = await callCreateInvite(invite(1), as(OFFICER))
    assert.equal(await noteOf(plain), undefined)

    await callRevokeInvite({ inviteId: id }, as(OFFICER))
    assert.equal(await noteOf(id), undefined)

    // a claimed link keeps its note, for the ledger
    const { id: claimed } = await callCreateInvite(invite(1, { note: '給阿姨' }), as(OFFICER))
    const { id: orderId } = await callClaimInvite({ inviteId: claimed, name: '陳小華' }, as(GUEST))
    assert.equal((await noteOf(claimed)).note, '給阿姨')
    assert.equal((await orderOf(orderId)).note, undefined)
  })
})

describe('council invite links (super admins, outside any quota)', () => {
  const councilInvite = (quantity = 1, extra = {}) => invite(quantity, { council: true, ...extra })

  test('a super admin\'s link takes no quota and its ticket names no officer', async () => {
    const { id: inviteId } = await callCreateInvite(councilInvite(3, { note: '校友會會長' }), as(SUPER))

    const link = await inviteOf(inviteId)
    assert.equal(link.council, true)
    assert.equal(link.officerEmail, null)
    assert.equal(link.quantity, 3)
    assert.equal((await noteOf(inviteId)).officerEmail, null)

    const { id } = await callClaimInvite({ inviteId, name: '陳小華' }, as(GUEST))
    const order = await orderOf(id)
    assert.equal(order.officerEmail, null)
    assert.equal(order.officerName, null)
    assert.equal(order.inviteId, inviteId)
    assert.equal(order.customerEmail, 'guest@example.com')
    assert.equal(order.items[0].quantity, 3)

    // deleting it gives nothing to anyone
    await (await deleteOrder(id))()
    assert.equal((await officerOf()).used, 0)
  })

  test('only super admins make or revoke them', async () => {
    for (const who of [OFFICER, ADMIN, STRANGER]) {
      await assert.rejects(callCreateInvite(councilInvite(), as(who)), { code: 'permission-denied' })
    }
    const { id } = await callCreateInvite(councilInvite(2), as(SUPER))
    await assert.rejects(callRevokeInvite({ inviteId: id }, as(OFFICER)), { code: 'permission-denied' })
    assert.deepEqual(await callRevokeInvite({ inviteId: id }, as(SUPER)), { revoked: true })
    assert.equal(await inviteOf(id), undefined)
    assert.equal((await officerOf()).used, 0)
  })

  test('a retried request returns the same link; its id is no officer link\'s retry key', async () => {
    const request = councilInvite(1)
    const first = await callCreateInvite(request, as(SUPER))
    assert.equal((await callCreateInvite(request, as(SUPER))).id, first.id)
    assert.equal((await db.collection('officerInvites').get()).size, 1)
    await assert.rejects(callSend(send({ requestId: request.requestId }), as(SUPER)), { code: 'invalid-argument' })
  })
})

describe('sign-up links (登記連結)', () => {
  const linkInput = (extra = {}) => ({ requestId: nextRequestId(), title: '熱舞社校友', quantity: 2, ...extra })
  const linkOf = async (id) => (await db.doc(`guestSignupLinks/${id}`).get()).data()
  const signupOf = async (linkId, uid = GUEST.uid) => (await db.doc(`guestSignupLinks/${linkId}/signups/${uid}`).get()).data()
  // what a super admin's review does on GuestAdminPage.vue (firestore.rules allow it)
  const reviewAs = (linkId, uid, status) => db.doc(`guestSignupLinks/${linkId}/signups/${uid}`).update({ status })
  // what GuestAdminPage.vue sends: the sign-up as its page shows it now
  const sendAs = async (linkId, { uid = GUEST.uid, who = SUPER, ...extra } = {}) => {
    const signup = await signupOf(linkId, uid)
    return callSendSignup({ linkId, uid, updatedAt: signup.updatedAt.toMillis(), ...extra }, as(who))
  }

  test('a super admin makes an open link; a retry returns the same one', async () => {
    const request = linkInput()
    const { id } = await callCreateSignupLink(request, as(SUPER))

    assert.match(id, /^[A-Za-z0-9_-]{24}$/)
    const link = await linkOf(id)
    assert.equal(link.title, '熱舞社校友')
    assert.equal(link.quantity, 2)
    assert.equal(link.open, true)
    assert.equal(link.createdByUid, SUPER.uid)

    assert.equal((await callCreateSignupLink(request, as(SUPER))).id, id)
    assert.equal((await db.collection('guestSignupLinks').get()).size, 1)
    // its request id is no other call's retry key
    await assert.rejects(callSend(send({ requestId: request.requestId }), as(SUPER)), { code: 'invalid-argument' })
  })

  test('only super admins make links', async () => {
    for (const who of [ADMIN, OFFICER, STRANGER]) {
      await assert.rejects(callCreateSignupLink(linkInput(), as(who)), { code: 'permission-denied' })
    }
    await assert.rejects(callCreateSignupLink(linkInput(), {}), { code: 'unauthenticated' })
    assert.equal((await db.collection('guestSignupLinks').get()).size, 0)
  })

  test('guests sign up pending with their account email, and may change it until it is reviewed', async () => {
    const { id: linkId } = await callCreateSignupLink(linkInput(), as(SUPER))
    assert.deepEqual(await callSignUp({ linkId, name: ' 陳小華 ', note: '熱舞社 80 屆' }, as(GUEST)), { status: 'pending' })

    let signup = await signupOf(linkId)
    assert.equal(signup.status, 'pending')
    assert.equal(signup.name, '陳小華')
    assert.equal(signup.email, 'guest@example.com')
    assert.equal(signup.note, '熱舞社 80 屆')
    assert.equal(signup.uid, GUEST.uid)
    assert.equal(signup.linkId, linkId)
    // nothing is sent yet
    assert.equal((await db.collection('orders').get()).size, 0)

    // signing up again changes the same sign-up
    await callSignUp({ linkId, name: '陳大華' }, as(GUEST))
    signup = await signupOf(linkId)
    assert.equal(signup.name, '陳大華')
    assert.equal(signup.note, '')
    assert.equal((await db.collection(`guestSignupLinks/${linkId}/signups`).get()).size, 1)

    await reviewAs(linkId, GUEST.uid, 'rejected')
    await assert.rejects(callSignUp({ linkId, name: '陳小華' }, as(GUEST)), { code: 'failed-precondition' })
    assert.equal((await signupOf(linkId)).status, 'rejected')
  })

  test('a closed or unknown link takes no sign-ups, nor unverified accounts', async () => {
    const { id: linkId } = await callCreateSignupLink(linkInput(), as(SUPER))
    await assert.rejects(callSignUp({ linkId, name: '陳小華' }, as(GUEST, false)), { code: 'failed-precondition' })
    await assert.rejects(callSignUp({ linkId, name: '陳小華' }, {}), { code: 'unauthenticated' })
    await assert.rejects(callSignUp({ linkId: 'ZyXwVuTsRqPoNmLkJiHgFeDc', name: '陳小華' }, as(GUEST)), { code: 'not-found' })

    await callSignUp({ linkId, name: '陳小華' }, as(GUEST))
    await db.doc(`guestSignupLinks/${linkId}`).update({ open: false })
    await assert.rejects(callSignUp({ linkId, name: '王' }, as(STRANGER)), { code: 'failed-precondition', message: '這個連結已經停止登記' })
    // nor changes to those already in
    await assert.rejects(callSignUp({ linkId, name: '陳大華' }, as(GUEST)), { code: 'failed-precondition' })
    assert.equal((await signupOf(linkId)).name, '陳小華')
  })

  test('an approved sign-up is sent its ticket once, in the council\'s name, owned by the guest', async () => {
    const { id: linkId } = await callCreateSignupLink(linkInput({ quantity: 3 }), as(SUPER))
    await callSignUp({ linkId, name: '陳小華' }, as(GUEST))

    // not before it is approved
    await assert.rejects(sendAs(linkId), { code: 'failed-precondition' })
    await reviewAs(linkId, GUEST.uid, 'approved')

    const { id } = await sendAs(linkId)
    assert.match(id, /^PR\d{8}/)
    const order = await orderOf(id)
    assert.equal(order.complimentary, true)
    assert.equal(order.customerName, '陳小華')
    assert.equal(order.customerEmail, 'guest@example.com')
    assert.equal(order.userId, GUEST.uid)
    assert.equal(order.invitedByUid, SUPER.uid)
    assert.equal(order.officerEmail, null)
    assert.equal(order.signupLinkId, linkId)
    assert.equal(order.items[0].quantity, 3)
    assert.equal(order.emailStatus, 'pending')

    const signup = await signupOf(linkId)
    assert.equal(signup.status, 'sent')
    assert.equal(signup.orderId, id)
    assert.equal(signup.sentByUid, SUPER.uid)

    // a retry (a lost response) returns the same ticket
    assert.equal((await sendAs(linkId)).id, id)
    assert.equal((await db.collection('orders').get()).size, 1)
    // and a sent sign-up can no longer be changed by the guest
    await assert.rejects(callSignUp({ linkId, name: '陳大華' }, as(GUEST)), { code: 'failed-precondition' })
    assert.equal((await officerOf()).used, 0)
  })

  test('simultaneous sends of one sign-up make one ticket', async () => {
    const { id: linkId } = await callCreateSignupLink(linkInput(), as(SUPER))
    await callSignUp({ linkId, name: '陳小華' }, as(GUEST))
    await reviewAs(linkId, GUEST.uid, 'approved')

    const results = await Promise.all(Array.from({ length: 3 }, () => sendAs(linkId)))
    assert.equal(new Set(results.map((r) => r.id)).size, 1)
    assert.equal((await db.collection('orders').get()).size, 1)
  })

  test('only super admins send, and only sign-ups that exist', async () => {
    const { id: linkId } = await callCreateSignupLink(linkInput(), as(SUPER))
    await callSignUp({ linkId, name: '陳小華' }, as(GUEST))
    await reviewAs(linkId, GUEST.uid, 'approved')

    for (const who of [ADMIN, OFFICER, GUEST]) {
      await assert.rejects(sendAs(linkId, { who }), { code: 'permission-denied' })
    }
    await assert.rejects(callSendSignup({ linkId, uid: STRANGER.uid, updatedAt: Date.now() }, as(SUPER)), { code: 'not-found' })
    await assert.rejects(callSendSignup({ linkId, uid: '../x', updatedAt: Date.now() }, as(SUPER)), { code: 'not-found' })
    // without the version the page showed
    await assert.rejects(callSendSignup({ linkId, uid: GUEST.uid }, as(SUPER)), { code: 'invalid-argument' })
    assert.equal((await db.collection('orders').get()).size, 0)
  })

  test('a send must name the sign-up as the super admin last saw it', async () => {
    const { id: linkId } = await callCreateSignupLink(linkInput(), as(SUPER))
    await callSignUp({ linkId, name: '陳小華' }, as(GUEST))
    const seen = (await signupOf(linkId)).updatedAt.toMillis()

    // back in review, the guest changes it, and it is approved again
    await reviewAs(linkId, GUEST.uid, 'approved')
    await reviewAs(linkId, GUEST.uid, 'pending')
    await callSignUp({ linkId, name: '王大明' }, as(GUEST))
    await reviewAs(linkId, GUEST.uid, 'approved')

    // a page still showing 陳小華 is refused
    await assert.rejects(callSendSignup({ linkId, uid: GUEST.uid, updatedAt: seen }, as(SUPER)), {
      code: 'failed-precondition',
      message: '登記資料已經變更，請重新整理後再確認'
    })
    assert.equal((await db.collection('orders').get()).size, 0)

    const { id } = await sendAs(linkId)
    assert.equal((await orderOf(id)).customerName, '王大明')
    // a retry of a send already made returns it, whatever the page showed
    assert.equal((await callSendSignup({ linkId, uid: GUEST.uid, updatedAt: seen }, as(SUPER))).id, id)
  })

  test('an email that already has a 公關票 waits for a second yes', async () => {
    // one person signed up on two links, both approved
    const { id: first } = await callCreateSignupLink(linkInput(), as(SUPER))
    const { id: second } = await callCreateSignupLink(linkInput({ title: '歷屆大學長' }), as(SUPER))
    for (const linkId of [first, second]) {
      await callSignUp({ linkId, name: '陳小華' }, as(GUEST))
      await reviewAs(linkId, GUEST.uid, 'approved')
    }

    const { id } = await sendAs(first)
    await assert.rejects(sendAs(second), (error) => {
      assert.equal(error.code, 'already-exists')
      assert.deepEqual(error.details, { duplicate: true })
      return true
    })
    assert.equal((await signupOf(second)).status, 'approved')
    assert.equal((await db.collection('orders').get()).size, 1)

    const again = await sendAs(second, { allowDuplicate: true })
    assert.notEqual(again.id, id)
    assert.equal((await signupOf(second)).status, 'sent')

    // a ticket sent any other way counts too
    const { id: third } = await callCreateSignupLink(linkInput({ title: '校友會' }), as(SUPER))
    await callSignUp({ linkId: third, name: '王大明' }, as(STRANGER))
    await reviewAs(third, STRANGER.uid, 'approved')
    await callSend(send({ email: STRANGER.email }), as(SUPER))
    await assert.rejects(sendAs(third, { uid: STRANGER.uid }), { code: 'already-exists' })
  })

  test('deleting a sign-up\'s ticket sends the sign-up back to review, once', async () => {
    const { id: linkId } = await callCreateSignupLink(linkInput(), as(SUPER))
    await callSignUp({ linkId, name: '陳小華' }, as(GUEST))
    await reviewAs(linkId, GUEST.uid, 'approved')
    const { id } = await sendAs(linkId)

    const reopen = await deleteOrder(id, callReopen)
    await reopen()
    let signup = await signupOf(linkId)
    assert.equal(signup.status, 'pending')
    assert.equal(signup.orderId, undefined)
    assert.equal(signup.sentAt, undefined)
    assert.equal(signup.deletedOrderId, id)
    assert.ok(signup.ticketDeletedAt)
    // the guest may change it again while it waits
    await callSignUp({ linkId, name: '陳大華' }, as(GUEST))

    // approved and sent again: a late repeat of the first deletion changes nothing
    await reviewAs(linkId, GUEST.uid, 'approved')
    const { id: resent } = await sendAs(linkId)
    assert.notEqual(resent, id)
    await reopen()
    signup = await signupOf(linkId)
    assert.equal(signup.status, 'sent')
    assert.equal(signup.orderId, resent)
    assert.equal((await orderOf(resent)).customerName, '陳大華')
  })

  test('a purged ticket, or one of a deleted sign-up, changes nothing', async () => {
    const { id: linkId } = await callCreateSignupLink(linkInput(), as(SUPER))
    await callSignUp({ linkId, name: '陳小華' }, as(GUEST))
    await callSignUp({ linkId, name: '王大明' }, as(STRANGER))
    for (const who of [GUEST, STRANGER]) await reviewAs(linkId, who.uid, 'approved')
    const { id: purged } = await sendAs(linkId)
    const { id: orphan } = await sendAs(linkId, { uid: STRANGER.uid })

    // purgeOrders archives an order in the same transaction as its delete
    await db.doc(`salesArchives/${getTaiwanYear()}/archivedOrders/${purged}`).set(await orderOf(purged))
    await (await deleteOrder(purged, callReopen))()
    assert.equal((await signupOf(linkId)).status, 'sent')
    assert.equal((await signupOf(linkId)).orderId, purged)

    await db.doc(`guestSignupLinks/${linkId}/signups/${STRANGER.uid}`).delete()
    await (await deleteOrder(orphan, callReopen))()
    assert.equal(await signupOf(linkId, STRANGER.uid), undefined)
  })
})

describe('匯入表單回覆 (imported lists)', () => {
  const linkOf = async (id) => (await db.doc(`guestSignupLinks/${id}`).get()).data()
  const signupsOf = async (linkId) => {
    const snapshot = await db.collection(`guestSignupLinks/${linkId}/signups`).get()
    return Object.fromEntries(snapshot.docs.map((d) => [d.data().email, { id: d.id, ...d.data() }]))
  }
  // as GuestAdminPage.vue reads them from a Google Form's Excel
  const reply = (email, extra = {}) => ({
    line: 2, name: '王大明', email, phone: '0912345678', cohort: '77', note: '', attending: true, respondedAt: 1_793_000_000_000, ...extra
  })
  const REPLIES = [
    reply('Alumni@Example.com'),
    reply('b@example.com', { line: 3, name: '陳小華', cohort: '77上', attending: false }),
    reply('c@example.com', { line: 4, name: '林小美', cohort: '79', phone: '' })
  ]
  const importNew = (rows = REPLIES, extra = {}) =>
    callImport({ requestId: nextRequestId(), title: '歷屆大學長回覆', quantity: 2, rows, ...extra }, as(SUPER))

  test('a super admin imports replies as a new list: each reply a sign-up, "not coming" rejected', async () => {
    const request = { requestId: nextRequestId(), title: '歷屆大學長回覆', quantity: 2, rows: REPLIES }
    const result = await callImport(request, as(SUPER))

    assert.match(result.linkId, /^[A-Za-z0-9_-]{24}$/)
    assert.equal(result.title, '歷屆大學長回覆')
    assert.equal(result.quantity, 2)
    assert.deepEqual(result.counts, { add: 3, update: 0, same: 0, sent: 0, sentChanged: 0, stale: 0, duplicate: 0, rejected: 1 })
    assert.deepEqual(result.plan.map((entry) => entry.status), ['pending', 'rejected', 'pending'])

    const link = await linkOf(result.linkId)
    assert.equal(link.source, 'import')
    assert.equal(link.open, false)
    assert.equal(link.quantity, 2)
    assert.equal(link.createdByUid, SUPER.uid)

    const signups = await signupsOf(result.linkId)
    assert.deepEqual(Object.keys(signups).sort(), ['alumni@example.com', 'b@example.com', 'c@example.com'])
    const first = signups['alumni@example.com']
    assert.match(first.id, /^form-[A-Za-z0-9_-]{24}$/)
    assert.equal(first.imported, true)
    assert.equal(first.status, 'pending')
    assert.equal(first.name, '王大明')
    assert.equal(first.phone, '0912345678')
    assert.equal(first.cohort, '77')
    assert.equal(first.attending, true)
    assert.equal(first.respondedAt.toMillis(), 1_793_000_000_000)
    assert.equal(first.linkId, result.linkId)
    assert.equal(first.uid, undefined)
    assert.ok(first.updatedAt)
    assert.equal(signups['b@example.com'].status, 'rejected')
    assert.equal(signups['b@example.com'].cohort, '77上')

    const logs = (await db.collection('systemLogs').where('type', '==', 'guests.import').get()).docs.map((d) => d.data())
    assert.equal(logs.length, 1)
    assert.equal(logs[0].linkId, result.linkId)
    assert.equal(logs[0].created, true)
    assert.equal(logs[0].counts.add, 3)
    assert.equal(logs[0].actorUid, SUPER.uid)

    // a retry (a lost response) returns the first answer and makes no second list
    assert.deepEqual(await callImport(request, as(SUPER)), result)
    assert.equal((await db.collection('guestSignupLinks').get()).size, 1)
    // nothing is sent yet
    assert.equal((await db.collection('orders').get()).size, 0)
  })

  test('nobody signs up on an imported list, and replies go into imported lists only', async () => {
    const { linkId } = await importNew()
    await db.doc(`guestSignupLinks/${linkId}`).update({ open: true })
    await assert.rejects(callSignUp({ linkId, name: '路人' }, as(STRANGER)), { code: 'failed-precondition' })

    const { id: signupLinkId } = await callCreateSignupLink({ requestId: nextRequestId(), title: '熱舞社校友', quantity: 1 }, as(SUPER))
    await assert.rejects(callImport({ requestId: nextRequestId(), linkId: signupLinkId, rows: REPLIES }, as(SUPER)), { code: 'failed-precondition' })
    await assert.rejects(callImport({ requestId: nextRequestId(), linkId: 'ZyXwVuTsRqPoNmLkJiHgFeDc', rows: REPLIES }, as(SUPER)), { code: 'not-found' })
    assert.equal((await db.collection(`guestSignupLinks/${signupLinkId}/signups`).get()).size, 0)
  })

  test('only super admins import', async () => {
    for (const who of [ADMIN, OFFICER, STRANGER]) {
      await assert.rejects(callImport({ requestId: nextRequestId(), title: 'x', rows: REPLIES }, as(who)), { code: 'permission-denied' })
      await assert.rejects(callImport({ dryRun: true, rows: REPLIES }, as(who)), { code: 'permission-denied' })
    }
    await assert.rejects(callImport({ requestId: nextRequestId(), title: 'x', rows: REPLIES }, {}), { code: 'unauthenticated' })
    assert.equal((await db.collection('guestSignupLinks').get()).size, 0)
  })

  test('a dry run plans the import and writes nothing', async () => {
    const fresh = await callImport({ dryRun: true, quantity: 1, rows: REPLIES }, as(SUPER))
    assert.equal(fresh.linkId, null)
    assert.equal(fresh.counts.add, 3)
    assert.equal((await db.collection('guestSignupLinks').get()).size, 0)

    const { linkId } = await importNew()
    const again = await callImport({ dryRun: true, linkId, rows: [...REPLIES, reply('d@example.com', { line: 5 })] }, as(SUPER))
    assert.equal(again.linkId, linkId)
    assert.deepEqual(again.counts, { add: 1, update: 0, same: 3, sent: 0, sentChanged: 0, stale: 0, duplicate: 0, rejected: 0 })
    assert.equal(Object.keys(await signupsOf(linkId)).length, 3)
    assert.equal((await db.collection('invitationRequests').get()).size, 1)
    assert.equal((await db.collection('systemLogs').get()).size, 1)
  })

  test("the next export adds new replies and updates changed ones, never one already sent", async () => {
    const { linkId } = await importNew()
    let signups = await signupsOf(linkId)
    // what GuestAdminPage.vue does: approve two, send one
    for (const email of ['alumni@example.com', 'c@example.com']) {
      await db.doc(`guestSignupLinks/${linkId}/signups/${signups[email].id}`).update({ status: 'approved' })
    }
    const sent = signups['alumni@example.com']
    const { id: orderId } = await callSendSignup({ linkId, uid: sent.id, updatedAt: sent.updatedAt.toMillis() }, as(SUPER))
    const before = await signupsOf(linkId)

    const later = 1_793_000_100_000
    const result = await callImport({
      requestId: nextRequestId(),
      linkId,
      title: 'ignored',
      rows: [
        // sent, and since answered not coming: left as it is
        reply('alumni@example.com', { attending: false, respondedAt: later }),
        // coming after all
        reply('b@example.com', { name: '陳小華', cohort: '77上', respondedAt: later }),
        // approved, then a new phone: back to review
        reply('c@example.com', { name: '林小美', cohort: '79', phone: '0987654321', respondedAt: later }),
        reply('d@example.com', { name: '張三', respondedAt: later })
      ]
    }, as(SUPER))
    assert.deepEqual(result.counts, { add: 1, update: 2, same: 0, sent: 0, sentChanged: 1, stale: 0, duplicate: 0, rejected: 0 })
    assert.equal(result.title, '歷屆大學長回覆')

    signups = await signupsOf(linkId)
    assert.equal(signups['alumni@example.com'].status, 'sent')
    assert.equal(signups['alumni@example.com'].attending, true)
    assert.equal(signups['alumni@example.com'].orderId, orderId)
    assert.ok(signups['alumni@example.com'].updatedAt.isEqual(before['alumni@example.com'].updatedAt))
    assert.equal(signups['b@example.com'].status, 'pending')
    assert.equal(signups['b@example.com'].attending, true)
    assert.equal(signups['c@example.com'].status, 'pending')
    assert.equal(signups['c@example.com'].phone, '0987654321')
    assert.ok(!signups['c@example.com'].updatedAt.isEqual(before['c@example.com'].updatedAt))
    assert.equal(signups['d@example.com'].status, 'pending')
    assert.equal((await linkOf(linkId)).title, '歷屆大學長回覆')

    // the earlier export, uploaded again by mistake, changes nothing back
    const stale = await callImport({ requestId: nextRequestId(), linkId, rows: REPLIES }, as(SUPER))
    assert.equal(stale.counts.stale, 2)
    assert.equal((await signupsOf(linkId))['c@example.com'].phone, '0987654321')
  })

  test("an imported reply's ticket goes to the form's email and phone, owned by no account, and back to review if deleted", async () => {
    const { linkId } = await importNew()
    const signup = (await signupsOf(linkId))['c@example.com']
    await db.doc(`guestSignupLinks/${linkId}/signups/${signup.id}`).update({ status: 'approved' })

    const { id } = await callSendSignup({ linkId, uid: signup.id, updatedAt: signup.updatedAt.toMillis() }, as(SUPER))
    const order = await orderOf(id)
    assert.equal(order.complimentary, true)
    assert.equal(order.customerName, '林小美')
    assert.equal(order.customerEmail, 'c@example.com')
    assert.equal(order.customerPhone, '')
    assert.equal(order.userId, null)
    assert.equal(order.signupLinkId, linkId)
    assert.equal(order.signupId, signup.id)
    assert.equal(order.items[0].quantity, 2)
    assert.equal((await signupsOf(linkId))['c@example.com'].status, 'sent')

    const reopen = await deleteOrder(id, callReopen)
    await reopen()
    const reopened = (await signupsOf(linkId))['c@example.com']
    assert.equal(reopened.status, 'pending')
    assert.equal(reopened.deletedOrderId, id)

    // and its phone, when the form asked
    const first = (await signupsOf(linkId))['alumni@example.com']
    await db.doc(`guestSignupLinks/${linkId}/signups/${first.id}`).update({ status: 'approved' })
    const { id: phoned } = await callSendSignup({ linkId, uid: first.id, updatedAt: first.updatedAt.toMillis() }, as(SUPER))
    assert.equal((await orderOf(phoned)).customerPhone, '0912345678')
  })
})

describe('correcting an imported reply', () => {
  const signupsOf = async (linkId) => {
    const snapshot = await db.collection(`guestSignupLinks/${linkId}/signups`).get()
    return Object.fromEntries(snapshot.docs.map((d) => [d.data().form.email, { id: d.id, ...d.data() }]))
  }
  const reply = (email, extra = {}) => ({ line: 2, name: '王大明', email, phone: '0912345678', cohort: '77', note: '', attending: true, respondedAt: 1_793_000_000_000, ...extra })
  const importRows = (rows, extra = {}) =>
    callImport({ requestId: nextRequestId(), title: '歷屆大學長回覆', quantity: 1, rows, ...extra }, as(SUPER))
  const edit = (linkId, signup, fields, who = SUPER) => callEditSignup({
    linkId, uid: signup.id, updatedAt: signup.updatedAt.toMillis(),
    name: signup.name, email: signup.email, phone: signup.phone, cohort: signup.cohort, note: signup.note, ...fields
  }, as(who))

  test('a super admin corrects a reply; its review stands and its ticket goes to the corrected email', async () => {
    const { linkId } = await importRows([reply('typo@exmaple.com')])
    let signup = (await signupsOf(linkId))['typo@exmaple.com']
    await db.doc(`guestSignupLinks/${linkId}/signups/${signup.id}`).update({ status: 'approved' })
    signup = (await signupsOf(linkId))['typo@exmaple.com']

    const result = await edit(linkId, signup, { email: ' Fixed@Example.com ', cohort: '77上', note: '主席' })
    assert.equal(result.changed, true)
    const corrected = (await signupsOf(linkId))['typo@exmaple.com']
    assert.equal(corrected.email, 'fixed@example.com')
    assert.equal(corrected.cohort, '77上')
    assert.equal(corrected.note, '主席')
    assert.equal(corrected.status, 'approved')
    assert.equal(corrected.editedByUid, SUPER.uid)
    assert.equal(corrected.updatedAt.toMillis(), result.updatedAt)
    assert.equal(corrected.form.email, 'typo@exmaple.com')

    // the page showing the old version can no longer send it unseen
    await assert.rejects(callSendSignup({ linkId, uid: signup.id, updatedAt: signup.updatedAt.toMillis() }, as(SUPER)), { code: 'failed-precondition' })
    const { id } = await callSendSignup({ linkId, uid: signup.id, updatedAt: result.updatedAt }, as(SUPER))
    assert.equal((await orderOf(id)).customerEmail, 'fixed@example.com')

    // once sent, it is changed on its order instead
    await assert.rejects(edit(linkId, (await signupsOf(linkId))['typo@exmaple.com'], { name: '王小明' }), { code: 'failed-precondition' })
  })

  test('a correction must be of the version shown; saving it again is no change', async () => {
    const { linkId } = await importRows([reply('a@example.com')])
    const shown = (await signupsOf(linkId))['a@example.com']
    const first = await edit(linkId, shown, { name: '王小明' })
    assert.equal(first.changed, true)
    // a retry of the same save (a lost response) goes through as no change
    assert.deepEqual(await edit(linkId, shown, { name: '王小明' }), { changed: false })
    // another change from the page still showing the first version is refused
    await assert.rejects(edit(linkId, shown, { name: '王中明' }), { code: 'failed-precondition' })
    assert.equal((await signupsOf(linkId))['a@example.com'].name, '王小明')
  })

  test('the next export keeps the corrections and takes the rest', async () => {
    const { linkId } = await importRows([reply('typo@exmaple.com')])
    const signup = (await signupsOf(linkId))['typo@exmaple.com']
    await edit(linkId, signup, { email: 'fixed@example.com' })

    // the same reply again: nothing to do
    assert.equal((await importRows([reply('typo@exmaple.com')], { title: undefined, linkId })).counts.same, 1)
    // the person changed their phone: taken, the corrected email kept
    const result = await importRows([reply('typo@exmaple.com', { phone: '0987654321', respondedAt: 1_793_000_100_000 })], { title: undefined, linkId })
    assert.equal(result.counts.update, 1)
    const after = (await signupsOf(linkId))['typo@exmaple.com']
    assert.equal(after.email, 'fixed@example.com')
    assert.equal(after.phone, '0987654321')
    assert.equal(Object.keys(await signupsOf(linkId)).length, 1)
  })

  test('one email per list, only imported replies, only super admins', async () => {
    const { linkId } = await importRows([reply('a@example.com'), reply('b@example.com', { name: '陳小華' })])
    const first = (await signupsOf(linkId))['a@example.com']
    await assert.rejects(edit(linkId, first, { email: 'B@example.com' }), { code: 'already-exists', message: '名單裡已經有這個 Email（陳小華）' })
    for (const who of [ADMIN, OFFICER, STRANGER]) {
      await assert.rejects(edit(linkId, first, { name: '改' }, who), { code: 'permission-denied' })
    }
    await assert.rejects(callEditSignup({ linkId, uid: 'form-nobody', updatedAt: 1, name: '王', email: 'a@b.co' }, as(SUPER)), { code: 'not-found' })

    // an account's own sign-up on a link is theirs to change
    const { id: signupLinkId } = await callCreateSignupLink({ requestId: nextRequestId(), title: '熱舞社校友', quantity: 1 }, as(SUPER))
    await callSignUp({ linkId: signupLinkId, name: '陳小華' }, as(GUEST))
    const own = (await db.doc(`guestSignupLinks/${signupLinkId}/signups/${GUEST.uid}`).get()).data()
    await assert.rejects(callEditSignup({ linkId: signupLinkId, uid: GUEST.uid, updatedAt: own.updatedAt.toMillis(), name: '改', email: 'guest@example.com' }, as(SUPER)), {
      code: 'failed-precondition'
    })
    assert.equal((await signupsOf(linkId))['a@example.com'].name, '王大明')
  })
})

describe('releaseOfficerQuota', () => {
  test('deleting an officer\'s ticket gives its tickets back, once', async () => {
    const { id } = await callOfficerSend(send({ quantity: 3 }), as(OFFICER))
    const release = await deleteOrder(id)
    await release()
    assert.equal((await officerOf()).used, 0)

    // a repeated delivery of the same deletion
    await callOfficerSend(send({ quantity: 2, email: 'b@example.com' }), as(OFFICER))
    await release()
    assert.equal((await officerOf()).used, 2)
  })

  test('a claimed link\'s ticket goes back to the officer who made it', async () => {
    const { id: inviteId } = await callCreateInvite(invite(2), as(OFFICER))
    const { id } = await callClaimInvite({ inviteId, name: '陳小華' }, as(GUEST))
    await (await deleteOrder(id))()
    assert.equal((await officerOf()).used, 0)
  })

  test('tickets a super admin sent, and those of an officer since removed, change nothing', async () => {
    const direct = await callSend(send(), as(SUPER))
    await (await deleteOrder(direct.id))()

    const { id } = await callOfficerSend(send({ email: 'b@example.com' }), as(OFFICER))
    await db.doc('officers/officer@example.com').delete()
    await (await deleteOrder(id))()
    assert.equal(await officerOf(), undefined)
    assert.equal((await officerOf('officer2@example.com')).used, 0)
  })
})

describe('notifications and 公關票', () => {
  const recipientsOf = async (jobId) => {
    const batches = await db.collection(`notificationJobs/${jobId}/batches`).get()
    return batches.docs.flatMap((d) => d.data().recipients).sort()
  }

  test('guests get pickup notices but not payment notices', async () => {
    await callSend(send(), as(SUPER))
    await db.doc('orders/O20261026AAAAAA').set({ customerEmail: 'buyer@example.com', school: '其他學校或社會人士' })

    const payment = await callPrepare({ type: 'payment', paymentTime: '11/20', location: '穿堂' }, as(ADMIN))
    assert.deepEqual(await recipientsOf(payment.jobId), ['buyer@example.com'])

    const both = await callPrepare({ type: 'both', paymentTime: '11/20', pickupTime: '11/21', location: '穿堂' }, as(ADMIN))
    assert.deepEqual(await recipientsOf(both.jobId), ['buyer@example.com'])

    // 繳費暨取票 takes one time for both
    const shared = await callPrepare({ type: 'both', pickupTime: '11/22', location: '穿堂' }, as(ADMIN))
    const { fields } = (await db.doc(`notificationJobs/${shared.jobId}`).get()).data()
    assert.equal(fields.paymentTime, '11/22')
    assert.equal(fields.pickupTime, '11/22')
    await assert.rejects(callPrepare({ type: 'both', location: '穿堂' }, as(ADMIN)), { code: 'invalid-argument' })

    const pickup = await callPrepare({ type: 'pickup', pickupTime: '11/21', location: '穿堂' }, as(ADMIN))
    assert.deepEqual(await recipientsOf(pickup.jobId), ['alumni@example.com', 'buyer@example.com'])
  })

  test('recipient filters pick schools, ticket types, status and 公關票', async () => {
    await callSend(send(), as(SUPER))
    await db.doc('orders/O20261026AAAAAA').set({ customerEmail: 'buyer@example.com', school: '其他學校或社會人士', paid: true, items: [{ id: 'early', quantity: 1 }] })
    await db.doc('orders/T20261026BBBBBB').set({ customerEmail: 'girl@example.com', school: '北一女中', paid: false, items: [{ id: 'normal', quantity: 2 }] })

    const custom = (filters) => callPrepare({ type: 'custom', message: '測試', filters }, as(ADMIN))
    assert.deepEqual(await recipientsOf((await custom({ complimentary: 'only', schools: ['北一女中'] })).jobId), ['alumni@example.com'])
    assert.deepEqual(await recipientsOf((await custom({ complimentary: 'exclude' })).jobId), ['buyer@example.com', 'girl@example.com'])
    assert.deepEqual(await recipientsOf((await custom({ schools: ['北一女中', '其他學校或社會人士'], paid: 'unpaid' })).jobId), ['girl@example.com'])
    assert.deepEqual(await recipientsOf((await custom({ ticketTypeIds: ['early'] })).jobId), ['buyer@example.com'])
    assert.equal((await custom({ schools: ['建國中學'] })).total, 0)

    const job = await custom({ schools: ['北一女中'] })
    const saved = (await db.doc(`notificationJobs/${job.jobId}`).get()).data()
    assert.equal(saved.school, '北一女中')
    assert.deepEqual(saved.filters.schools, ['北一女中'])
  })

  test('the party survey goes to buyers and guests, only while that year is open', async () => {
    await callSend(send(), as(SUPER))
    await db.doc('orders/O20261026AAAAAA').set({ customerEmail: 'buyer@example.com', school: '其他學校或社會人士', paid: true, delivered: true })

    await assert.rejects(callPrepare({ type: 'survey', year: 2026 }, as(ADMIN)), { code: 'failed-precondition' })
    await db.doc('partySurveys/2026').set({ year: 2026, open: false, sections: [] })
    await assert.rejects(callPrepare({ type: 'survey', year: 2026 }, as(ADMIN)), { code: 'failed-precondition' })
    await assert.rejects(callPrepare({ type: 'survey' }, as(ADMIN)), { code: 'invalid-argument' })

    await db.doc('partySurveys/2026').set({ year: 2026, open: true, sections: [] })
    const survey = await callPrepare({ type: 'survey', year: 2026 }, as(ADMIN))
    assert.deepEqual(await recipientsOf(survey.jobId), ['alumni@example.com', 'buyer@example.com'])
    assert.equal((await db.doc(`notificationJobs/${survey.jobId}`).get()).data().subject, '【建中舞會購票系統】舞會滿意度調查')
  })
})
