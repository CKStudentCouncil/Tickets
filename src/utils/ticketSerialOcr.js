// 入場驗票 (/admin/entry) and the pickup desk: reads the number printed on a
// paper ticket, in the browser, so staff need not type it. The COSMOS tickets
// have it in red on a small white label (0620):
//
// 1. The label is found in a small copy of the picture and cut out flat from
//    the full one (src/utils/ticketLabel.js).
// 2. Which way up: the ticket prints a line of small white letters above the
//    label and nothing below it. A ticket held upside down is turned back, so
//    0620 is never taken for 0290. Where neither side has the line (another
//    ticket design, glare), both ways are read as before.
// 3. The label's ink black on white, read by Tesseract as one line of digits.
//
// Everything up to Tesseract is pure (RGBA pixels in, numbers out) and tested
// in tests/ticketSerialOcr.test.js; scripts/measure-ticket-ocr.mjs measures
// the whole of it on photos of real tickets. Staff still compare the number
// with the ticket in their hand before letting anyone in.
import { findLabels, flatLabel, labelRegion, refineCorners, scaleCorners } from './ticketLabel.js'

// how many digits the printed numbers have (0301–1526 are printed 0301)
export const SERIAL_DIGITS = 4

// ---------- which way up ----------

// The letters printed above the label are this far from it, in label
// heights; the same band below it is bare art
const PRINT_BAND = [0.18, 0.62]

// How much of a band next to the label is as bright as letters, 0–1: its
// brighter parts against its darker, as a share of the paper's own white
function printIn(part, corners, t0, t1, white) {
  const band = flatLabel(part, corners, { width: 96, s0: 0.1, s1: 0.9, t0, t1 })
  const counts = new Uint32Array(256)
  const n = band.width * band.height
  for (let i = 0; i < n; i++) counts[band.data[i * 4]]++
  const dark = percentile(counts, n, 0.2)
  return white > dark ? Math.max(0, (percentile(counts, n, 0.9) - dark) / (white - dark)) : 0
}

// Which way up a label is, by the line of letters printed above it:
// { turn: 0 | 180 | null, above, below }. `turn` is how far to turn the label
// to read it; null when neither side, or both, has the line
export function labelWay(part, corners) {
  const inside = flatLabel(part, corners, { width: 48 })
  const counts = new Uint32Array(256)
  const n = inside.width * inside.height
  for (let i = 0; i < n; i++) counts[inside.data[i * 4]]++
  const white = percentile(counts, n, 0.75)
  const above = printIn(part, corners, -PRINT_BAND[1], -PRINT_BAND[0], white)
  const below = printIn(part, corners, 1 + PRINT_BAND[0], 1 + PRINT_BAND[1], white)
  const clear = (side, other) => side >= 0.25 && other <= side * 0.4
  return { turn: clear(above, below) ? 0 : clear(below, above) ? 180 : null, above, below }
}

// ---------- the strip Tesseract reads ----------

// a value's `share` percentile in a channel's histogram
function percentile(counts, total, share) {
  let seen = 0
  for (let value = 0; value < 256; value++) {
    seen += counts[value]
    if (seen >= total * share) return value
  }
  return 255
}

// The flat label (RGBA) as Tesseract reads it: the ink black on white, with
// a white border.
// The ink is where green and blue drop well below the paper's while red
// stays: sharper than the red itself, which cameras keep at half the
// resolution. The ticket's dark art at the label's edges has no red left.
// How far they must drop follows the label's contrast (Otsu), as blur leaves
// the thin strokes of a 0 only a little darker than the paper.
export function serialStrip({ data, width, height }) {
  const n = width * height
  const red = new Uint32Array(256)
  const cool = new Uint32Array(256)
  const values = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) {
    const r = data[i * 4]
    const c = (data[i * 4 + 1] + data[i * 4 + 2]) / 2
    values[i * 2] = r
    values[i * 2 + 1] = c
    red[r]++
    cool[Math.round(c)]++
  }
  // the paper is most of the strip, and its brightest part
  const paperRed = Math.max(60, percentile(red, n, 0.8))
  const paperCool = Math.max(60, percentile(cool, n, 0.8))

  // how far each pixel that keeps its red drops, 0–255
  const drops = new Uint8Array(n)
  const counts = new Uint32Array(256)
  for (let i = 0; i < n; i++) {
    const keepsRed = values[i * 2] / paperRed >= 0.5
    drops[i] = keepsRed ? Math.round(255 * Math.max(0, Math.min(1, 1 - values[i * 2 + 1] / paperCool))) : 0
    counts[drops[i]]++
  }
  const cut = Math.max(0.15 * 255, Math.min(0.35 * 255, otsu(counts, n) * 0.6))
  const ink = new Uint8Array(n)
  for (let i = 0; i < n; i++) ink[i] = drops[i] >= cut ? 1 : 0
  keepDigits(ink, width, height)

  const pad = Math.round(Math.min(width, height) * 0.2) + 4
  const W = width + pad * 2
  const H = height + pad * 2
  const out = new Uint8ClampedArray(W * H * 4).fill(255)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const q = ((y + pad) * W + x + pad) * 4
      if (!ink[y * width + x]) continue
      out[q] = out[q + 1] = out[q + 2] = 0
    }
  }
  return { data: out, width: W, height: H }
}

// Keeps, of the marks on a strip (1 in `ink`), those as tall as digits: the
// tallest, and those at least 40% of its height (a 0 that blur broke in two
// halves is still as tall). The shading along the label's edges, specks and
// the sides of other print go, as Tesseract would read them as a 1 or a 7
function keepDigits(ink, width, height) {
  const mark = new Int32Array(ink.length).fill(-1)
  const heights = []
  const stack = []
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || mark[start] !== -1) continue
    let top = height
    let bottom = -1
    mark[start] = heights.length
    stack.push(start)
    while (stack.length) {
      const i = stack.pop()
      const x = i % width
      const y = (i - x) / width
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
          const j = ny * width + nx
          if (!ink[j] || mark[j] !== -1) continue
          mark[j] = heights.length
          stack.push(j)
        }
      }
    }
    heights.push(bottom - top + 1)
  }
  const tallest = Math.max(0, ...heights)
  for (let i = 0; i < ink.length; i++) if (ink[i] && heights[mark[i]] < tallest * 0.4) ink[i] = 0
}

// Otsu's threshold of a histogram of 256 values
function otsu(counts, total) {
  let sum = 0
  for (let i = 0; i < 256; i++) sum += i * counts[i]
  let sumB = 0
  let weightB = 0
  let best = 0
  let threshold = 128
  for (let i = 0; i < 256; i++) {
    weightB += counts[i]
    if (!weightB) continue
    const weightF = total - weightB
    if (!weightF) break
    sumB += i * counts[i]
    const between = weightB * weightF * (sumB / weightB - (sum - sumB) / weightF) ** 2
    if (between > best) {
      best = between
      threshold = i
    }
  }
  return threshold
}

// The digits that look like digits upside down, as they then read
const UPSIDE_DOWN = { 0: '0', 1: '1', 2: '2', 5: '5', 6: '9', 8: '8', 9: '6' }

// The number a ticket would read held upside down: 0620 → 0290, 0960 → 0960;
// '' when one of its digits reads as no digit that way (3, 4, 7)
export function upsideDown(serial) {
  const digits = [...String(serial ?? '')].reverse()
  if (!digits.length || !digits.every((digit) => Object.hasOwn(UPSIDE_DOWN, digit))) return ''
  return digits.map((digit) => UPSIDE_DOWN[digit]).join('')
}

// What Tesseract read ([{ text, confidence }], one per way up read) as one
// number: { serial, confidence, alternatives } of the surest read that is a
// whole number of `digits` digits, or null. `alternatives` are the other
// numbers it may be; the lookup keeps those that are a ticket. With
// `wayKnown` (the ticket's print told which way up it is) there is one read
// and no other number. Without it the digits alone cannot tell (0620 upside
// down reads as 0290 just as surely), so the other way's read and the number
// upside down are alternatives.
export function pickSerial(reads, digits = SERIAL_DIGITS, { wayKnown = false } = {}) {
  const pattern = new RegExp(`^\\d{${digits}}$`)
  const numbers = reads
    .map((read) => ({ serial: String(read?.text ?? '').replace(/\s+/g, ''), confidence: Number(read?.confidence) || 0 }))
    .filter((read) => pattern.test(read.serial))
    .sort((a, b) => b.confidence - a.confidence)
  if (!numbers.length) return null
  const [best, ...others] = numbers
  if (wayKnown) return { ...best, alternatives: [] }
  const alternatives = [...others.filter((read) => read.confidence >= 40).map((read) => read.serial), upsideDown(best.serial)]
    .filter((serial) => serial && serial !== best.serial)
  return { ...best, alternatives: [...new Set(alternatives)] }
}

// Of the numbers a read may be ([serial, ...alternatives]), the one to take
// without asking: the only one, or the one within `near` of `expected` (the
// number the stack is at) when the others are not; '' when staff must look
// at the ticket and pick
export function chooseSerial(candidates, expected = '', near = 100) {
  const list = [...new Set((candidates || []).filter(Boolean))]
  if (list.length === 1) return list[0]
  if (!/^\d+$/.test(expected || '')) return ''
  const close = list.filter((serial) => /^\d+$/.test(serial) && Math.abs(Number(serial) - Number(expected)) <= near)
  return close.length === 1 ? close[0] : ''
}

// Two reads are of the same ticket when they are the same number, either way
// up: the key a read is compared by
export function readKey(serial) {
  const flipped = upsideDown(serial)
  return flipped && flipped < serial ? flipped : serial
}

// ---------- the reader ----------

// longest side of the copy the label is looked for in
export const FIND_MAX = 640
// width of the flat label Tesseract gets: its digits are then about 56 px tall
const STRIP_WIDTH = 264
// the part of the label the strip is cut from: clear of its edges
const INSET = { s0: 0.04, s1: 0.96, t0: 0.08, t1: 0.92 }

// A label in a part of the full picture (its corners as found, in the
// part), ready to read: { corners, way, strips: [{ turn, image }] }, the
// strip of each way up it may be
export function labelStrips(part, found, turns = null) {
  const corners = refineCorners(part, found)
  const way = labelWay(part, corners)
  const strips = (turns || (way.turn === null ? [0, 180] : [way.turn])).map((turn) => ({
    turn,
    image: serialStrip(flatLabel(part, corners, { width: STRIP_WIDTH, ...INSET, turn }))
  }))
  return { corners, way, strips }
}

// the level box round a label's corners, in fractions of the picture
function boxOf(corners, { width, height }) {
  const xs = corners.map((corner) => corner[0])
  const ys = corners.map((corner) => corner[1])
  return {
    x: Math.min(...xs) / width,
    y: Math.min(...ys) / height,
    width: (Math.max(...xs) - Math.min(...xs)) / width,
    height: (Math.max(...ys) - Math.min(...ys)) / height
  }
}

// The number on the ticket in a picture `width` × `height`:
//   small      a copy of it at most FIND_MAX px on its long side (RGBA)
//   partOf     (region) => the full picture's pixels in { x, y, width, height }
//   recognize  (strip) => { text, confidence } as Tesseract reads the strip;
//              both may be async
// Resolves { serial, confidence, alternatives, wayKnown, box } or null;
// `wayKnown`: the ticket's print told which way up it is; `box` is where the
// label is, in fractions of the picture, for the viewfinder.
export async function readSerial({ small, width, height, partOf, recognize, digits = SERIAL_DIGITS }) {
  if (!small?.width || !width || !height) return null
  const scale = small.width / width
  // a patch of something else may look likelier than the label: then the next
  for (const label of findLabels(small)) {
    const full = scaleCorners(label.corners, 1 / scale)
    const region = labelRegion(full, { width, height })
    const part = await partOf(region)
    const { corners, way, strips } = labelStrips(part, scaleCorners(full, 1, [region.x, region.y]))
    const reads = []
    for (const strip of strips) reads.push(await recognize(strip.image))
    let wayKnown = way.turn !== null
    let serial = pickSerial(reads, digits, { wayKnown })
    if (!serial && wayKnown) {
      // nothing that way up: the print may have misled (another ticket)
      const [other] = labelStrips(part, corners, [180 - way.turn]).strips
      serial = pickSerial([await recognize(other.image)], digits)
      wayKnown = false
    }
    if (serial) return { ...serial, wayKnown, box: boxOf(label.corners, small) }
  }
  return null
}

function canvasOf(width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  return canvas
}

function sizeOf(source) {
  return {
    width: source.videoWidth || source.naturalWidth || source.width,
    height: source.videoHeight || source.naturalHeight || source.height
  }
}

// Reads the number on a ticket in a video frame, a picture or a canvas, in
// the browser. ready() loads Tesseract (the first time takes a few seconds);
// read(source) resolves what readSerial does.
export function createTicketSerialReader({ digits = SERIAL_DIGITS, loadTesseract } = {}) {
  let workerPromise = null

  function getWorker() {
    workerPromise ||= (loadTesseract ? loadTesseract() : import('tesseract.js').then((module) => module.default || module))
      .then((Tesseract) => Tesseract.createWorker('eng', 1))
      .then(async (worker) => {
        await worker.setParameters({
          // one line of digits
          tessedit_pageseg_mode: '7',
          tessedit_char_whitelist: '0123456789'
        })
        return worker
      })
      .catch((error) => {
        workerPromise = null
        throw error
      })
    return workerPromise
  }

  async function read(source) {
    const { width, height } = sizeOf(source)
    if (!width || !height) return null
    const scale = Math.min(1, FIND_MAX / Math.max(width, height))
    const copy = canvasOf(width * scale, height * scale)
    const context = copy.getContext('2d', { willReadFrequently: true })
    context.drawImage(source, 0, 0, copy.width, copy.height)
    return readSerial({
      small: context.getImageData(0, 0, copy.width, copy.height),
      width,
      height,
      digits,
      partOf(region) {
        const part = canvasOf(region.width, region.height)
        const partContext = part.getContext('2d', { willReadFrequently: true })
        partContext.drawImage(source, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height)
        return partContext.getImageData(0, 0, region.width, region.height)
      },
      async recognize(strip) {
        const canvas = canvasOf(strip.width, strip.height)
        canvas.getContext('2d').putImageData(new ImageData(strip.data, strip.width, strip.height), 0, 0)
        // the text alone: the page layout, hOCR and TSV take time to make
        const { data } = await (await getWorker()).recognize(canvas, {}, { text: true, blocks: false, hocr: false, tsv: false })
        return { text: data.text, confidence: data.confidence }
      }
    })
  }

  return {
    ready: () => getWorker().then(() => undefined),
    read,
    terminate: async () => {
      const pending = workerPromise
      workerPromise = null
      if (pending) await pending.then((worker) => worker.terminate()).catch(() => {})
    }
  }
}
