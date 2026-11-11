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
// and day as three numbers in a row.
import { cleanBirthday, nameKeyOf } from './birthday.js'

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

// whether a line of card text has the buyer's name: its letters, in order,
// whatever the reader put between them
export function lineHasName(text, name) {
  const wanted = nameKeyOf(name)
  return wanted.length >= 2 && nameKeyOf(text).includes(wanted)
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

// The card `width` wide, upright or turned half round; `grey`: coloured
// print (the red 樣本 and seal, logos, the photo's skin) turned white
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
      const max = Math.max(d[p], d[p + 1], d[p + 2])
      const spread = max - Math.min(d[p], d[p + 1], d[p + 2])
      d[p] = d[p + 1] = d[p + 2] = max > 90 && spread > 35 && spread > max * 0.25 ? 255 : max
    }
    context.putImageData(image, 0, 0)
  }
  return canvas
}

// Two readings of the card, which between them gave the name and the
// birthday of both sample cards: grey as one column of text (身分證: both;
// 健保卡: the birthday), and in colour as scattered words (健保卡: the large
// name). Each has a worker of its own, so a frame takes as long as one
const PASSES = [
  { grey: true, layout: '4' },
  { grey: false, layout: '11' }
]

// Reads cards with Tesseract's Traditional Chinese model (1.7 MB, cached by
// the browser), loaded when the desk first needs it
export function createIdCardReader({
  // the card is read this wide, one after the other: small is quick, and a
  // size that misses the large name of a 健保卡 is often followed by one
  // that reads it
  widths = [700, 1000],
  loadTesseract = () => import('tesseract.js').then((module) => module.default || module)
} = {}) {
  let workersPromise = null
  // which picture of the card is read, and which way up: the one that read
  // something last time, or after a miss the next one
  let attempt = -1
  let known = false
  let calls = 0

  function getWorkers() {
    workersPromise ||= loadTesseract()
      .then((Tesseract) => Promise.all(PASSES.map(async (pass) => {
        const worker = await Tesseract.createWorker('chi_tra', 1)
        await worker.setParameters({ tessedit_pageseg_mode: pass.layout })
        return worker
      })))
      .catch((error) => {
        workersPromise = null
        throw error
      })
    return workersPromise
  }

  // One camera frame read: its lines of text, from both readings. `card`:
  // the card flattened by the student card reader (landscape, either way
  // up), or null when it found no outline, or a wrong one (a light card on a
  // light desk: the photo alone); `framed()`: the middle of the frame, where
  // staff are asked to hold it (framedCard). `hit(lines)`: whether this
  // frame's picture and way up are kept for the next. One call at a time
  async function look({ card = null, framed }, hit) {
    const workers = await getWorkers()
    const ways = [
      ...(card ? [{ source: () => card, turn: 0 }] : []),
      { source: framed, turn: 0 },
      ...(card ? [{ source: () => card, turn: 180 }] : []),
      { source: framed, turn: 180 }
    ]
    if (!known) attempt += 1
    const way = ways[attempt % ways.length]
    const picture = way.source()
    const width = widths[calls++ % widths.length]
    const readings = await Promise.all(PASSES.map((pass, k) =>
      workers[k].recognize(cardView(picture, { width, turn: way.turn, grey: pass.grey }))
    ))
    const lines = readings.flatMap(({ data }) => data.lines.map((line) => line.text.trim()).filter(Boolean))
    known = hit(lines)
    return lines
  }

  // `expected`: { name, birthday } of the order shown. Resolves
  // { name, birthday }: what of them this frame's card has
  async function check(sources, expected) {
    const match = (lines) => matchIdCard(lines, expected)
    return match(await look(sources, (lines) => match(lines).name || match(lines).birthday))
  }

  // No order shown: { lines, dates } of this frame's card, the dates on it
  // (datesIn) for finding its buyer's orders
  async function read(sources) {
    const lines = await look(sources, (seen) => datesIn(seen).length > 0)
    return { lines, dates: datesIn(lines) }
  }

  return {
    ready: () => getWorkers().then(() => true),
    check,
    read,
    terminate: async () => {
      const pending = workersPromise
      workersPromise = null
      if (pending) await pending.then((workers) => Promise.all(workers.map((worker) => worker.terminate()))).catch(() => {})
    }
  }
}
