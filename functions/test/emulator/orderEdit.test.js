import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { PROJECT_ID, db, fft, isEmulator } from './setup.js'
import { orderDetailsOf, updateOrderDetails } from '../../lib/orderEdit.js'
import { getBuyerKey, getPersonKey } from '../../lib/orderValidation.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')

const edit = fft.wrap(updateOrderDetails)
const ORDER_ID = 'CKS20261105ABC234'
const OTHER_ID = 'O20261105DEF567'
const LINKED_ID = 'O20261105GHJ789'
const EMAIL = 'ck1130524@gl.ck.tp.edu.tw'
const BUYER = getBuyerKey(EMAIL)
const OLD_PERSON = getPersonKey('王小明', '095/08/17')
const NEW_PERSON = getPersonKey('王大明', '095/08/17')
const ref = (id = ORDER_ID) => db.doc(`orders/${id}`)
const as = (uid) => ({ auth: { uid, token: { name: 'Token Name', email: `${uid}@example.com`, email_verified: true } } })
const ORDER = {
  userId: 'buyer', delivered: false, paid: true, finalTotal: 700, stockCounted: true,
  customerEmail: EMAIL, customerName: '王小明', customerPhone: '0912345678', customerBirthday: '095/08/17',
  school: '建國中學', class: '205', number: '12', office: '',
  personKey: OLD_PERSON, samePersonOrderIds: [LINKED_ID, 'O20261105GXNE22'],
  items: [{ id: 'early', ticketTypeId: 'early', name: '一階票', quantity: 2 }]
}
const request = (details, extra = {}) => ({
  orderId: ORDER_ID, expected: orderDetailsOf(ORDER), details: { ...orderDetailsOf(ORDER), ...details }, ...extra
})

after(() => fft.cleanup())
beforeEach(async () => {
  const response = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  assert.ok(response.ok)
  const batch = db.batch()
  batch.set(db.doc('users/admin'), { role: 'admin', name: 'Administrator' })
  batch.set(db.doc('users/chief'), { role: 'super_admin', name: '總召' })
  batch.set(ref(), ORDER)
  // another account's order under the old person, linked to this one
  batch.set(ref(LINKED_ID), { customerEmail: 'other@example.com', personKey: OLD_PERSON, samePersonOrderIds: [ORDER_ID] })
  // another account's order under the new person
  batch.set(ref(OTHER_ID), { customerEmail: 'someone@example.com', personKey: NEW_PERSON })
  batch.set(db.doc(`personPurchases/${OLD_PERSON}`), { accounts: { [BUYER]: { early: 2 }, other: { early: 1 } } })
  await batch.commit()
})

describe('編輯購票資訊', () => {
  test('only super admins edit, and nothing changes otherwise', async () => {
    await assert.rejects(edit(request({ customerPhone: '0900' }), as('admin')), { code: 'permission-denied' })
    await assert.rejects(edit(request({ customerPhone: '0900' }), {}), { code: 'unauthenticated' })
    assert.equal((await ref().get()).data().customerPhone, '0912345678')
    assert.equal((await ref().collection('history').get()).size, 0)
  })

  test('changes are saved with attribution and history; forged fields are ignored', async () => {
    const result = await edit(request({ customerPhone: ' 0900 ', class: '206', paid: false, customerEmail: 'x@y.z' }, { note: '購票人來信更正' }), as('chief'))
    assert.equal(result.changed, true)
    assert.deepEqual(result.changedFields, ['customerPhone', 'class'])

    const saved = (await ref().get()).data()
    assert.equal(saved.customerPhone, '0900')
    assert.equal(saved.class, '206')
    assert.equal(saved.paid, true)
    assert.equal(saved.customerEmail, EMAIL)
    assert.equal(saved.detailsUpdatedByUid, 'chief')
    assert.equal(saved.detailsUpdatedByName, '總召')
    assert.equal(saved.personKey, OLD_PERSON)

    const [event] = (await ref().collection('history').get()).docs.map((doc) => doc.data())
    assert.equal(event.action, 'details')
    assert.deepEqual(event.previousDetails, { customerPhone: '0912345678', class: '205' })
    assert.deepEqual(event.details, { customerPhone: '0900', class: '206' })
    assert.equal(event.note, '購票人來信更正')

    // the same values again change nothing
    const again = await edit({ orderId: ORDER_ID, expected: orderDetailsOf(saved), details: orderDetailsOf(saved) }, as('chief'))
    assert.equal(again.changed, false)
    assert.equal((await ref().collection('history').get()).size, 1)
  })

  test('an edit made from stale values is refused with what the order holds now', async () => {
    await edit(request({ customerPhone: '0900' }), as('chief'))
    const error = await edit(request({ customerName: '王大明' }), as('chief')).catch((e) => e)
    assert.equal(error.code, 'failed-precondition')
    assert.equal(error.details.customerPhone, '0900')
    assert.equal((await ref().get()).data().customerName, '王小明')
  })

  test('a new name moves the tickets to that person and relinks the other accounts', async () => {
    await edit(request({ customerName: '王大明' }), as('chief'))

    const saved = (await ref().get()).data()
    assert.equal(saved.personKey, NEW_PERSON)
    assert.deepEqual(saved.samePersonOrderIds, [OTHER_ID])
    assert.deepEqual((await ref(LINKED_ID).get()).data().samePersonOrderIds, [])
    assert.deepEqual((await ref(OTHER_ID).get()).data().samePersonOrderIds, [ORDER_ID])
    assert.deepEqual((await db.doc(`personPurchases/${OLD_PERSON}`).get()).data().accounts, { [BUYER]: { early: 0 }, other: { early: 1 } })
    assert.deepEqual((await db.doc(`personPurchases/${NEW_PERSON}`).get()).data().accounts, { [BUYER]: { early: 2 } })
  })

  test('invalid details are refused', async () => {
    for (const details of [{ customerName: '' }, { customerBirthday: '1/13/40' }, { school: '火星' }]) {
      await assert.rejects(edit(request(details), as('chief')), { code: 'invalid-argument' })
    }
    await assert.rejects(edit(request({ customerPhone: '0900' }, { note: 'x'.repeat(501) }), as('chief')), { code: 'invalid-argument' })
    await assert.rejects(edit({ ...request({}), orderId: 'O20261105NXNE22' }, as('chief')), { code: 'not-found' })
  })
})
