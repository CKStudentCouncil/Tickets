import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  MAX_REPORT_PHOTOS,
  MAX_REPORT_PHOTO_BYTES,
  removedPhotos,
  reportPhotoDescription,
  reportPhotoFileName,
  sanitizeReportPhotosInput,
  tipPhotosToCopy
} from '../../lib/scalperReports.js'

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)])
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(60, 2)])
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(60, 3)])

const photo = (content, contentType, name = 'screenshot') => ({ name, contentType, data: content.toString('base64') })
const INPUT = {
  requestId: 'scalper-report-photos-0001',
  reportId: 'Ab3dEf6hIj9lMn2pQr5t',
  photos: [photo(JPEG, 'image/jpeg', 'IMG_0001.jpg')]
}

const code = (fn) => {
  try {
    fn()
  } catch (error) {
    return error.code
  }
  return null
}

test('screenshots for a record come back decoded, named and typed', () => {
  const input = sanitizeReportPhotosInput({ ...INPUT, photos: [photo(JPEG, 'image/jpeg', 'a/b.jpg'), photo(PNG, 'image/png', '')] })
  assert.equal(input.reportId, INPUT.reportId)
  assert.deepEqual(input.photos.map((item) => item.ext), ['jpg', 'png'])
  assert.ok(input.photos[0].content.equals(JPEG))
  assert.equal(input.photos[0].name, 'a_b.jpg')
  assert.equal(input.photos[1].name, 'screenshot.png')
})

test('a call names a record and holds at least one real image, within the limits', () => {
  assert.equal(code(() => sanitizeReportPhotosInput({ ...INPUT, requestId: 'short' })), 'invalid-argument')
  for (const reportId of ['', 'a/b', '../x', 'x'.repeat(65), 12]) {
    assert.equal(code(() => sanitizeReportPhotosInput({ ...INPUT, reportId })), 'invalid-argument', String(reportId))
  }
  assert.equal(code(() => sanitizeReportPhotosInput({ ...INPUT, photos: [] })), 'invalid-argument')
  assert.equal(code(() => sanitizeReportPhotosInput({ ...INPUT, photos: [photo(PDF, 'application/pdf')] })), 'invalid-argument')
  // claims to be a JPEG but is not one
  assert.equal(code(() => sanitizeReportPhotosInput({ ...INPUT, photos: [photo(PNG, 'image/jpeg')] })), 'invalid-argument')
  const many = Array.from({ length: MAX_REPORT_PHOTOS + 1 }, () => photo(JPEG, 'image/jpeg'))
  assert.equal(code(() => sanitizeReportPhotosInput({ ...INPUT, photos: many })), 'invalid-argument')
  const big = Buffer.concat([JPEG, Buffer.alloc(MAX_REPORT_PHOTO_BYTES)])
  assert.equal(code(() => sanitizeReportPhotosInput({ ...INPUT, photos: [photo(big, 'image/jpeg')] })), 'invalid-argument')
})

test('the Drive files say which record they belong to, never who the buyer is', () => {
  const report = { orderId: 'CKS202611050001', serials: ['0124'], customerName: '王小明', customerEmail: 'buyer@example.com' }
  const [jpg] = sanitizeReportPhotosInput(INPUT).photos
  assert.equal(reportPhotoFileName(report, INPUT.reportId, jpg, 2, '20261113'), '20261113_CKS202611050001_Ab3dEf_3.jpg')
  assert.equal(
    reportPhotoFileName({ orderId: '', serials: ['0124', 'A-0031'] }, INPUT.reportId, jpg, 0, '20261113'),
    '20261113_No.0124-A-0031_Ab3dEf_1.jpg'
  )
  const description = reportPhotoDescription(report, INPUT.reportId)
  assert.match(description, /CKS202611050001/)
  assert.match(description, new RegExp(INPUT.reportId))
  assert.doesNotMatch(description, /王小明|buyer@example\.com/)
})

test('screenshots taken off a record, or all of a deleted one, are the ones trashed', () => {
  const a = { fileId: 'a' }
  const b = { fileId: 'b' }
  const c = { fileId: 'c' }
  assert.deepEqual(removedPhotos({ photos: [a, b, c] }, { photos: [a, c] }), [b])
  assert.deepEqual(removedPhotos({ photos: [a, b] }, null), [a, b])
  assert.deepEqual(removedPhotos({ photos: [a] }, { photos: [a, b] }), [])
  assert.deepEqual(removedPhotos(undefined, { photos: [a] }), [])
  assert.deepEqual(removedPhotos({ note: 'x' }, { note: 'y' }), [])
})

test('a record started from a tip takes the tip\'s screenshots, with or without new ones', () => {
  const input = sanitizeReportPhotosInput({ ...INPUT, photos: [], tipId: 'scalper-tip-request-0001', tipFileIds: ['f1', 'f2', 'f1'] })
  assert.equal(input.tipId, 'scalper-tip-request-0001')
  assert.deepEqual(input.tipFileIds, ['f1', 'f2'])
  assert.deepEqual(input.photos, [])
  assert.equal(sanitizeReportPhotosInput({ ...INPUT, tipId: 'x', tipFileIds: [] }).tipId, '')

  assert.equal(code(() => sanitizeReportPhotosInput({ ...INPUT, photos: [], tipFileIds: ['f1'] })), 'invalid-argument')
  assert.equal(code(() => sanitizeReportPhotosInput({ ...INPUT, tipId: 'a/b', tipFileIds: ['f1'] })), 'invalid-argument')
  assert.equal(code(() => sanitizeReportPhotosInput({ ...INPUT, tipId: 'tip-1', tipFileIds: ['../x'] })), 'invalid-argument')
  assert.equal(code(() => sanitizeReportPhotosInput({ ...INPUT, tipId: 'tip-1', tipFileIds: [7] })), 'invalid-argument')
  // the tip's count toward the 10 with the new ones
  const ids = Array.from({ length: MAX_REPORT_PHOTOS }, (_, i) => `f${i}`)
  assert.equal(code(() => sanitizeReportPhotosInput({ ...INPUT, tipId: 'tip-1', tipFileIds: ids })), 'invalid-argument')
  assert.equal(sanitizeReportPhotosInput({ ...INPUT, photos: [], tipId: 'tip-1', tipFileIds: ids }).tipFileIds.length, MAX_REPORT_PHOTOS)
})

test('only screenshots the tip has are copied, in the order asked', () => {
  const tip = {
    photos: [
      { fileId: 'f1', name: 'IMG_1.jpg', contentType: 'image/jpeg', size: 1000, url: 'u1' },
      { fileId: 'f2', name: '', contentType: 'image/png', size: 2000, url: 'u2' }
    ]
  }
  assert.deepEqual(tipPhotosToCopy(tip, ['f2', 'f1']), [
    { copyOf: 'f2', name: 'screenshot.png', contentType: 'image/png', ext: 'png', size: 2000 },
    { copyOf: 'f1', name: 'IMG_1.jpg', contentType: 'image/jpeg', ext: 'jpg', size: 1000 }
  ])
  assert.deepEqual(tipPhotosToCopy(null, []), [])
  assert.equal(code(() => tipPhotosToCopy(null, ['f1'])), 'not-found')
  assert.equal(code(() => tipPhotosToCopy(tip, ['f3'])), 'invalid-argument')
  assert.equal(code(() => tipPhotosToCopy({ photos: [{ fileId: 'f1', contentType: 'text/html' }] }, ['f1'])), 'invalid-argument')
})
