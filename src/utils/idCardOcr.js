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

// Which letters of the name (their places in it, 0-based) a read of the name
// line got right: the read is laid over the name where all but one letter at
// most agree, so the read of 筱 as 答 still counts 陳 and 玲. Over a few
// frames every letter is read right once (createIdCardReader's votes). A
// name of two letters needs both in one read
export function nameLettersIn(text, name) {
  const wanted = [...nameKeyOf(name)]
  const read = [...nameKeyOf(text)]
  const hits = new Set()
  if (wanted.length < 2) return hits
  const slack = wanted.length >= 3 ? 1 : 0
  for (let start = -slack; start + wanted.length <= read.length + slack; start++) {
    const right = wanted.map((letter, k) => read[start + k] === letter)
    if (right.filter(Boolean).length >= wanted.length - slack) right.forEach((ok, k) => ok && hits.add(k))
  }
  return hits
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

// ---------- the name line ----------
// Read with the whole card, the name is often lost in the background
// pattern, the 姓名 label and the photo, and Tesseract misreads characters
// much larger or smaller than ~30 px. So the name line is also cut out and
// read alone, as one line, at that size: from the sample cards, enlarged to
// 700–1400 px, this read the name 34 times out of 36 (the whole card: 2 of 12)
//
// Where the name is on the upright card (0–1 of its width and height), with
// room around it: the line is found inside by its ink
export const NAME_BANDS = [
  [0.12, 0.30, 0.55, 0.70], // 身分證: right of 姓名, left of the photo
  [0.25, 0.35, 0.70, 0.62] //  健保卡: right of the chip, above the ID number
]
const NAME_HEIGHT = 32 // px of the line as read

// Otsu's threshold of a 256-bin histogram: the grey that best splits it in two
export function otsuThreshold(histogram) {
  let total = 0
  let sum = 0
  for (let v = 0; v < 256; v++) {
    total += histogram[v]
    sum += v * histogram[v]
  }
  let best = 127
  let bestSpread = -1
  let below = 0
  let belowSum = 0
  for (let v = 0; v < 256; v++) {
    below += histogram[v]
    if (!below) continue
    if (below === total) break
    belowSum += v * histogram[v]
    const meanBelow = belowSum / below
    const meanAbove = (sum - belowSum) / (total - below)
    const spread = below * (total - below) * (meanBelow - meanAbove) ** 2
    if (spread > bestSpread) {
      bestSpread = spread
      best = v
    }
  }
  return best
}

// [top, bottom) of the name in a band, from how much of each row is ink
// (0–1): the rows clearly inked (the photo's edge inks a little of every
// row) joined across thin gaps, and of those runs the one of a name's height
// with the most ink. null: none
export function nameRowOf(ink, cardHeight) {
  const most = Math.max(0, ...ink)
  const inked = (value) => value > Math.max(0.02, most * 0.15)
  const runs = []
  let start = -1
  for (let y = 0; y <= ink.length; y++) {
    const on = y < ink.length && inked(ink[y])
    if (on && start < 0) start = y
    if (!on && start >= 0) {
      const last = runs[runs.length - 1]
      if (last && start - last[1] < cardHeight * 0.015) last[1] = y
      else runs.push([start, y])
      start = -1
    }
  }
  let best = null
  let bestInk = 0
  for (const [top, bottom] of runs) {
    const height = bottom - top
    if (height < cardHeight * 0.05 || height > cardHeight * 0.2) continue
    let total = 0
    for (let y = top; y < bottom; y++) total += ink[y]
    if (total > bestInk) {
      bestInk = total
      best = [top, bottom]
    }
  }
  return best
}

// The name line of a card (upright, any width) in each NAME_BANDS: black on
// white, NAME_HEIGHT tall, or none where no line was found
export function nameStrips(card) {
  const context = card.getContext('2d', { willReadFrequently: true })
  const strips = []
  for (const [x0, y0, x1, y1] of NAME_BANDS) {
    const left = Math.round(x0 * card.width)
    const top = Math.round(y0 * card.height)
    const width = Math.round((x1 - x0) * card.width)
    const height = Math.round((y1 - y0) * card.height)
    const image = context.getImageData(left, top, width, height)
    const d = image.data
    // coloured print (the pattern, red 樣本, the photo's skin) white; the
    // rest by its brightest channel, so only black-ish print stays dark
    const grey = new Uint8Array(width * height)
    const histogram = new Array(256).fill(0)
    for (let i = 0, p = 0; i < grey.length; i++, p += 4) {
      const max = Math.max(d[p], d[p + 1], d[p + 2])
      const spread = max - Math.min(d[p], d[p + 1], d[p + 2])
      grey[i] = max > 60 && spread > max * 0.275 ? 255 : max
      histogram[grey[i]]++
    }
    const threshold = otsuThreshold(histogram)
    const ink = new Array(height).fill(0)
    for (let y = 0; y < height; y++) {
      let count = 0
      for (let x = 0; x < width; x++) if (grey[y * width + x] <= threshold) count++
      ink[y] = count / width
    }
    const row = nameRowOf(ink, card.height)
    if (!row) continue
    const rowTop = Math.max(0, row[0] - 3)
    const rowBottom = Math.min(height, row[1] + 3)
    let first = width
    let last = -1
    for (let y = rowTop; y < rowBottom; y++) {
      for (let x = 0; x < width; x++) {
        if (grey[y * width + x] > threshold) continue
        if (x < first) first = x
        if (x > last) last = x
      }
    }
    if (last < first) continue
    first = Math.max(0, first - 5)
    last = Math.min(width - 1, last + 5)
    // black and white, cut to the line
    const line = document.createElement('canvas')
    line.width = last - first + 1
    line.height = rowBottom - rowTop
    const lineContext = line.getContext('2d')
    const out = lineContext.createImageData(line.width, line.height)
    for (let y = 0; y < line.height; y++) {
      for (let x = 0; x < line.width; x++) {
        const v = grey[(rowTop + y) * width + first + x] <= threshold ? 0 : 255
        const q = (y * line.width + x) * 4
        out.data[q] = out.data[q + 1] = out.data[q + 2] = v
        out.data[q + 3] = 255
      }
    }
    lineContext.putImageData(out, 0, 0)
    // NAME_HEIGHT tall, with a white margin
    const scale = NAME_HEIGHT / line.height
    const pad = 12
    const strip = document.createElement('canvas')
    strip.width = Math.round(line.width * scale) + pad * 2
    strip.height = NAME_HEIGHT + pad * 2
    const stripContext = strip.getContext('2d')
    stripContext.fillStyle = '#fff'
    stripContext.fillRect(0, 0, strip.width, strip.height)
    stripContext.imageSmoothingQuality = 'high'
    stripContext.drawImage(line, pad, pad, strip.width - pad * 2, NAME_HEIGHT)
    strips.push(strip)
  }
  return strips
}

// Two readings of the card, which between them gave the name and the
// birthday of both sample cards: grey as one column of text (身分證: both;
// 健保卡: the birthday), and in colour as scattered words (健保卡: the large
// name). Each has a worker of its own, so a frame takes as long as one
const PASSES = [
  { grey: true, layout: '4' },
  { grey: false, layout: '11' }
]
// the name lines (nameStrips), read as one line each by a third worker
const NAME_LAYOUT = '7'
const NAME_CARD_WIDTH = 1000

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
  // the letters of the order's name read right so far (nameLettersIn), for
  // the order they were read for
  let votes = { key: '', hits: new Set() }

  function getWorkers() {
    workersPromise ||= loadTesseract()
      .then((Tesseract) => Promise.all([...PASSES.map((pass) => pass.layout), NAME_LAYOUT].map(async (layout) => {
        const worker = await Tesseract.createWorker('chi_tra', 1)
        await worker.setParameters({ tessedit_pageseg_mode: layout })
        return worker
      })))
      .catch((error) => {
        workersPromise = null
        throw error
      })
    return workersPromise
  }

  // the name lines of the picture, upright or turned half round, each read
  // as one line
  async function readNames(worker, picture, turn) {
    const texts = []
    for (const strip of nameStrips(cardView(picture, { width: NAME_CARD_WIDTH, turn, grey: false }))) {
      const { data } = await worker.recognize(strip)
      const text = String(data.text || '').trim()
      if (text) texts.push(text)
    }
    return texts
  }

  // One camera frame read: { lines, names }, its lines of text from both
  // readings and the name lines (also among the lines). `card`:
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
    const [names, ...readings] = await Promise.all([
      readNames(workers[PASSES.length], picture, way.turn),
      ...PASSES.map((pass, k) => workers[k].recognize(cardView(picture, { width, turn: way.turn, grey: pass.grey })))
    ])
    const lines = [...readings.flatMap(({ data }) => data.lines.map((line) => line.text.trim()).filter(Boolean)), ...names]
    known = hit(lines)
    return { lines, names }
  }

  // `expected`: { name, birthday } of the order shown. Resolves
  // { name, birthday }: what of them this frame's card has. The name counts
  // too once every letter of it was read right in some frame's name line
  async function check(sources, expected) {
    const match = (lines) => matchIdCard(lines, expected)
    const key = nameKeyOf(expected?.name)
    if (votes.key !== key) votes = { key, hits: new Set() }
    const { lines, names } = await look(sources, (seen) => match(seen).name || match(seen).birthday)
    const found = match(lines)
    if (votes.key !== key) return found
    for (const text of names) for (const k of nameLettersIn(text, expected.name)) votes.hits.add(k)
    const voted = key.length >= 2 && votes.hits.size === [...key].length
    return { ...found, name: found.name || voted }
  }

  // No order shown: { lines, dates } of this frame's card, the dates on it
  // (datesIn) for finding its buyer's orders
  async function read(sources) {
    const { lines } = await look(sources, (seen) => datesIn(seen).length > 0)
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
