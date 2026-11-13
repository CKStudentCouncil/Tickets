import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cleanLink,
  cleanOrderId,
  countByStatus,
  isOpenTip,
  linkLabel,
  recordDraft,
  relatedTips,
  sellerKey
} from '../src/utils/scalperTips.js'
import { ORDER_ID_PATTERN } from '../src/data/scalperTips.js'
import { parseSerialList } from '../src/utils/ticketSerials.js'

test('a link is a web address, https:// added when it was left off', () => {
  assert.equal(cleanLink(' https://www.instagram.com/p/AbC123/ '), 'https://www.instagram.com/p/AbC123/')
  assert.equal(cleanLink('www.dcard.tw/f/ck/p/1'), 'https://www.dcard.tw/f/ck/p/1')
  assert.equal(cleanLink('HTTP://Threads.net/@seller'), 'http://threads.net/@seller')
  assert.equal(cleanLink('https://www.dcard.tw/f/ck/p/1?ref=中文'), 'https://www.dcard.tw/f/ck/p/1?ref=%E4%B8%AD%E6%96%87')

  for (const value of [
    '', '   ', null, undefined,
    'javascript:alert(1)', 'line://ti/p/abc', 'data:text/html,hi', 'ftp://example.com/a',
    'localhost:3000', 'https://intranet', '在 IG 看到的', 'https://user:pass@example.com/',
    `https://example.com/${'a'.repeat(500)}`
  ]) {
    assert.equal(cleanLink(value), '', String(value))
  }
})

test('a link reads without its scheme, its Chinese decoded', () => {
  assert.equal(linkLabel('https://www.dcard.tw/f/ck/p/1?ref=%E4%B8%AD%E6%96%87'), 'dcard.tw/f/ck/p/1?ref=中文')
  assert.equal(linkLabel('https://instagram.com/'), 'instagram.com')
  // a broken escape is left as it is
  assert.equal(linkLabel('https://example.com/%E4'), 'example.com/%E4')
})

test('order numbers ignore case, spaces and full-width letters', () => {
  assert.equal(cleanOrderId(' cks 2026 1105 0001 '), 'CKS202611050001')
  assert.equal(cleanOrderId('ＣＫＳ２０２６１１０５０００１'), 'CKS202611050001')
  assert.ok(ORDER_ID_PATTERN.test(cleanOrderId('cks202611050001')))
  for (const value of ['CKS', 'CKS#1', '-CKS20261105', 'x'.repeat(41)]) {
    assert.ok(!ORDER_ID_PATTERN.test(cleanOrderId(value)), value)
  }
})

test('ticket numbers typed with any separator, each once', () => {
  assert.deepEqual(parseSerialList('0124 0125,0126、No.0127 0124'), { serials: ['0124', '0125', '0126', '0127'], invalid: [] })
  assert.deepEqual(parseSerialList('0124 第二張'), { serials: ['0124'], invalid: ['第二張'] })
  assert.deepEqual(parseSerialList(''), { serials: [], invalid: [] })
})

const tips = [
  { id: 'a', status: 'new', platform: 'Instagram', seller: '@Ticket.Sell', orderId: '', serials: [] },
  { id: 'b', status: 'reviewing', platform: 'Threads', seller: 'ticket.sell', orderId: '', serials: [] },
  { id: 'c', status: 'confirmed', platform: 'Dcard', seller: '', orderId: 'CKS202611050001', serials: ['0124'] },
  { id: 'd', status: 'dismissed', platform: 'LINE', seller: '小', orderId: 'CKS202611050001', serials: [] },
  { id: 'e', status: 'new', platform: 'LINE', seller: '小', orderId: '', serials: ['0124', '0130'] },
  { id: 'f', status: 'new', platform: '其他', seller: '', orderId: '', serials: [] }
]

test('tips on one seller, order or ticket number find each other', () => {
  const ids = (tip) => relatedTips(tip, tips).map((other) => other.id)
  // the same account however it was written, on another platform too
  assert.equal(sellerKey('＠Ticket.Sell '), 'ticket.sell')
  assert.deepEqual(ids(tips[0]), ['b'])
  assert.deepEqual(ids(tips[2]), ['d', 'e'])
  // a one-character seller is too little to match on; the order still matches
  assert.deepEqual(ids(tips[3]), ['c'])
  assert.deepEqual(ids(tips[4]), ['c'])
  // nothing to match on
  assert.deepEqual(ids(tips[5]), [])
})

test('tips counted by status; new and reviewing ones are open', () => {
  assert.deepEqual(countByStatus([...tips, { id: 'x', status: 'unknown' }]), { new: 3, reviewing: 1, confirmed: 1, dismissed: 1 })
  assert.deepEqual(tips.filter(isOpenTip).map((tip) => tip.id), ['a', 'b', 'e', 'f'])
})

test('a 黃牛紀錄 record starts with what the tip said', () => {
  const draft = recordDraft({
    platform: 'Instagram',
    seller: '@ticket.sell',
    price: 1500,
    orderId: 'CKS202611050001',
    serials: ['0124'],
    description: '限動賣一階票',
    links: ['https://www.instagram.com/p/1/', 'https://www.instagram.com/p/2/'],
    photos: [{ fileId: 'f1' }, { fileId: 'f2' }]
  })
  assert.deepEqual(draft, {
    orderId: 'CKS202611050001',
    serials: ['0124'],
    source: 'https://www.instagram.com/p/1/',
    note: [
      '使用者檢舉：限動賣一階票',
      '賣家：Instagram：@ticket.sell',
      '開價：每張 NT$ 1,500',
      '連結：https://www.instagram.com/p/2/',
      '截圖 2 張，在黃牛檢舉'
    ].join('\n')
  })

  // with no link, where it was seen is the source
  const bare = recordDraft({ platform: '當面', seller: '', price: null, orderId: '', serials: [], description: '在福利社兜售', links: [], photos: [{}] })
  assert.equal(bare.source, '當面')
  assert.equal(bare.note, '使用者檢舉：在福利社兜售\n截圖 1 張，在黃牛檢舉')

  // kept within 黃牛紀錄's limits
  const long = recordDraft({ platform: 'Dcard', seller: '', description: 'x'.repeat(2000), links: [`https://a.tw/${'b'.repeat(400)}`] }, { source: 300, note: 1000 })
  assert.equal(long.source.length, 300)
  assert.equal(long.note.length, 1000)
  assert.ok(long.note.endsWith('…'))
})
