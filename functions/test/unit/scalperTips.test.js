import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  MAX_TIP_PHOTO_BYTES,
  sanitizeScalperTipInput,
  tipPhotoDescription,
  tipPhotoFileName
} from '../../lib/scalperTips.js'
import { PARTY_YEAR } from '../../lib/constants.js'

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)])
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(60, 2)])
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(60, 4)])
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(60, 3)])

const photo = (content, contentType, name = 'screenshot') => ({ name, contentType, data: content.toString('base64') })
const TIP = {
  requestId: 'scalper-tip-request-0001',
  platform: 'Instagram',
  seller: ' @ticket.sell ',
  price: 1500,
  orderId: ' cks202611050001 ',
  serials: ['0124', '0125', '0124'],
  description: ' 限動賣一階票 ',
  links: ['www.instagram.com/p/1/'],
  photos: [photo(JPEG, 'image/jpeg', 'IMG_0001.jpg')],
  year: 2026
}

const code = (fn) => {
  try {
    fn()
  } catch (error) {
    return error.code
  }
  return null
}

test('a tip keeps its trimmed fields, its links as addresses and the decoded screenshots', () => {
  const tip = sanitizeScalperTipInput({
    ...TIP,
    photos: [photo(JPEG, 'image/jpeg', 'a.jpg'), photo(PNG, 'image/png'), photo(WEBP, 'image/webp')]
  })
  assert.equal(tip.seller, '@ticket.sell')
  assert.equal(tip.description, '限動賣一階票')
  assert.equal(tip.orderId, 'CKS202611050001')
  assert.deepEqual(tip.serials, ['0124', '0125'])
  assert.deepEqual(tip.links, ['https://www.instagram.com/p/1/'])
  assert.equal(tip.price, 1500)
  assert.equal(tip.year, 2026)
  assert.deepEqual(tip.photos.map((item) => item.ext), ['jpg', 'png', 'webp'])
  assert.ok(tip.photos[0].content.equals(JPEG))
  assert.equal(tip.photos[0].name, 'a.jpg')
})

test('the year is the party\'s, whatever the page sends: each year makes a Drive folder', () => {
  for (const year of [2026, 1999, 2999, '2026', undefined]) {
    assert.equal(sanitizeScalperTipInput({ ...TIP, year }).year, PARTY_YEAR, String(year))
  }
})

test('only the platform and the description are required, with a link or a screenshot', () => {
  const bare = { requestId: TIP.requestId, platform: '當面', description: '在福利社兜售', year: 2026 }
  const withLink = sanitizeScalperTipInput({ ...bare, links: ['https://dcard.tw/f/ck/p/1'] })
  assert.equal(withLink.seller, '')
  assert.equal(withLink.price, null)
  assert.equal(withLink.orderId, '')
  assert.deepEqual(withLink.serials, [])
  assert.deepEqual(withLink.photos, [])
  assert.equal(sanitizeScalperTipInput({ ...bare, photos: [photo(PNG, 'image/png')] }).links.length, 0)

  // no evidence at all
  assert.equal(code(() => sanitizeScalperTipInput(bare)), 'invalid-argument')
  assert.equal(code(() => sanitizeScalperTipInput({ ...bare, links: [], photos: [] })), 'invalid-argument')
})

test('every field is checked', () => {
  for (const fields of [
    { requestId: 'short' },
    { platform: undefined }, { platform: 'TikTok' }, { platform: ' Instagram' },
    { seller: 'x'.repeat(101) },
    { price: 0 }, { price: -1 }, { price: 12.5 }, { price: '1500' }, { price: 100001 },
    { orderId: 'CKS#1' }, { orderId: 'CK' },
    { serials: ['第二張'] }, { serials: [124] }, { serials: Array.from({ length: 21 }, (_, i) => String(i)) },
    { description: '' }, { description: '   ' }, { description: 'x'.repeat(1001) }, { description: 3 },
    { links: ['javascript:alert(1)'] }, { links: ['在 IG 看到'] }, { links: Array(6).fill('https://a.tw') }
  ]) {
    assert.equal(code(() => sanitizeScalperTipInput({ ...TIP, ...fields })), 'invalid-argument', JSON.stringify(fields))
  }
})

test('a screenshot is an image, really that type, and they are not too big together', () => {
  const big = Buffer.concat([JPEG, Buffer.alloc(MAX_TIP_PHOTO_BYTES)])
  for (const photos of [
    Array(7).fill(photo(JPEG, 'image/jpeg')),
    // PDFs are for 報帳 only
    [photo(PDF, 'application/pdf')],
    [photo(JPEG, 'image/gif')],
    [photo(JPEG, 'image/heic')],
    // a PDF called a JPEG, an empty file, a page sent as a PNG
    [photo(PDF, 'image/jpeg')],
    [photo(Buffer.alloc(0), 'image/jpeg')],
    [photo(Buffer.from('<html><script>alert(1)</script></html>'), 'image/png')],
    [photo(big, 'image/jpeg')]
  ]) {
    assert.equal(code(() => sanitizeScalperTipInput({ ...TIP, photos })), 'invalid-argument')
  }
})

test('screenshots are named by date, platform and seller in the Drive, and never say who reported', () => {
  const tip = sanitizeScalperTipInput({ ...TIP, seller: '@@ticket/sell' })
  assert.equal(tipPhotoFileName(tip, tip.photos[0], 0, '20261112'), '20261112_Instagram_ticket_sell_scalpe_1.jpg')
  const anonymous = sanitizeScalperTipInput({ ...TIP, seller: '' })
  assert.equal(tipPhotoFileName(anonymous, anonymous.photos[0], 1, '20261112'), '20261112_Instagram_scalpe_2.jpg')

  const description = tipPhotoDescription(tip)
  assert.match(description, /黃牛檢舉：Instagram @@ticket\/sell/)
  assert.match(description, /開價：每張 NT\$ 1,500/)
  assert.match(description, /檢舉編號：scalper-tip-request-0001/)
  assert.doesNotMatch(description, /@example|檢舉人/)
})
