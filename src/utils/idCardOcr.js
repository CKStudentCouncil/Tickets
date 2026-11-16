// 身分證／健保卡 at the pickup desk: the camera reads the card (in the
// browser; the picture never leaves the device) and looks for the name and
// birthday of the order shown. It only ever says "this is on the card": a
// card it cannot read is compared by eye, with 已核對證件
// (src/utils/pickupChecks.js). With no order shown, the dates on the card
// find the buyer's orders (findStudentOrders' `birthdays`), and the one
// whose name is on the card too is opened, as a student card's 學號 does.
//
// What the cards print (民國 years, as buyers give their birthday at
// checkout, src/utils/birthday.js):
//   身分證  出生年月日 民國 57 年 6 月 5 日 (and 發證日期, another date)
//   健保卡  89/01/01 under the name and the ID number
// so a birthday is on the card when one line of text has its year, month
// and day as three numbers in a row. The name is on the card when a line has
// its letters in order; Tesseract cannot read every letter of a name, and
// those it cannot (ocrLetters.js) are not held against the card.
//
// Both cards shine: the 身分證's laminate and its colour-shifting patch, the
// 健保卡's gloss. That light is only ever added to the card's own, so print
// under a coloured sheen is still dark in the colours the sheen has little
// of (printGrey), and only where the camera is washed out to white is it
// gone (glareOf: staff are asked to tilt the card). A reflection moves from
// frame to frame and the print does not, so the letters of a name are
// gathered over the frames (nameLetters, idCardSeen).
import { cleanBirthday, nameKeyOf } from './birthday.js'
import { READABLE_LETTERS } from './ocrLetters.js'
import { wipeLongRuns } from './studentIdOcr.js'

// [year, month, day] of a birthday as cleanBirthday gives it (095/08/17)
export function birthdayParts(birthday) {
  const match = /^(\d{3})\/(\d{2})\/(\d{2})$/.exec(String(birthday || ''))
  return match ? match.slice(1).map(Number) : null
}

const numbersIn = (text) => (text.match(/\d+/g) || []).map(Number)

// a line's numbers as read, and with digits the reader spaced apart put back
// together ("5 7 年 6 月 5 日"); a date read without its 年 月 keeps the first
function readingsOf(text) {
  const line = String(text || '').normalize('NFKC')
  return [numbersIn(line), numbersIn(line.replace(/(\d) +(?=\d)/g, '$1'))]
}

// whether a line of card text has the birthday's three numbers in a row
export function lineHasBirthday(text, parts) {
  if (!parts) return false
  return readingsOf(text).some((numbers) => numbers.some((_, i) => parts.every((part, k) => numbers[i + k] === part)))
}

const MIN_CARD_YEAR = 20
// findStudentOrders takes this many dates (MAX_BIRTHDAYS in functions/lib/studentCards.js)
export const MAX_CARD_DATES = 4

// The 民國 dates the lines of a card have, as yyy/mm/dd: the birthday, and
// on a 身分證 the date of issue too. Three numbers in a row on one line that
// are a real date up to today (`now`); the numbers of one date are not
// counted into the next (94 年 7 月 1 日 … 5 is not also 7/1/5)
export function datesIn(lines, now = new Date()) {
  const dates = new Set()
  for (const line of lines || []) {
    for (const numbers of readingsOf(line?.text ?? line)) {
      for (let i = 0; i + 2 < numbers.length; i++) {
        // digits read apart make small "years" (5 7 年 6 月 5 日 as 5/7/6):
        // nobody at the desk was born before 民國 20
        const date = numbers[i] >= MIN_CARD_YEAR ? cleanBirthday(numbers.slice(i, i + 3).join('/'), now) : ''
        if (!date) continue
        dates.add(date)
        i += 2
      }
    }
  }
  return [...dates].slice(0, MAX_CARD_DATES)
}

// Letters the reader can read: the Chinese ones measured (READABLE_LETTERS),
// and any that is not Chinese
const readableLetters = new Set(READABLE_LETTERS)
const canRead = (letter) => readableLetters.has(letter) || !/\p{Script=Han}/u.test(letter)

// whether a line of card text has the buyer's name: its letters, in order,
// whatever the reader put between them. A letter the reader cannot read (睿,
// 宥, 喆: ocrLetters.js) is taken as read whatever stands in its place, one
// letter or none, as long as two letters of the name are ones it can read:
// 顏睿謙 is on a card read as 顏窒謙, and 陳宥蓁 goes by eye
export function lineHasName(text, name) {
  const wanted = [...nameKeyOf(name)]
  if (wanted.length < 2) return false
  const key = nameKeyOf(text)
  if (key.includes(wanted.join(''))) return true
  const sure = wanted.map(canRead)
  if (sure.every(Boolean) || sure.filter(Boolean).length < 2) return false
  const read = [...key]
  const fits = (i, j) => {
    if (i === wanted.length) return true
    if (sure[i]) return read[j] === wanted[i] && fits(i + 1, j + 1)
    return (j < read.length && fits(i + 1, j + 1)) || fits(i + 1, j)
  }
  return read.some((_, start) => fits(0, start))
}

// whether the reader can find the name on a card at all: two letters of it,
// at least, that it can read. A name it cannot find is compared by eye
export function nameCanBeRead(name) {
  return [...nameKeyOf(name)].filter(canRead).length >= 2
}

const isHan = (letter) => /\p{Script=Han}/u.test(letter)

// Which letters of the buyer's name a line of card text has in their places,
// one true or false for each: the longest run of them, two at least, found
// in order with no more between two than the name has there (陳筱玲 in
// "陳 莜 玲" and in "陳 玲": the first and the last). A reflection hides a
// letter in one frame and another in the next, so these are gathered over
// the frames (idCardSeen). Only for names of three Chinese letters or more:
// two letters must be on one line anyway, and two letters of a name in
// another script say little
export function nameLettersIn(text, name) {
  const wanted = [...nameKeyOf(name)]
  const none = wanted.map(() => false)
  if (wanted.length < 3 || !wanted.every(isHan)) return none
  const read = [...nameKeyOf(text)]
  // chains[i][j]: the longest such run that ends with the name's letter i at j
  const chains = wanted.map(() => new Array(read.length).fill(null))
  let best = []
  for (let i = 0; i < wanted.length; i++) {
    for (let j = 0; j < read.length; j++) {
      if (read[j] !== wanted[i]) continue
      let chain = [i]
      for (let a = 0; a < i; a++) {
        for (let b = Math.max(0, j - (i - a)); b < j; b++) {
          const before = chains[a][b]
          if (before && before.length + 1 > chain.length) chain = [...before, i]
        }
      }
      chains[i][j] = chain
      if (chain.length > best.length) best = chain
    }
  }
  if (best.length < 2) return none
  return wanted.map((_, i) => best.includes(i))
}

// the same over all the lines of a card
export function nameLetters(lines, name) {
  const seen = [...nameKeyOf(name)].map(() => false)
  for (const line of lines || []) {
    nameLettersIn(String(line?.text ?? line ?? ''), name).forEach((found, i) => {
      if (found) seen[i] = true
    })
  }
  return seen
}

// whether the letters gathered (nameLetters) make the whole name: each seen
// in its place, but for those the reader cannot read, as lineHasName has it
export function lettersMakeName(letters, name) {
  const wanted = [...nameKeyOf(name)]
  if (wanted.length < 3 || letters?.length !== wanted.length) return false
  const sure = wanted.map(canRead)
  if (sure.filter(Boolean).length < 2) return false
  return wanted.every((_, i) => letters[i] || !sure[i])
}

// What the frames so far have of an order, with one more frame's `found`
// (check()): { name, birthday, letters }. The name is on the card when one
// line has it, or when the frames between them have each of its letters in
// its place. That only for an order with a birthday, which the card must
// have as well: an order that goes by the name alone needs it on one line
export function idCardSeen(seen, found, { name = '', birthday = '' } = {}) {
  const size = [...nameKeyOf(name)].length
  const letters = Array.from({ length: size }, (_, i) => !!(seen?.letters?.[i] || found?.letters?.[i]))
  return {
    name: !!(seen?.name || found?.name) || (!!birthdayParts(birthday) && lettersMakeName(letters, name)),
    birthday: !!(seen?.birthday || found?.birthday),
    letters
  }
}

// { name, birthday }: what of the order's name and birthday the lines of a
// card have. `birthday` '' (orders placed before it was asked for): never
export function matchIdCard(lines, { name = '', birthday = '' } = {}) {
  const parts = birthdayParts(birthday)
  const texts = (lines || []).map((line) => String(line?.text ?? line ?? ''))
  return {
    name: texts.some((text) => lineHasName(text, name)),
    birthday: texts.some((text) => lineHasBirthday(text, parts))
  }
}

// 'name_birthday' | 'birthday' | 'name' | '': what a read is worth for an
// order. With a birthday on the order the card must have it; an order
// without one goes by the name alone
export function idCardRead(match, { birthday = '' } = {}) {
  if (birthdayParts(birthday)) return match.birthday ? (match.name ? 'name_birthday' : 'birthday') : ''
  return match.name ? 'name' : ''
}

// ---------- reading ----------

// What the scanner shows as the card's place: 84% of the picture's width in
// the 85.6 × 54 mm shape, in the middle (StudentCardScanner's .card-frame
// over a 4:3 viewfinder that crops the video to fill it). The card is cut
// from there when its outline was not found
export function framedCard(source) {
  const width = source.videoWidth || source.width
  const height = source.videoHeight || source.height
  const shownWidth = Math.min(width, (height * 4) / 3)
  const w = Math.min(width, shownWidth * 0.84 * 1.06)
  const h = Math.min(height, (w * 54) / 85.6)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w)
  canvas.height = Math.round(h)
  canvas.getContext('2d').drawImage(source, (width - w) / 2, (height - h) / 2, w, h, 0, 0, canvas.width, canvas.height)
  return canvas
}

// The card `width` wide, upright or turned half round; `grey`: as dark as
// its print is (printGrey), coloured print (the red 樣本 and seal, the
// photo's skin) turned white
function cardView(card, { width, turn, grey }) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = Math.round((width * card.height) / card.width)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.imageSmoothingQuality = 'high'
  if (turn) {
    context.translate(canvas.width, canvas.height)
    context.rotate(Math.PI)
  }
  context.drawImage(card, 0, 0, canvas.width, canvas.height)
  if (grey) {
    context.setTransform(1, 0, 0, 1, 0, 0)
    const image = context.getImageData(0, 0, canvas.width, canvas.height)
    const d = image.data
    for (let p = 0; p < d.length; p += 4) {
      const dark = printGrey(d[p], d[p + 1], d[p + 2])
      d[p] = d[p + 1] = d[p + 2] = dark < 0 ? 255 : dark
    }
    context.putImageData(image, 0, 0)
  }
  return canvas
}

// ---------- the lines of print ----------
// Read with the whole card, a name is often lost among the background
// pattern, the labels and the photo, and Tesseract misreads print much
// larger or smaller than about 30 px: the 健保卡's name is three times the
// height of its birthday. So the lines the desk needs are cut out of the
// card and read one at a time, each at that size: the name, and the two
// smaller lines under it (身分證: the birthday and the date of issue; 健保卡:
// the ID number and the birthday).
//
// Where they are on the upright card (0–1 of its width and height), with
// room for a card held a little off the frame. `band`: where print is looked
// for; `rows`: the columns the rows are found by, clear of the labels on the
// left and the photo on the right; `reach`: how wide a gap between letters
// still belongs to the name, in line heights (the 身分證 spaces a name's
// letters a letter apart, the 健保卡 sets them tight and the photo is near)
export const CARD_PRINT = [
  { band: [0.10, 0.28, 0.62, 0.97], rows: [0.26, 0.50], reach: 1.6 }, // 身分證
  { band: [0.27, 0.27, 0.74, 0.90], rows: [0.40, 0.58], reach: 0.4 } //  健保卡
]
const PRINT_CARD_WIDTH = 1000 // px of the card the lines are cut from
// px of a line as read. The name is read at two sizes: a letter misread at
// one is often read at the other
const NAME_HEIGHTS = [32, 44]
const LINE_HEIGHT = 30
const LINE_REACH = 1.6
const STRIP_MARGIN = 12

// Black print among its surroundings (Sauvola's threshold): each pixel of
// `grey` (0–255) against the mean and spread of those around it, `radius`
// each way, so a shadow or a glare across the card does not hide the print
// and plain paper stays white. `paper` marks pixels that are never print
// (coloured ones). Gives `bits` (0 print, 255 paper, as studentIdOcr.js has
// them) and `level`, the same with a soft edge, which reads better
export function printOf(grey, paper, width, height, radius, k = 0.34) {
  const across = width + 1
  const sums = new Float64Array(across * (height + 1))
  const squares = new Float64Array(across * (height + 1))
  for (let y = 0; y < height; y++) {
    let rowSum = 0
    let rowSquares = 0
    for (let x = 0; x < width; x++) {
      const v = grey[y * width + x]
      rowSum += v
      rowSquares += v * v
      sums[(y + 1) * across + x + 1] = sums[y * across + x + 1] + rowSum
      squares[(y + 1) * across + x + 1] = squares[y * across + x + 1] + rowSquares
    }
  }
  const bits = new Uint8Array(width * height).fill(255)
  const level = new Uint8Array(width * height).fill(255)
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius)
    const y1 = Math.min(height, y + radius + 1)
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (paper[i]) continue
      const x0 = Math.max(0, x - radius)
      const x1 = Math.min(width, x + radius + 1)
      const count = (y1 - y0) * (x1 - x0)
      const sum = sums[y1 * across + x1] - sums[y0 * across + x1] - sums[y1 * across + x0] + sums[y0 * across + x0]
      const square = squares[y1 * across + x1] - squares[y0 * across + x1] - squares[y1 * across + x0] + squares[y0 * across + x0]
      const mean = sum / count
      const spread = Math.sqrt(Math.max(0, square / count - mean * mean))
      const threshold = mean * (1 + k * (spread / 128 - 1))
      if (grey[i] <= threshold) bits[i] = 0
      const edge = Math.max(4, (mean - threshold) / 2)
      level[i] = Math.max(0, Math.min(255, Math.round(128 + ((grey[i] - threshold) / edge) * 127)))
    }
  }
  return { bits, level }
}

// Rows of print, top to bottom: { top, bottom, ink } (bottom exclusive; ink:
// how much print), from the share of each row that is print (0–1). A row
// counts with a clear share of the fullest row's print, and rows a hair
// apart (the strokes of one line of letters) are one
export function rowsOfPrint(share, cardHeight) {
  const limit = Math.max(0.015, Math.min(0.3, Math.max(0, ...share)) * 0.12)
  const rows = []
  let start = -1
  for (let y = 0; y <= share.length; y++) {
    const on = y < share.length && share[y] > limit
    if (on && start < 0) start = y
    if (!on && start >= 0) {
      const last = rows[rows.length - 1]
      if (last && start - last.bottom < cardHeight * 0.015) last.bottom = y
      else rows.push({ top: start, bottom: y, ink: 0 })
      start = -1
    }
  }
  for (const row of rows) for (let y = row.top; y < row.bottom; y++) row.ink += share[y]
  return rows
}

// { name, lines } among the rows of a card's print: the name is the tallest
// row of a name's height (the largest print in its band on both cards), the
// lines the first two smaller rows under it — or the first three of that
// size when no name is found (glare over it), so a birthday is still read
export function nameAndLines(rows, cardHeight) {
  const tall = (row) => row.bottom - row.top
  const name =
    rows
      .filter((row) => tall(row) >= cardHeight * 0.055 && tall(row) <= cardHeight * 0.22)
      .sort((a, b) => tall(b) - tall(a) || b.ink - a.ink)[0] || null
  const lines = rows
    .filter((row) => row !== name && tall(row) >= cardHeight * 0.028 && tall(row) <= cardHeight * 0.1)
    .filter((row) => !name || (row.top >= name.bottom && tall(row) < tall(name) * 0.85))
    .slice(0, name ? 2 : 3)
  return { name, lines }
}

// How far a row of print climbs per pixel across (a card held a little
// askew): the shear, up to 0.1 either way, that makes the row lowest
export function shearOf(bits, width, row) {
  const xs = []
  const ys = []
  for (let y = row.top; y < row.bottom; y++) {
    for (let x = 0; x < width; x++) {
      if (bits[y * width + x] !== 0) continue
      xs.push(x)
      ys.push(y)
    }
  }
  if (xs.length < 40) return 0
  const middle = width / 2
  // the rows between which all but the outermost 2% of the print lies
  const spanAt = (shear) => {
    const counts = new Map()
    for (let i = 0; i < xs.length; i++) {
      const y = Math.round(ys[i] - shear * (xs[i] - middle))
      counts.set(y, (counts.get(y) || 0) + 1)
    }
    const rows = [...counts.keys()].sort((a, b) => a - b)
    const skip = xs.length * 0.02
    let low = 0
    let high = rows.length - 1
    for (let passed = counts.get(rows[low]); low < high && passed < skip; passed += counts.get(rows[low])) low++
    for (let passed = counts.get(rows[high]); high > low && passed < skip; passed += counts.get(rows[high])) high--
    return rows[high] - rows[low]
  }
  let best = 0
  let bestSpan = spanAt(0)
  for (let step = 1; step <= 10; step++) {
    for (const shear of [step / 100, -step / 100]) {
      const span = spanAt(shear)
      if (span < bestSpan - 0.5) {
        bestSpan = span
        best = shear
      }
    }
  }
  return best
}

// Where one row of a band's print is: { first, last, top, bottom, shear }, the
// columns of the print that belongs to it and, once levelled by its shear,
// its rows. `from`–`to`: the columns the row was found by; `reach`: the
// widest gap (in row heights) the print is followed across from there;
// `name`: small print before the row's own (the 姓名 label) is left out.
// null: no print
function rowBox({ bits, width }, row, { from, to, reach, name }) {
  const columns = new Array(width).fill(0)
  for (let y = row.top; y < row.bottom; y++) {
    for (let x = 0; x < width; x++) if (bits[y * width + x] === 0) columns[x]++
  }
  const inked = (x) => columns[x] >= 2
  let first = from
  while (first < to && !inked(first)) first++
  if (first >= to) return null
  let last = first
  const far = (row.bottom - row.top) * reach
  for (let x = first, gap = 0; x >= 0 && gap <= far; x--) {
    if (inked(x)) {
      first = x
      gap = 0
    } else gap++
  }
  for (let x = last, gap = 0; x < width && gap <= far; x++) {
    if (inked(x)) {
      last = x
      gap = 0
    } else gap++
  }
  // marks before the name that are clearly shorter than it
  while (name) {
    let end = first
    while (end <= last && columns[end] > 0) end++
    if (end > last || end >= from) break
    let top = row.bottom
    let bottom = row.top
    for (let y = row.top; y < row.bottom; y++) {
      for (let x = first; x < end; x++) {
        if (bits[y * width + x] !== 0) continue
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
    }
    if (bottom - top + 1 >= (row.bottom - row.top) * 0.72) break
    first = end
    while (first <= last && columns[first] === 0) first++
  }
  if (first > last) return null
  const shear = shearOf(bits, width, row)
  let top = Infinity
  let bottom = -Infinity
  for (let y = row.top; y < row.bottom; y++) {
    for (let x = first; x <= last; x++) {
      if (bits[y * width + x] !== 0) continue
      const levelled = y - shear * (x - width / 2)
      top = Math.min(top, levelled)
      bottom = Math.max(bottom, levelled)
    }
  }
  return bottom < top ? null : { first, last, top, bottom, shear }
}

// A row's print (rowBox) as a strip to read: cut from `print`, the band's
// print as a picture, levelled, `lineHeight` px tall with a white margin
function stripOf(print, { first, last, top, bottom, shear }, lineHeight) {
  const scale = lineHeight / (bottom - top + 7)
  const strip = document.createElement('canvas')
  strip.width = Math.round((last - first + 11) * scale) + STRIP_MARGIN * 2
  strip.height = lineHeight + STRIP_MARGIN * 2
  const context = strip.getContext('2d')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, strip.width, strip.height)
  context.imageSmoothingQuality = 'high'
  context.beginPath()
  context.rect(STRIP_MARGIN, STRIP_MARGIN, strip.width - STRIP_MARGIN * 2, lineHeight)
  context.clip()
  // strip x = margin + (x - first + 5) * scale
  // strip y = margin + (y - shear * (x - middle) - top + 3) * scale
  context.setTransform(
    scale,
    -shear * scale,
    0,
    scale,
    STRIP_MARGIN - (first - 5) * scale,
    STRIP_MARGIN + ((shear * print.width) / 2 - top + 3) * scale
  )
  context.drawImage(print, 0, 0)
  return strip
}

// Coloured print (the red seal and 樣本, logos, the photo's skin, the
// pattern) is not the black print the desk reads
const coloured = (max, spread) => max > 90 && spread > 35 && spread > max * 0.25

// How dark a pixel is as print, 0–255, or -1 for one that is never print.
// Black print is dark in every colour, so a pixel goes by its brightest —
// which leaves the cards' coloured print, all of it warm (the red seal and
// 樣本, the photo's skin, the 健保卡's gold chip), as light as paper, and
// what is warm and still dark there is taken for paper too. The cool
// colours are light added to the card: its laminate and its
// colour-shifting patch shine in one colour at a time, and the print under
// that looks coloured (30,30,30 under a green sheen: 50,150,60) while it is
// as dark as ever in the colours the sheen has little of. So a green, blue
// or violet pixel goes by its darkest colour, the edges of a letter's
// strokes as the strokes themselves. Red through yellow cannot: such a
// sheen over print looks as the seal does, and is read in another frame,
// where the light falls otherwise
export function printGrey(r, g, b) {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const spread = max - min
  if (!coloured(max, spread)) return max
  const warm = r === max && (g >= b || b - g <= spread * 0.5)
  return warm ? -1 : min
}

// A reflection the camera is washed out by: every colour at its brightest
const WASHED = 253
// this much of where the print is looked for washed out: the card is held
// in a reflection, or the picture is bright all over (a 健保卡's middle is
// near white). Which of the two cannot be told, so the desk says so only
// when the frame did not give all it needs
export const GLARE_SHARE = 0.04

// How much of a band of the card (its pixels, RGBA) is washed out, 0–1
export function glareOf(data) {
  let washed = 0
  for (let p = 0; p < data.length; p += 4) {
    if (Math.min(data[p], data[p + 1], data[p + 2]) >= WASHED) washed++
  }
  return data.length ? washed / (data.length / 4) : 0
}

// The lines of an upright card (any width) as strips to read, for both
// cards' places (CARD_PRINT): black on white, one line each
export function cardStrips(card) {
  return cardPrint(card).strips
}

// { strips, glare }: the strips (cardStrips), and how much of where they
// are looked for is washed out by a reflection (glareOf), the more of the
// two cards' places
export function cardPrint(card) {
  const context = card.getContext('2d', { willReadFrequently: true })
  const strips = []
  let glare = 0
  for (const { band, rows: columns, reach } of CARD_PRINT) {
    const left = Math.round(band[0] * card.width)
    const top = Math.round(band[1] * card.height)
    const width = Math.min(card.width, Math.round(band[2] * card.width)) - left
    const height = Math.min(card.height, Math.round(band[3] * card.height)) - top
    if (width < 8 || height < 8) continue
    const d = context.getImageData(left, top, width, height).data
    glare = Math.max(glare, glareOf(d))
    // as dark as its print is (printGrey), so only black-ish print is dark
    const grey = new Uint8Array(width * height)
    const paper = new Uint8Array(width * height)
    for (let i = 0, p = 0; i < grey.length; i++, p += 4) {
      const dark = printGrey(d[p], d[p + 1], d[p + 2])
      if (dark < 0) {
        grey[i] = Math.max(d[p], d[p + 1], d[p + 2])
        paper[i] = 1
      } else grey[i] = dark
    }
    const { bits, level } = printOf(grey, paper, width, height, Math.round(card.height * 0.07))
    // ruled lines and the photo's edge are not letters
    const kept = bits.slice()
    wipeLongRuns(bits, width, height, Math.round(card.width * 0.16))
    for (let i = 0; i < bits.length; i++) if (bits[i] !== kept[i]) level[i] = 255
    const from = Math.max(0, Math.round(columns[0] * card.width) - left)
    const to = Math.min(width, Math.round(columns[1] * card.width) - left)
    if (to <= from) continue
    const share = new Array(height).fill(0)
    for (let y = 0; y < height; y++) {
      let count = 0
      for (let x = from; x < to; x++) if (bits[y * width + x] === 0) count++
      share[y] = count / (to - from)
    }
    const { name, lines } = nameAndLines(rowsOfPrint(share, card.height), card.height)
    const found = { bits, width }
    const boxes = [
      ...(name ? NAME_HEIGHTS.map((lineHeight) => ({ row: name, lineHeight, reach, name: true })) : []),
      ...lines.map((row) => ({ row, lineHeight: LINE_HEIGHT, reach: LINE_REACH, name: false }))
    ]
    // the band's print as a picture, made once there is a row to cut from it
    let print = null
    let lastRow = null
    let box = null
    for (const { row, lineHeight, ...where } of boxes) {
      if (row !== lastRow) box = rowBox(found, row, { from, to, ...where })
      lastRow = row
      if (!box) continue
      if (!print) {
        print = document.createElement('canvas')
        print.width = width
        print.height = height
        const printContext = print.getContext('2d')
        const image = printContext.createImageData(width, height)
        for (let i = 0, p = 0; i < level.length; i++, p += 4) {
          image.data[p] = image.data[p + 1] = image.data[p + 2] = level[i]
          image.data[p + 3] = 255
        }
        printContext.putImageData(image, 0, 0)
      }
      strips.push(stripOf(print, box, lineHeight))
    }
  }
  return { strips, glare }
}

// When the lines have nothing (the card held far off the frame, a card laid
// out another way), the whole card is read, twice: grey as one column of
// text, and in colour as scattered words. Between them these gave the name
// and the birthday of both sample cards
const PASSES = [
  { grey: true, layout: '4' },
  { grey: false, layout: '11' }
]
const LINE_LAYOUT = '7' // one line of text

// Reads cards with Tesseract's Traditional Chinese model (1.7 MB, cached by
// the browser), loaded when the desk first needs it
export function createIdCardReader({
  // the whole card is read this wide, one after the other: small is quick,
  // and a size that misses a line is often followed by one that reads it
  widths = [700, 1000],
  loadTesseract = () => import('tesseract.js').then((module) => module.default || module)
} = {}) {
  let workersPromise = null
  // which picture of the card is read, and which way up: the one that read
  // something last time, or after a miss the next one
  let attempt = -1
  let known = false
  let calls = 0
  // how each worker was last told to take a picture's text
  let layouts = []

  function getWorkers() {
    workersPromise ||= loadTesseract()
      .then((Tesseract) => Promise.all(PASSES.map(() => Tesseract.createWorker('chi_tra', 1))))
      .catch((error) => {
        workersPromise = null
        throw error
      })
    return workersPromise
  }

  async function setLayout(workers, k, layout) {
    if (layouts[k] === layout) return
    layouts[k] = layout
    await workers[k].setParameters({ tessedit_pageseg_mode: layout })
  }

  // The lines of the picture's print, read one by one, for each way up asked
  // for: [lines of turns[0], lines of turns[1]], each with its `glare` (how
  // much of that view's print is washed out). The workers share the lines
  async function readLines(workers, picture, turns) {
    const jobs = workers.map(() => [])
    const glares = turns.map(() => 0)
    turns.forEach((turn, t) => {
      let strips = []
      try {
        const print = cardPrint(cardView(picture, { width: PRINT_CARD_WIDTH, turn, grey: false }))
        strips = print.strips
        glares[t] = print.glare
      } catch {
        // a picture too small to cut: the whole card is read instead
      }
      strips.forEach((strip, i) => jobs[(turns.length > 1 ? t : i) % jobs.length].push({ t, strip }))
    })
    const lines = turns.map(() => [])
    await Promise.all(jobs.map(async (list, k) => {
      if (!list.length) return
      await setLayout(workers, k, LINE_LAYOUT)
      for (const { t, strip } of list) {
        const { data } = await workers[k].recognize(strip)
        const text = String(data.text || '').trim()
        if (text) lines[t].push(text)
      }
    }))
    return lines.map((list, t) => Object.assign(list, { glare: glares[t] }))
  }

  // One camera frame read: { lines, glare }, its lines of text and whether
  // its print is washed out by a reflection (GLARE_SHARE). `card`: the card flattened by
  // the student card reader (landscape, either way up), or null when it
  // found no outline, or a wrong one (a light card on a light desk: the
  // photo alone); `framed()`: the middle of the frame, where staff are asked
  // to hold it (framedCard). `hit(lines)`: whether the lines have something
  // of what is looked for, so this frame's picture and way up are kept for
  // the next; `enough(lines)`: whether they have all the desk needs, so the
  // whole card need not be read as well. One call at a time
  async function look({ card = null, framed }, hit, enough) {
    const workers = await getWorkers()
    const ways = [
      ...(card ? [{ source: () => card, turn: 0 }] : []),
      { source: framed, turn: 0 },
      ...(card ? [{ source: () => card, turn: 180 }] : []),
      { source: framed, turn: 180 }
    ]
    if (!known) attempt += 1
    const at = attempt % ways.length
    const picture = ways[at].source()
    // the lines of print first, both ways up until it is known which: a
    // card held upside down is read in the same frame
    let turn = ways[at].turn
    const turns = known ? [turn] : [turn, (turn + 180) % 360]
    const read = await readLines(workers, picture, turns)
    const found = read.findIndex((lines) => hit(lines))
    if (found > 0) {
      // the same picture the other way up is half the ways further on
      attempt = (at + ways.length / 2) % ways.length
      turn = turns[found]
    }
    let lines = [...read[Math.max(0, found)]]
    // the way up not known: the more washed out of the two
    const glare = (found >= 0 ? read[found].glare : Math.max(...read.map((list) => list.glare))) >= GLARE_SHARE
    if (found >= 0 && enough(lines)) {
      known = true
      return { lines, glare }
    }
    // not all in the lines (the card held far off the frame, a card laid
    // out another way): the whole card
    const width = widths[calls++ % widths.length]
    const readings = await Promise.all(PASSES.map(async (pass, k) => {
      await setLayout(workers, k, pass.layout)
      return workers[k].recognize(cardView(picture, { width, turn, grey: pass.grey }))
    }))
    lines = [...lines, ...readings.flatMap(({ data }) => data.lines.map((line) => line.text.trim()).filter(Boolean))]
    known = found >= 0 || hit(lines)
    return { lines, glare }
  }

  // `expected`: { name, birthday } of the order shown. Resolves
  // { name, birthday, letters, glare }: what of them this frame's card has,
  // which letters of the name it has in their places (nameLetters, gathered
  // over the frames by idCardSeen), and whether the card is held in a
  // reflection. The lines are enough once they have what the read goes by
  // (idCardRead): the birthday, or for an order without one the name
  async function check(sources, expected) {
    const match = (lines) => matchIdCard(lines, expected)
    const some = (lines) => match(lines).name || match(lines).birthday
    const { lines, glare } = await look(sources, some, (lines) => idCardRead(match(lines), expected) !== '')
    return { ...match(lines), letters: nameLetters(lines, expected?.name), glare }
  }

  // No order shown: { lines, dates, glare } of this frame's card, the dates
  // on it (datesIn) for finding its buyer's orders
  async function read(sources) {
    const dated = (lines) => datesIn(lines).length > 0
    const { lines, glare } = await look(sources, dated, dated)
    return { lines, dates: datesIn(lines), glare }
  }

  return {
    ready: () => getWorkers().then(() => true),
    check,
    read,
    terminate: async () => {
      const pending = workersPromise
      workersPromise = null
      layouts = []
      if (pending) await pending.then((workers) => Promise.all(workers.map((worker) => worker.terminate()))).catch(() => {})
    }
  }
}
