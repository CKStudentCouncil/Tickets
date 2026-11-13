// Runs submitScalperTip and trashScalperTipPhotos against the Firestore
// emulator and a fake Google Drive (fakeDrive.js): `yarn test:emulator`
// (needs Java). Nothing reaches Google.
import { after, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { Timestamp } from 'firebase-admin/firestore'

import { PROJECT_ID, db, fft, functions, isEmulator } from './setup.js'
import { drive, filesIn, folders, installFakeDrive, realFetch, resetFakeDrive, restoreFetch } from './fakeDrive.js'

assert.ok(isEmulator, 'these tests clear the database: emulator only')

const callSubmit = fft.wrap(functions.submitScalperTip)
const callTrash = fft.wrap(functions.trashScalperTipPhotos)

const REPORTER = { uid: 'buyer-uid', email: 'Buyer@Example.com', name: '王小明' }
const OTHER = { uid: 'other-uid', email: 'other@example.com', name: '陳大華' }
const as = ({ uid, email, name }) => ({ auth: { uid, token: { email, name, email_verified: true } } })

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jpeg body')])
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('png body')])
const photo = (content, contentType, name) => ({ name, contentType, data: content.toString('base64') })

let requestCount = 0
const tip = (extra = {}) => ({
  requestId: `scalper-tip-request-${String(++requestCount).padStart(8, '0')}`,
  platform: 'Instagram',
  seller: '@ticket.sell',
  price: 1500,
  orderId: 'CKS202611050001',
  serials: ['0124'],
  description: '限動賣一階票',
  links: ['instagram.com/p/1/'],
  photos: [photo(JPEG, 'image/jpeg', 'IMG_0001.jpg'), photo(PNG, 'image/png', '對話.png')],
  year: 2026,
  ...extra
})

const rejection = async (promise) => {
  try {
    await promise
  } catch (error) {
    return error.code
  }
  return null
}

const tipCount = async () => (await db.collection('scalperTips').get()).size

installFakeDrive()

after(() => {
  restoreFetch()
  fft.cleanup()
})

beforeEach(async () => {
  resetFakeDrive()
  const response = await realFetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  assert.ok(response.ok)
})

describe('submitScalperTip', () => {
  test('puts the screenshots in the year\'s Drive folder, then saves the new tip', async () => {
    const input = tip()
    const { id } = await callSubmit(input, as(REPORTER))
    assert.equal(id, input.requestId)

    const saved = (await db.doc(`scalperTips/${id}`).get()).data()
    assert.equal(saved.platform, 'Instagram')
    assert.equal(saved.seller, '@ticket.sell')
    assert.equal(saved.price, 1500)
    assert.equal(saved.orderId, 'CKS202611050001')
    assert.deepEqual(saved.serials, ['0124'])
    assert.equal(saved.description, '限動賣一階票')
    assert.deepEqual(saved.links, ['https://instagram.com/p/1/'])
    assert.equal(saved.year, 2026)
    assert.equal(saved.status, 'new')
    assert.equal(saved.reply, '')
    assert.equal(saved.reporterUid, 'buyer-uid')
    assert.equal(saved.reporterEmail, 'buyer@example.com')
    assert.equal(saved.reporterName, '王小明')
    assert.ok(saved.createdAt instanceof Timestamp)
    assert.deepEqual(saved.photos.map(({ name, contentType, size }) => [name, contentType, size]), [
      ['IMG_0001.jpg', 'image/jpeg', JPEG.length],
      ['對話.png', 'image/png', PNG.length]
    ])

    const [folder] = folders()
    assert.equal(folders().length, 1)
    assert.equal(folder.name, 'CK Party Night 黃牛檢舉 2026')
    const { folderId } = (await db.doc('scalperTipFolders/2026').get()).data()
    const files = filesIn(folderId)
    assert.equal(files.length, 2)
    assert.ok(files[0].content.equals(JPEG))
    assert.match(files[0].name, /^\d{8}_Instagram_ticket\.sell_scalpe_1\.jpg$/)
    // the Drive file says what was reported, never by whom
    assert.match(files[0].description, /檢舉編號：scalper-tip-request-/)
    assert.doesNotMatch(files[0].description, /buyer@example\.com|王小明/)
    // each opens for anyone with its link; the folder stays private
    const linkViewer = { type: 'anyone', role: 'reader', allowFileDiscovery: false }
    assert.deepEqual(files.map((file) => file.permissions), [[linkViewer], [linkViewer]])
    assert.equal(folder.permissions, undefined)
    // the 報帳 folder is another one
    assert.equal((await db.doc('reimbursementFolders/2026').get()).exists, false)
  })

  test('a tip with links alone never touches the Drive', async () => {
    const { id } = await callSubmit(tip({ photos: [] }), as(REPORTER))
    assert.deepEqual((await db.doc(`scalperTips/${id}`).get()).data().photos, [])
    assert.equal(drive.files.size, 0)
    assert.equal((await db.doc('scalperTipFolders/2026').get()).exists, false)
  })

  test('a retried tip is saved and uploaded once; someone else cannot read it back', async () => {
    const input = tip()
    await callSubmit(input, as(REPORTER))
    assert.deepEqual(await callSubmit(input, as(REPORTER)), { id: input.requestId })
    await callSubmit(tip({ photos: [photo(PNG, 'image/png', 'b.png')] }), as(OTHER))

    assert.equal(folders().length, 1)
    const { folderId } = (await db.doc('scalperTipFolders/2026').get()).data()
    assert.equal(filesIn(folderId).length, 3)
    assert.equal(await tipCount(), 2)
    assert.equal(await rejection(callSubmit(input, as(OTHER))), 'invalid-argument')
  })

  test('anyone signed in may report, not signed out; nothing is uploaded for a bad tip', async () => {
    assert.equal(await rejection(callSubmit(tip(), {})), 'unauthenticated')
    assert.equal(await rejection(callSubmit(tip({ links: [], photos: [] }), as(REPORTER))), 'invalid-argument')
    assert.equal(await rejection(callSubmit(tip({ links: ['javascript:alert(1)'] }), as(REPORTER))), 'invalid-argument')
    assert.equal(drive.files.size, 0)
    assert.equal(await tipCount(), 0)
  })

  test('an account sends at most 10 tips a day', async () => {
    const now = Date.now()
    await db.doc(`scalperTipLimits/${REPORTER.uid}`).set({
      sent: [
        ...Array.from({ length: 9 }, (_, n) => ({ id: `today-${n}`, at: now - 60_000 })),
        // yesterday's do not count
        { id: 'yesterday', at: now - 25 * 60 * 60 * 1000 }
      ]
    })

    await callSubmit(tip({ photos: [] }), as(REPORTER))
    assert.equal(await rejection(callSubmit(tip(), as(REPORTER))), 'resource-exhausted')
    assert.equal(drive.files.size, 0)
    // another account is not held back
    await callSubmit(tip({ photos: [] }), as(OTHER))
  })

  test('tips sent at the same time cannot all slip under the limit', async () => {
    const results = await Promise.allSettled(Array.from({ length: 13 }, () => callSubmit(tip({ photos: [] }), as(REPORTER))))
    const refused = results.filter((result) => result.status === 'rejected')
    assert.equal(results.length - refused.length, 10)
    assert.ok(refused.every((result) => result.reason.code === 'resource-exhausted'))
    assert.equal(await tipCount(), 10)
  })

  test('a withdrawn tip still counts; a retry of a tip holds its place', async () => {
    const first = tip({ photos: [] })
    await callSubmit(first, as(REPORTER))
    for (let n = 1; n < 10; n++) {
      const { id } = await callSubmit(tip({ photos: [] }), as(REPORTER))
      await db.doc(`scalperTips/${id}`).delete()
    }
    assert.equal(await rejection(callSubmit(tip({ photos: [] }), as(REPORTER))), 'resource-exhausted')
    // the same tip again is answered, not counted
    assert.deepEqual(await callSubmit(first, as(REPORTER)), { id: first.requestId })
  })

  test('a tip that was not saved gives its place back', async () => {
    drive.failUpload = () => true
    assert.equal(await rejection(callSubmit(tip(), as(REPORTER))), 'unavailable')
    drive.failUpload = null
    assert.deepEqual((await db.doc(`scalperTipLimits/${REPORTER.uid}`).get()).data().sent, [])
  })

  test('the year is the party\'s, whatever the page sends', async () => {
    const { id } = await callSubmit(tip({ year: 2999 }), as(REPORTER))
    assert.equal((await db.doc(`scalperTips/${id}`).get()).data().year, 2026)
    assert.equal((await db.doc('scalperTipFolders/2999').get()).exists, false)
    assert.equal(folders()[0].name, 'CK Party Night 黃牛檢舉 2026')
  })

  test('a failed upload or share trashes what went up and saves nothing', async () => {
    drive.failUpload = (n) => n === 2
    assert.equal(await rejection(callSubmit(tip(), as(REPORTER))), 'unavailable')
    const { folderId } = (await db.doc('scalperTipFolders/2026').get()).data()
    assert.equal(filesIn(folderId).length, 0)

    drive.failUpload = null
    drive.failShare = true
    assert.equal(await rejection(callSubmit(tip(), as(REPORTER))), 'unavailable')
    assert.equal(filesIn(folderId).length, 0)
    assert.equal(await tipCount(), 0)
  })

  test('a revoked grant is said plainly; a folder the owner deleted is made again', async () => {
    drive.tokenError = 'invalid_grant'
    assert.equal(await rejection(callSubmit(tip(), as(REPORTER))), 'failed-precondition')
    // links alone still go through
    await callSubmit(tip({ photos: [] }), as(REPORTER))

    drive.tokenError = null
    await callSubmit(tip(), as(REPORTER))
    const { folderId } = (await db.doc('scalperTipFolders/2026').get()).data()
    drive.files.delete(folderId)
    assert.equal(await rejection(callSubmit(tip(), as(REPORTER))), 'unavailable')
    await callSubmit(tip(), as(REPORTER))
    const renewed = (await db.doc('scalperTipFolders/2026').get()).data().folderId
    assert.notEqual(renewed, folderId)
    assert.equal(filesIn(renewed).length, 2)
  })
})

describe('trashScalperTipPhotos', () => {
  test('a deleted tip\'s screenshots go to the trash; trashing twice is fine', async () => {
    const { id } = await callSubmit(tip(), as(REPORTER))
    const snap = await db.doc(`scalperTips/${id}`).get()
    await snap.ref.delete()
    await callTrash(snap, { params: { tipId: id } })
    await callTrash(snap, { params: { tipId: id } })

    const fileIds = snap.data().photos.map((item) => item.fileId)
    assert.deepEqual(fileIds.map((fileId) => drive.files.get(fileId).trashed), [true, true])
    assert.equal(folders().length, 1)
  })
})
