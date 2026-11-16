import test from 'node:test'
import assert from 'node:assert/strict'
import { GLARE_SHARE, birthdayParts, cardPrint, cardStrips, createIdCardReader, datesIn, glareOf, idCardRead, idCardSeen, lettersMakeName, lineHasBirthday, lineHasName, matchIdCard, nameAndLines, nameCanBeRead, nameLetters, nameLettersIn, printGrey, printOf, rowsOfPrint, shearOf } from '../src/utils/idCardOcr.js'
import { READABLE_LETTERS } from '../src/utils/ocrLetters.js'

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

test('a letter the reader cannot read is taken as read, when two of the name can be', () => {
  // 睿 is always misread (as 窒, 壹, 審), 喆 is not a letter the model knows
  assert.equal(lineHasName('顏 窒 謙', '顏睿謙'), true)
  assert.equal(lineHasName('名 顏 壹 謙', '顏睿謙'), true)
  assert.equal(lineHasName('顏 謙', '顏睿謙'), true)
  assert.equal(lineHasName('游 吉 安', '游喆安'), true)
  // read right, it counts as any name does
  assert.equal(lineHasName('顏 睿 謙', '顏睿謙'), true)
  // the letters it can read must still be there, in their places
  assert.equal(lineHasName('顏 窒 安', '顏睿謙'), false)
  assert.equal(lineHasName('顏 窒 審 謙', '顏睿謙'), false)
  assert.equal(lineHasName('謙 窒 顏', '顏睿謙'), false)
  // at the name's end or start
  assert.equal(lineHasName('吳 宜 其', '吳宜蓁'), true)
  assert.equal(lineHasName('襲 詩 婷', '龔詩婷'), true)
  assert.equal(lineHasName('吳 宣 其', '吳宜蓁'), false)
  // fewer than two letters it can read: only the name as written
  assert.equal(lineHasName('陳 寡 其', '陳宥蓁'), false)
  assert.equal(lineHasName('陳 宥 蓁', '陳宥蓁'), true)
  assert.equal(lineHasName('高 峰', '高峯'), false)
  // a name of letters it can read is never loose
  assert.equal(lineHasName('陳 筱 琳', '陳筱玲'), false)
  assert.equal(lineHasName('陳 玲', '陳筱玲'), false)
  // letters that are not Chinese are read as they are
  assert.equal(lineHasName('WALIS N0KAN', 'Walis Nokan'), false)
  assert.equal(lineHasName('WALIS NOKAN', 'Walis Nokan'), true)
  // which names the reader can find at all
  assert.equal(nameCanBeRead('陳筱玲'), true)
  assert.equal(nameCanBeRead('顏睿謙'), true)
  assert.equal(nameCanBeRead('陳宥蓁'), false)
  assert.equal(nameCanBeRead('高峯'), false)
  assert.equal(nameCanBeRead('陳'), false)
  assert.equal(nameCanBeRead(''), false)
})

test('the letters the reader can read: each once, the common ones among them', () => {
  const letters = [...READABLE_LETTERS]
  assert.equal(new Set(letters).size, letters.length)
  assert.ok(letters.length > 3000)
  for (const letter of '陳林黃張李王吳劉蔡楊筱玲明志豪雅婷') assert.ok(letters.includes(letter), letter)
  for (const letter of '睿宥蓁龔喆堃峯') assert.ok(!letters.includes(letter), letter)
})

test('the letters of a name a line has in their places', () => {
  assert.deepEqual(nameLettersIn('4 陳 筱 玲', '陳筱玲'), [true, true, true])
  // one misread, or lost under a reflection
  assert.deepEqual(nameLettersIn('陳 莜 玲', '陳筱玲'), [true, false, true])
  assert.deepEqual(nameLettersIn('陳 玲', '陳筱玲'), [true, false, true])
  assert.deepEqual(nameLettersIn('姓名 陳 筱 .', '陳筱玲'), [true, true, false])
  assert.deepEqual(nameLettersIn('筱 玲 1!', '陳筱玲'), [false, true, true])
  // one letter alone, letters out of order, or too far apart, say nothing
  assert.deepEqual(nameLettersIn('陳 小 明', '陳筱玲'), [false, false, false])
  assert.deepEqual(nameLettersIn('玲 筱 陳', '陳筱玲'), [false, false, false])
  assert.deepEqual(nameLettersIn('陳 大 小 玲', '陳筱玲'), [false, false, false])
  assert.deepEqual(nameLettersIn('陳 x 筱', '陳筱玲'), [false, false, false])
  // 民國 is on every 身分證: it is not the start of 王民國's name being there
  assert.deepEqual(nameLettersIn('民國 57 年 6 月 5 日', '王民國'), [false, true, true])
  assert.equal(lettersMakeName(nameLetters(['民國 57 年 6 月 5 日', '國 民 身 分 證'], '王民國'), '王民國'), false)
  // four letters, the longest run of them
  assert.deepEqual(nameLettersIn('張 簡 x 玲', '張簡筱玲'), [true, true, false, true])
  // names of two letters and names in other scripts are found whole or not at all
  assert.deepEqual(nameLettersIn('陳 玲', '陳玲'), [false, false])
  assert.deepEqual(nameLettersIn('JOHN SMITH', 'John Smith'), new Array(9).fill(false))
  // over the lines of a card (its name is read at two sizes)
  assert.deepEqual(nameLetters(['陳 莜 玲', { text: '陳 筱 珍' }], '陳筱玲'), [true, true, true])
  assert.deepEqual(nameLetters([], '陳筱玲'), [false, false, false])
})

test('the letters gathered over the frames make the name', () => {
  assert.equal(lettersMakeName([true, true, true], '陳筱玲'), true)
  assert.equal(lettersMakeName([true, false, true], '陳筱玲'), false)
  assert.equal(lettersMakeName(undefined, '陳筱玲'), false)
  assert.equal(lettersMakeName([true, true], '陳玲'), false)
  // a letter the reader cannot read need not be seen, with two that it can
  assert.equal(lettersMakeName([true, false, true], '顏睿謙'), true)
  assert.equal(lettersMakeName([true, false, false], '顏睿謙'), false)
  assert.equal(lettersMakeName([true, false, false], '陳宥蓁'), false)
  // as lineHasName has it: the letters it can read in their places
  assert.equal(lettersMakeName(nameLettersIn('顏 窒 審 謙', '顏睿謙'), '顏睿謙'), false)
  assert.equal(lettersMakeName(nameLettersIn('顏 窒 謙', '顏睿謙'), '顏睿謙'), true)

  const order = { name: '陳筱玲', birthday: '057/06/05' }
  const frame = (lines) => ({ ...matchIdCard(lines, order), letters: nameLetters(lines, order.name) })
  // a reflection over the last letter, then over the first
  let seen = idCardSeen({ name: false, birthday: false }, frame(['陳 筱 .', '民國 57 年 6 月 5 日']), order)
  assert.deepEqual(seen, { name: false, birthday: true, letters: [true, true, false] })
  assert.equal(idCardRead(seen, order), 'birthday')
  seen = idCardSeen(seen, frame(['筱 玲']), order)
  assert.deepEqual(seen, { name: true, birthday: true, letters: [true, true, true] })
  assert.equal(idCardRead(seen, order), 'name_birthday')
  // what was seen stays seen
  assert.deepEqual(idCardSeen(seen, frame([]), order), seen)
  // 陳筱琳's card never has the last letter
  seen = idCardSeen(undefined, frame(['陳 筱 琳', '民國 57 年 6 月 5 日']), order)
  seen = idCardSeen(seen, frame(['陳 筱 琳']), order)
  assert.equal(seen.name, false)
  // an order that goes by the name alone needs it on one line
  const old = { name: '陳筱玲', birthday: '' }
  seen = idCardSeen(idCardSeen(undefined, frame(['陳 筱 .']), old), frame(['筱 玲']), old)
  assert.deepEqual(seen, { name: false, birthday: false, letters: [true, true, true] })
  assert.equal(idCardSeen(seen, frame(['陳 筱 玲']), old).name, true)
})

test('print under a coloured sheen is still print; coloured print is not', () => {
  // black print and paper go by their brightest colour, as before
  assert.equal(printGrey(30, 28, 32), 32)
  assert.equal(printGrey(232, 230, 224), 232)
  // the red seal and 樣本, the photo's skin, the gold chip: never print
  assert.equal(printGrey(200, 170, 80), -1)
  assert.equal(printGrey(215, 40, 45), -1)
  assert.equal(printGrey(150, 30, 30), -1)
  assert.equal(printGrey(200, 150, 120), -1)
  assert.equal(printGrey(140, 90, 70), -1)
  // black print (30) with a green, a blue, a violet sheen over it: by its darkest colour
  assert.equal(printGrey(50, 150, 60), 50)
  assert.equal(printGrey(45, 60, 170), 45)
  assert.equal(printGrey(150, 40, 170), 40)
  // the edge of a stroke under a sheen, and the paper beside it
  assert.equal(printGrey(150, 255, 160), 150)
  assert.equal(printGrey(245, 255, 250), 255)
  // a red or a yellow sheen looks as the seal and the chip do: left for another frame
  assert.equal(printGrey(170, 50, 60), -1)
  assert.equal(printGrey(170, 165, 50), -1)

  // a line of print across a band, a green sheen over its right half
  const width = 120
  const height = 60
  const data = new Uint8ClampedArray(width * height * 4)
  const dark = (x, y) => y >= 24 && y < 34 && x % 12 < 6
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const base = dark(x, y) ? 30 : 225
      const sheen = x >= 60 ? [20, 120, 30] : [0, 0, 0]
      data.set([base + sheen[0], base + sheen[1], base + sheen[2], 255], (y * width + x) * 4)
    }
  }
  const grey = new Uint8Array(width * height)
  const paper = new Uint8Array(width * height)
  for (let i = 0; i < grey.length; i++) {
    const value = printGrey(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])
    grey[i] = value < 0 ? 255 : value
    paper[i] = value < 0 ? 1 : 0
  }
  const { bits } = printOf(grey, paper, width, height, 12)
  for (const x of [14, 38, 62, 86, 110]) {
    assert.equal(bits[28 * width + x], 0, `print at ${x}`)
    assert.equal(bits[28 * width + x + 6], 255, `paper at ${x + 6}`)
    assert.equal(bits[50 * width + x], 255)
  }
})

test('a card held in a reflection: how much of it is washed out', () => {
  const band = (width, height, pixel) => {
    const data = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...pixel(x, y), 255], (y * width + x) * 4)
    return data
  }
  // paper 225, print 30, and a reflection over a tenth of it
  const glare = glareOf(band(100, 40, (x, y) => (x >= 60 && x < 70 ? [255, 255, 255] : y === 20 ? [30, 30, 30] : [225, 222, 215])))
  assert.ok(Math.abs(glare - 0.1) < 1e-9)
  assert.ok(glare >= GLARE_SHARE)
  assert.equal(glareOf(band(100, 40, (x, y) => (y === 20 ? [30, 30, 30] : [225, 222, 215]))), 0)
  // a coloured sheen is not washed out: its print is still there
  assert.equal(glareOf(band(100, 40, (x) => (x < 50 ? [245, 255, 250] : [225, 222, 215]))), 0)
  assert.equal(glareOf(new Uint8ClampedArray(0)), 0)
})

// a grey picture, `width` × `height`, of paper (200) with print (40) where `dark(x, y)`
function picture(width, height, dark) {
  const grey = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) grey[y * width + x] = dark(x, y) ? 40 : 200
  return grey
}

test('print is what is darker than its surroundings, in shadow as in light', () => {
  const width = 120
  const height = 60
  // two bars of print; the right half of the picture in shadow (paper 110, print 25)
  const bar = (x, y) => y >= 20 && y < 30 && ((x >= 10 && x < 40) || (x >= 80 && x < 110))
  const grey = picture(width, height, bar)
  for (let y = 0; y < height; y++) for (let x = 60; x < width; x++) grey[y * width + x] = bar(x, y) ? 25 : 110
  const { bits, level } = printOf(grey, new Uint8Array(width * height), width, height, 12)
  const at = (x, y) => bits[y * width + x]
  assert.equal(at(20, 25), 0)
  assert.equal(at(95, 25), 0)
  // paper, lit or in shadow, and well away from the shadow's edge
  assert.equal(at(20, 50), 255)
  assert.equal(at(100, 50), 255)
  assert.equal(at(30, 5), 255)
  assert.ok(level[25 * width + 20] < 40)
  assert.ok(level[50 * width + 20] > 215)
  // coloured pixels are never print
  const paper = new Uint8Array(width * height)
  paper[25 * width + 20] = 1
  assert.equal(printOf(grey, paper, width, height, 12).bits[25 * width + 20], 255)
})

test('rows of print: clear of specks, the strokes of one line together', () => {
  const row = (count, value) => new Array(count).fill(value)
  // a 600-row card: specks, a line whose strokes leave a gap, a smaller line
  const share = [...row(20, 0.005), ...row(30, 0.2), ...row(4, 0), ...row(30, 0.25), ...row(40, 0), ...row(25, 0.15), ...row(10, 0)]
  const rows = rowsOfPrint(share, 600)
  assert.deepEqual(rows.map(({ top, bottom }) => [top, bottom]), [[20, 84], [124, 149]])
  assert.ok(Math.abs(rows[0].ink - (30 * 0.2 + 30 * 0.25)) < 1e-9)
  // a ruled line across the whole band does not hide a name of two letters
  const ruled = [...row(10, 0), ...row(60, 0.07), ...row(30, 0), ...row(3, 1), ...row(10, 0)]
  assert.deepEqual(rowsOfPrint(ruled, 600).map(({ top, bottom }) => [top, bottom]), [[10, 70], [100, 103]])
  assert.deepEqual(rowsOfPrint(row(50, 0), 600), [])
})

test('the name is the tallest row of a name\'s height; the lines are the smaller rows under it', () => {
  const rows = (...spans) => spans.map(([top, bottom]) => ({ top, bottom, ink: 1 }))
  // 身分證, 630 rows: the name, the birthday, the date of issue, something under it
  const idCard = rows([110, 180], [240, 282], [340, 380], [400, 440])
  let found = nameAndLines(idCard, 630)
  assert.equal(found.name, idCard[0])
  assert.deepEqual(found.lines, [idCard[1], idCard[2]])
  // a label's two lines above the name are not lines of the card's
  const labelled = rows([40, 75], [110, 180], [240, 282])
  found = nameAndLines(labelled, 630)
  assert.equal(found.name, labelled[1])
  assert.deepEqual(found.lines, [labelled[2]])
  // the photo's edge, taller than any name, and marks too small to be print
  found = nameAndLines(rows([0, 300], [310, 320]), 630)
  assert.equal(found.name, null)
  assert.deepEqual(found.lines, [])
  // no name (glare over it): the lines are still read
  const lines = rows([240, 282], [340, 380], [400, 440], [460, 500])
  found = nameAndLines(lines.map((row) => ({ ...row, bottom: row.top + 30 })), 630)
  assert.equal(found.name, null)
  assert.equal(found.lines.length, 3)
})

test('a row of print held askew is levelled by its shear', () => {
  const width = 300
  const height = 80
  const slanted = (rise) => {
    const bits = new Uint8Array(width * height).fill(255)
    for (let x = 20; x < 280; x++) {
      // blocks of print 20 rows tall, climbing `rise` per pixel across
      if (Math.floor(x / 30) % 2) continue
      const top = Math.round(30 + rise * (x - width / 2))
      for (let y = top; y < top + 20; y++) bits[y * width + x] = 0
    }
    return bits
  }
  const row = { top: 0, bottom: height }
  assert.equal(shearOf(slanted(0), width, row), 0)
  assert.ok(Math.abs(shearOf(slanted(0.06), width, row) - 0.06) < 0.011)
  assert.ok(Math.abs(shearOf(slanted(-0.04), width, row) + 0.04) < 0.011)
  // too little print to tell
  assert.equal(shearOf(new Uint8Array(width * height).fill(255), width, row), 0)
})

// ---------- the reader, with a made-up camera and Tesseract ----------

// A canvas that knows only where its picture is dark: `print(x, y)` over 0–1
// of the upright picture, and whether it was drawn turned half round
class FakeCanvas {
  width = 0
  height = 0
  print = null
  // `shine(u, v)`: where a reflection washes the picture out
  shine = null
  turned = false
  getContext() {
    const canvas = this
    let rotated = false
    return {
      translate() {},
      rotate() {
        rotated = true
      },
      setTransform() {},
      beginPath() {},
      rect() {},
      clip() {},
      fillRect() {},
      putImageData() {},
      createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
      drawImage(source) {
        if (!source.print) return
        canvas.print = source.print
        canvas.shine = source.shine
        canvas.turned = source.turned !== rotated
      },
      getImageData(left, top, width, height) {
        FakeCanvas.viewTurned = canvas.turned
        const data = new Uint8ClampedArray(width * height * 4).fill(235)
        if (canvas.print) {
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              let u = (left + x) / canvas.width
              let v = (top + y) / canvas.height
              if (canvas.turned) [u, v] = [1 - u, 1 - v]
              if (canvas.shine?.(u, v)) data.fill(255, (y * width + x) * 4, (y * width + x) * 4 + 3)
              else if (canvas.print(u, v)) data.fill(30, (y * width + x) * 4, (y * width + x) * 4 + 3)
            }
          }
        }
        return { data }
      }
    }
  }
}
// the way up of the card view the strips now being cut come from
FakeCanvas.viewTurned = false

// a 身分證 as far as its print goes: a name (three letters) and a birthday under it
const idCardPrint = (u, v) => {
  const letter = (from) => u >= from && u < from + 0.055 && (Math.floor(u * 400) + Math.floor(v * 250)) % 2 === 0
  if (v >= 0.46 && v < 0.575) return letter(0.16) || letter(0.29) || letter(0.42)
  if (v >= 0.70 && v < 0.76) return u >= 0.16 && u < 0.56 && Math.floor(u * 60) % 2 === 0
  return false
}

function fakeDesk({ wholeLines = [], print = idCardPrint, shine = null } = {}) {
  const log = []
  const original = globalThis.document
  globalThis.document = {
    createElement: () => {
      const canvas = new FakeCanvas()
      canvas.cutTurned = FakeCanvas.viewTurned
      return canvas
    }
  }
  const worker = (k) => {
    let layout = ''
    return {
      setParameters: async ({ tessedit_pageseg_mode: mode }) => {
        layout = mode
      },
      recognize: async (canvas) => {
        // a strip reads as its line when cut from the card the right way up
        const strip = layout === '7'
        const upright = strip ? !canvas.cutTurned : !canvas.turned
        const taller = canvas.height > 60
        const text = !upright ? 'x' : strip ? (taller ? '王 小 明' : '民國 96 年 1 月 2 日') : wholeLines.join('\n')
        log.push({ k, layout, strip, upright })
        return { data: { text, lines: text.split('\n').map((line) => ({ text: line })) } }
      },
      terminate: async () => {
        log.push({ k, terminated: true })
      }
    }
  }
  let made = 0
  const reader = createIdCardReader({ loadTesseract: async () => ({ createWorker: async () => worker(made++) }) })
  const card = (turned = false) => Object.assign(new FakeCanvas(), { width: 1400, height: 883, print, shine, turned })
  return { reader, log, card, restore: () => (globalThis.document = original) }
}

// what a frame of `card` has of an order's name and birthday
async function checked(desk, card, order) {
  const { name, birthday } = await desk.reader.check({ card, framed: () => card }, order)
  return { name, birthday }
}

test('the strips of a card: its name at two sizes and the lines under it', () => {
  const desk = fakeDesk()
  try {
    const view = Object.assign(new FakeCanvas(), { width: 1000, height: 631, print: idCardPrint })
    const strips = cardStrips(view)
    // the 身分證's place gives the name twice and the birthday; the 健保卡's
    // place, over the same card, the name's last letter and the birthday again
    assert.ok(strips.length >= 3, String(strips.length))
    assert.deepEqual(strips.slice(0, 3).map((strip) => strip.height), [32 + 24, 44 + 24, 30 + 24])
    // nothing printed: nothing to read
    assert.deepEqual(cardStrips(Object.assign(new FakeCanvas(), { width: 1000, height: 631, print: () => false })), [])
  } finally {
    desk.restore()
  }
})

test('the reader finds the order on the lines alone, whichever way up the card is', async () => {
  const order = { name: '王小明', birthday: '096/01/02' }
  for (const turned of [false, true]) {
    const desk = fakeDesk()
    try {
      const card = desk.card(turned)
      assert.deepEqual(await checked(desk, card, order), { name: true, birthday: true })
      // only lines were read, both ways up, one way per worker
      assert.ok(desk.log.every((entry) => entry.strip))
      assert.ok(desk.log.some((entry) => entry.upright) && desk.log.some((entry) => !entry.upright))
      assert.deepEqual([...new Set(desk.log.map((entry) => entry.k))].sort(), [0, 1])
      // the way up is known now: the next frame reads the lines that way only
      desk.log.length = 0
      assert.deepEqual(await checked(desk, card, order), { name: true, birthday: true })
      assert.ok(desk.log.length > 0 && desk.log.every((entry) => entry.strip && entry.upright))
      // another buyer's order is not on this card
      assert.deepEqual(await checked(desk, card, { name: '王大明', birthday: '096/01/03' }), { name: false, birthday: false })
      await desk.reader.terminate()
    } finally {
      desk.restore()
    }
  }
})

test('the reader tells which letters of the name a frame has, and a card held in a reflection', async () => {
  const order = { name: '王小華', birthday: '096/01/02' }
  const desk = fakeDesk()
  try {
    const card = desk.card()
    // the card reads 王 小 明: two letters of 王小華 in their places
    let found = await desk.reader.check({ card, framed: () => card }, order)
    assert.deepEqual(found, { name: false, birthday: true, letters: [true, true, false], glare: false })
    await desk.reader.terminate()
  } finally {
    desk.restore()
  }
  // a reflection over the card's lower left
  const washed = fakeDesk({ shine: (u, v) => u < 0.5 && v > 0.6 })
  try {
    const card = washed.card()
    const view = Object.assign(new FakeCanvas(), { width: 1000, height: 631, print: card.print, shine: card.shine })
    assert.ok(cardPrint(view).glare >= GLARE_SHARE)
    assert.equal((await washed.reader.check({ card, framed: () => card }, order)).glare, true)
    assert.equal((await washed.reader.read({ card, framed: () => card })).glare, true)
    await washed.reader.terminate()
  } finally {
    washed.restore()
  }
})

test('the reader reads the whole card when the lines have nothing', async () => {
  const desk = fakeDesk({ wholeLines: ['姓名 李小華', '出生年月日 民國 95 年 8 月 17 日'] })
  try {
    const card = desk.card()
    const order = { name: '李小華', birthday: '095/08/17' }
    assert.deepEqual(await checked(desk, card, order), { name: true, birthday: true })
    const whole = desk.log.filter((entry) => !entry.strip)
    assert.deepEqual(whole.map((entry) => entry.layout).sort(), ['11', '4'])
    // with no order shown: the dates on the card, and its lines for the name
    const seen = await desk.reader.read({ card, framed: () => card })
    assert.deepEqual(seen.dates, ['096/01/02'])
    assert.ok(seen.lines.some((line) => lineHasName(line, '王小明')))
    await desk.reader.terminate()
    assert.equal(desk.log.filter((entry) => entry.terminated).length, 2)
  } finally {
    desk.restore()
  }
})

test('lines that have the name but not the birthday are not enough: the whole card is read too', async () => {
  // a card whose birthday is not where the lines are looked for
  const desk = fakeDesk({ wholeLines: ['89/01/01'], print: (u, v) => v < 0.6 && idCardPrint(u, v) })
  try {
    const card = desk.card()
    const order = { name: '王小明', birthday: '089/01/01' }
    assert.deepEqual(await checked(desk, card, order), { name: true, birthday: true })
    assert.ok(desk.log.some((entry) => entry.strip) && desk.log.some((entry) => !entry.strip))
    // an order that goes by the name alone has all it needs in the lines
    desk.log.length = 0
    assert.deepEqual(await checked(desk, card, { name: '王小明', birthday: '' }), { name: true, birthday: false })
    assert.ok(desk.log.every((entry) => entry.strip))
    await desk.reader.terminate()
  } finally {
    desk.restore()
  }
})
