import test from 'node:test'
import assert from 'node:assert/strict'
import { birthdayParts, datesIn, idCardRead, lineHasBirthday, lineHasName, matchIdCard, nameLettersIn, nameRowOf, otsuThreshold } from '../src/utils/idCardOcr.js'

// what the reader gave for the two sample cards (chi_tra, sparse text)
const ID_CARD = ['站 名', '玲', '翊 別 女', '生 中 民國 57 生 6 月 5 日', '只 當 8 民國 94 年 7 月 1 日 (北市 ) 換 發', 'AA2345607890']
const ID_CARD_BLOCK = ['了 陳 筱 . 玲 1! 說 說', '年 月 白 民國 57 年 6 月 5 日 選別 女', '買 當 8 民國 94 年 7 月 1 日 ( 礙 市 ) 換 發 5A234567890)']
const NHI_CARD = ['(Mi) NATIONAL HEALTH INSURANGCE', '4 陳 筱 玲', 'A223456789', '89/01/01', '樣 本', '2 弦 1234 5678']

test('a birthday is its 民國 year, month and day', () => {
  assert.deepEqual(birthdayParts('057/06/05'), [57, 6, 5])
  assert.deepEqual(birthdayParts('100/12/31'), [100, 12, 31])
  assert.equal(birthdayParts(''), null)
  assert.equal(birthdayParts('57/6/5'), null)
})

test('the birthday is on a card when one line has its three numbers in a row', () => {
  assert.equal(lineHasBirthday('生 中 民國 57 生 6 月 5 日', [57, 6, 5]), true)
  assert.equal(lineHasBirthday('89/01/01', [89, 1, 1]), true)
  assert.equal(lineHasBirthday('８９／０１／０１', [89, 1, 1]), true)
  // digits spaced apart, and other numbers on the line
  assert.equal(lineHasBirthday('民國 5 7 年 6 月 5 日', [57, 6, 5]), true)
  assert.equal(lineHasBirthday('買 當 8 民國 94 年 7 月 1 日', [94, 7, 1]), true)
  // 年 and 月 not read at all
  assert.equal(lineHasBirthday('57 6 5', [57, 6, 5]), true)
})

test('other dates and numbers are not the birthday', () => {
  assert.equal(lineHasBirthday('民國 94 年 7 月 1 日', [57, 6, 5]), false)
  assert.equal(lineHasBirthday('民國 57 年 6 月 15 日', [57, 6, 5]), false)
  assert.equal(lineHasBirthday('民國 157 年 6 月 5 日', [57, 6, 5]), false)
  assert.equal(lineHasBirthday('0000 1234 5678', [0, 12, 34]), false)
  assert.equal(lineHasBirthday('A223456789', [89, 1, 1]), false)
  // the numbers on two lines are not one date
  assert.equal(matchIdCard(['民國 57 年', '6 月 5 日'], { birthday: '057/06/05' }).birthday, false)
  assert.equal(lineHasBirthday('89/01/01', null), false)
})

test('the name is on a card when a line has its characters in order', () => {
  assert.equal(lineHasName('4 陳 筱 玲', '陳筱玲'), true)
  assert.equal(lineHasName('了 陳 筱 . 玲 1! 說 說', ' 陳 筱玲 '), true)
  assert.equal(lineHasName('陳 筱 琳', '陳筱玲'), false)
  assert.equal(lineHasName('玲', '陳筱玲'), false)
  assert.equal(lineHasName('JOHN SMITH', 'John Smith'), true)
  // a name of one character, or none, is never found
  assert.equal(lineHasName('陳 筱 玲', '陳'), false)
  assert.equal(lineHasName('陳 筱 玲', ''), false)
})

test('the sample cards: what the reader found of an order on them', () => {
  const idOrder = { name: '陳筱玲', birthday: '057/06/05' }
  assert.deepEqual(matchIdCard(ID_CARD, idOrder), { name: false, birthday: true })
  assert.deepEqual(matchIdCard(ID_CARD_BLOCK, idOrder), { name: true, birthday: true })
  assert.deepEqual(matchIdCard(NHI_CARD, { name: '陳筱玲', birthday: '089/01/01' }), { name: true, birthday: true })
  // someone else's order
  assert.deepEqual(matchIdCard(NHI_CARD, { name: '王小明', birthday: '095/08/17' }), { name: false, birthday: false })
  // the ID card's date of issue is not a birthday of 94/7/2
  assert.deepEqual(matchIdCard(ID_CARD, { name: '陳筱玲', birthday: '094/07/02' }), { name: false, birthday: false })
  // Tesseract's lines are objects with the text
  assert.deepEqual(matchIdCard(NHI_CARD.map((text) => ({ text })), { name: '陳筱玲', birthday: '089/01/01' }), { name: true, birthday: true })
})

test('the dates on a card, for finding its buyer\'s orders', () => {
  const now = new Date('2026-11-12T12:00:00+08:00')
  // a 身分證 has the birthday and the date of issue; a 健保卡 the birthday
  assert.deepEqual(datesIn(ID_CARD, now), ['057/06/05', '094/07/01'])
  assert.deepEqual(datesIn(ID_CARD_BLOCK, now), ['057/06/05', '094/07/01'])
  assert.deepEqual(datesIn(NHI_CARD, now), ['089/01/01'])
  assert.deepEqual(datesIn([{ text: '民國 5 7 年 6 月 5 日' }], now), ['057/06/05'])
  // serial numbers, ID numbers, dates that do not exist or have not come
  assert.deepEqual(datesIn(['0000 1234 5678', 'A223456789', '99/13/01', '99/02/30', '120/01/01', '11400527'], now), [])
  assert.deepEqual(datesIn([], now), [])
  assert.deepEqual(datesIn(undefined, now), [])
})

test('a read counts when the card has the birthday; orders without one go by the name', () => {
  const order = { birthday: '057/06/05' }
  assert.equal(idCardRead({ name: true, birthday: true }, order), 'name_birthday')
  assert.equal(idCardRead({ name: false, birthday: true }, order), 'birthday')
  assert.equal(idCardRead({ name: true, birthday: false }, order), '')
  assert.equal(idCardRead({ name: false, birthday: false }, order), '')
  assert.equal(idCardRead({ name: true, birthday: false }, { birthday: '' }), 'name')
  assert.equal(idCardRead({ name: false, birthday: false }, {}), '')
})

test('a read of the name line counts the letters it got right, when all but one agree', () => {
  const letters = (text, name) => [...nameLettersIn(text, name)].sort()
  assert.deepEqual(letters('陳 筱 玲', '陳筱玲'), [0, 1, 2])
  // the 姓名 label's 名 read with it, and one letter misread
  assert.deepEqual(letters('名 陳 答 玲', '陳筱玲'), [0, 2])
  assert.deepEqual(letters('陳 筱 玥', '陳筱玲'), [0, 1])
  // the first or the last letter not read at all
  assert.deepEqual(letters('筱 玲', '陳筱玲'), [1, 2])
  assert.deepEqual(letters('陳 筱', '陳筱玲'), [0, 1])
  // only one letter of three: someone else
  assert.deepEqual(letters('王 筱 明', '陳筱玲'), [])
  assert.deepEqual(letters('', '陳筱玲'), [])
  // a name of two letters needs both in one read
  assert.deepEqual(letters('王 明', '王明'), [0, 1])
  assert.deepEqual(letters('王 朋', '王明'), [])
  assert.deepEqual(letters('陳', '陳'), [])
})

test('Otsu splits dark print from a light background', () => {
  const histogram = new Array(256).fill(0)
  histogram[20] = 100
  histogram[30] = 50
  histogram[220] = 800
  histogram[235] = 400
  const threshold = otsuThreshold(histogram)
  assert.ok(threshold >= 30 && threshold < 220, String(threshold))
})

test('the name line: the run of inked rows of a name\'s height with the most ink', () => {
  const row = (count, value) => new Array(count).fill(value)
  // a band of a 300-row card: a little of the label above, the name, then
  // the top of the next line, and the photo's edge inking every row a little
  const ink = [...row(10, 0.03), ...row(5, 0.2), ...row(20, 0.03), ...row(40, 0.35), ...row(25, 0.03), ...row(12, 0.3)]
  assert.deepEqual(nameRowOf(ink, 300), [35, 75])
  // a stroke gap inside the characters is bridged
  const gapped = [...row(10, 0), ...row(20, 0.3), ...row(3, 0), ...row(20, 0.3), ...row(10, 0)]
  assert.deepEqual(nameRowOf(gapped, 300), [10, 53])
  // nothing of a name's height
  assert.equal(nameRowOf(row(50, 0), 300), null)
  assert.equal(nameRowOf([...row(10, 0), ...row(4, 0.5), ...row(10, 0)], 300), null)
})
