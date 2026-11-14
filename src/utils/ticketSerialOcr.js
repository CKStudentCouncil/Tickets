// 入場驗票 (/admin/entry): reads the number printed on a paper ticket, in the
// browser, so door staff need not type it. The COSMOS tickets have it in red
// on a small white label (0620), which is what this looks for:
//
// 1. The picture's white balance, from its brightest parts: under the warm
//    or dim light of a venue the label is still white, and its ink red.
// 2. Red ink: pixels whose red is well above both green and blue, with green
//    and blue close together. The orange and gold of the ticket's art have
//    green well above blue, skin is not saturated enough, and the label's
//    white paper has no colour at all.
// 3. The number: ink in cells of a coarse grid, joined across the gaps
//    between digits; of the joined patches shaped like a row of digits (at
//    any angle), the one with the most ink that sits on white paper. A red
//    patch on the art or a hand is not on paper.
// 4. That row cut out of the full picture and turned level, its ink black on
//    white, and read by Tesseract as one line of digits both ways up. The way
//    that reads a whole number with the most confidence wins.
//
// The steps up to Tesseract are pure (RGBA pixels in, numbers out) and are
// tested in tests/ticketSerialOcr.test.js. Staff still compare the number
// with the ticket in their hand before letting anyone in.

// how many digits the printed numbers have (0301–1526 are printed 0301)
export const SERIAL_DIGITS = 4

// ---------- pixels ----------

// the red ink of the number (white-balanced values)
export function isInk(r, g, b) {
  const max = Math.max(r, g, b)
  if (r !== max || max < 80) return false
  const spread = max - Math.min(g, b)
  if (spread < 50 || spread < max * 0.4) return false
  // red, not orange (green well above blue) or magenta (blue above green)
  return Math.abs(g - b) < spread * 0.35
}

// white or grey paper: bright enough, with no colour
export function isPaper(r, g, b, floor) {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  return min >= floor && max - min <= Math.max(28, max * 0.22)
}

// Per-channel gains that make the picture's brightest parts white: [r, g, b]
// (1 when there is nothing to correct; at most 5, as tungsten light leaves
// little blue)
export function whiteBalance({ data, width, height }) {
  const counts = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]
  const step = Math.max(1, Math.floor((width * height) / 40000))
  let total = 0
  for (let i = 0; i < width * height; i += step) {
    const p = i * 4
    counts[0][data[p]]++
    counts[1][data[p + 1]]++
    counts[2][data[p + 2]]++
    total++
  }
  return counts.map((channel) => {
    // each channel's 98th percentile is taken as white
    let seen = 0
    for (let value = 255; value > 0; value--) {
      seen += channel[value]
      if (seen >= total * 0.02) return Math.min(5, Math.max(1, 245 / value))
    }
    return 1
  })
}

const balanced = (data, p, gains) => [
  Math.min(255, data[p] * gains[0]),
  Math.min(255, data[p + 1] * gains[1]),
  Math.min(255, data[p + 2] * gains[2])
]

// ---------- finding the number ----------

// The places in the picture (RGBA `data`, `width`, `height`) that may be the
// number, likeliest first, at most `limit` of them:
//   cx, cy            the middle of its digits
//   angle             the direction they run in, in radians (0: left to
//                     right, or right to left: which way up is not known)
//   length, thickness the digits' extent along and across that direction
//   x, y, width, height  the box around them, level
//   ink, paper, gains how much ink, the share of paper around it, and the
//                     white balance it was found with
export function findSerialBoxes(image, { cell: cellSize, limit = 2 } = {}) {
  const { data, width, height } = image
  if (!width || !height) return []
  const gains = whiteBalance(image)
  const cell = cellSize || Math.max(2, Math.round(Math.max(width, height) / 240))
  const cols = Math.ceil(width / cell)
  const rows = Math.ceil(height / cell)

  // ink pixels per cell
  const ink = new Uint16Array(cols * rows)
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / cell) * cols
    for (let x = 0; x < width; x++) {
      const [r, g, b] = balanced(data, (y * width + x) * 4, gains)
      if (isInk(r, g, b)) ink[row + Math.floor(x / cell)]++
    }
  }
  const least = Math.max(2, Math.round(cell * cell * 0.06))
  const inky = new Uint8Array(cols * rows)
  for (let i = 0; i < inky.length; i++) inky[i] = ink[i] >= least ? 1 : 0

  // joined across the gaps between digits: any cell within `reach` of ink
  const reach = 2
  const joined = new Uint8Array(cols * rows)
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if (!inky[cy * cols + cx]) continue
      for (let ny = Math.max(0, cy - reach); ny <= Math.min(rows - 1, cy + reach); ny++) {
        for (let nx = Math.max(0, cx - reach); nx <= Math.min(cols - 1, cx + reach); nx++) joined[ny * cols + nx] = 1
      }
    }
  }

  // each joined patch: its cells with ink, as [x, y, ink] in pixels
  const seen = new Uint8Array(cols * rows)
  const patches = []
  const stack = []
  for (let start = 0; start < joined.length; start++) {
    if (!joined[start] || seen[start]) continue
    const cells = []
    seen[start] = 1
    stack.push(start)
    while (stack.length) {
      const i = stack.pop()
      const cx = i % cols
      const cy = (i - cx) / cols
      if (inky[i]) cells.push([(cx + 0.5) * cell, (cy + 0.5) * cell, ink[i]])
      const next = [cx > 0 && i - 1, cx < cols - 1 && i + 1, cy > 0 && i - cols, cy < rows - 1 && i + cols]
      for (const n of next) {
        if (n === false || !joined[n] || seen[n]) continue
        seen[n] = 1
        stack.push(n)
      }
    }
    patches.push(cells)
  }

  const floor = paperFloor(image, gains)
  const found = []
  for (const cells of patches) {
    const shape = shapeOf(cells, cell)
    if (!shape || shape.ink < 24) continue
    // a row of 3 to 6 digits; a lone mark or a long line is not one
    const ratio = shape.length / Math.max(1, shape.thickness)
    if (ratio < 1.6 || ratio > 7 || shape.thickness < 6) continue
    // the ink must fill a fair part of its row, as digits do
    if (shape.ink < shape.length * shape.thickness * 0.06) continue
    const paper = paperShare(image, shape, floor, gains)
    if (paper < 0.45) continue
    found.push({ ...shape, paper, score: shape.ink * paper })
  }
  return found
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score, ...shape }) => ({ ...shape, ...levelBox(shape, width, height), gains }))
}

// the likeliest place of the number, or null
export const findSerialBox = (image, options) => findSerialBoxes(image, { ...options, limit: 1 })[0] || null

// The brightness paper must have, white-balanced: half of the bright end
function paperFloor({ data, width, height }, gains) {
  const counts = new Uint32Array(256)
  let total = 0
  const step = Math.max(1, Math.floor((width * height) / 40000))
  for (let i = 0; i < width * height; i += step) {
    const [r, g, b] = balanced(data, i * 4, gains)
    counts[Math.round(Math.min(r, g, b))]++
    total++
  }
  let seen = 0
  for (let value = 255; value >= 0; value--) {
    seen += counts[value]
    if (seen >= total * 0.02) return Math.max(70, Math.round(value * 0.55))
  }
  return 70
}

// A patch's direction and extent: its ink cells' main axis (weighted by
// ink), and how far they reach along and across it
function shapeOf(cells, cell) {
  let weight = 0
  let mx = 0
  let my = 0
  for (const [x, y, w] of cells) {
    weight += w
    mx += x * w
    my += y * w
  }
  if (!weight) return null
  mx /= weight
  my /= weight
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const [x, y, w] of cells) {
    sxx += (x - mx) ** 2 * w
    syy += (y - my) ** 2 * w
    sxy += (x - mx) * (y - my) * w
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  const ux = Math.cos(angle)
  const uy = Math.sin(angle)
  let u0 = Infinity
  let u1 = -Infinity
  let v0 = Infinity
  let v1 = -Infinity
  for (const [x, y] of cells) {
    const u = (x - mx) * ux + (y - my) * uy
    const v = -(x - mx) * uy + (y - my) * ux
    u0 = Math.min(u0, u)
    u1 = Math.max(u1, u)
    v0 = Math.min(v0, v)
    v1 = Math.max(v1, v)
  }
  // a cell's own size, as the cells stand for the pixels around them
  const uc = (u0 + u1) / 2
  const vc = (v0 + v1) / 2
  return {
    cx: mx + uc * ux - vc * uy,
    cy: my + uc * uy + vc * ux,
    angle,
    length: u1 - u0 + cell,
    thickness: v1 - v0 + cell,
    ink: weight
  }
}

// the level box around a turned row
function levelBox({ cx, cy, angle, length, thickness }, width, height) {
  const c = Math.abs(Math.cos(angle))
  const s = Math.abs(Math.sin(angle))
  const w = length * c + thickness * s
  const h = length * s + thickness * c
  const x = Math.max(0, Math.floor(cx - w / 2))
  const y = Math.max(0, Math.floor(cy - h / 2))
  return {
    x,
    y,
    width: Math.min(width, Math.ceil(cx + w / 2)) - x,
    height: Math.min(height, Math.ceil(cy + h / 2)) - y
  }
}

// Of the pixels around the digits that are no ink, the share that is paper
function paperShare({ data, width, height }, shape, floor, gains) {
  const margin = shape.thickness * 0.3
  const half = { u: shape.length / 2 + margin, v: shape.thickness / 2 + margin }
  const ux = Math.cos(shape.angle)
  const uy = Math.sin(shape.angle)
  const steps = 60
  let paper = 0
  let other = 0
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps / 3; j++) {
      const u = -half.u + (2 * half.u * i) / steps
      const v = -half.v + (2 * half.v * j) / (steps / 3)
      const x = Math.round(shape.cx + u * ux - v * uy)
      const y = Math.round(shape.cy + u * uy + v * ux)
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      const [r, g, b] = balanced(data, (y * width + x) * 4, gains)
      if (isInk(r, g, b)) continue
      if (isPaper(r, g, b, floor)) paper++
      else other++
    }
  }
  return paper + other ? paper / (paper + other) : 0
}

// ---------- the strip Tesseract reads ----------

// The box found on a copy `scale` times the size of the picture it is cut
// from, as it lies in that picture; `offset` [x, y] when only a part of the
// picture is given
export function scaleBox(box, scale, [ox, oy] = [0, 0]) {
  return {
    ...box,
    cx: box.cx * scale - ox,
    cy: box.cy * scale - oy,
    length: box.length * scale,
    thickness: box.thickness * scale,
    x: box.x * scale - ox,
    y: box.y * scale - oy,
    width: box.width * scale,
    height: box.height * scale
  }
}

// the part of a picture (`width` × `height`) the row is cut from, with room
// around it: { x, y, width, height }
export function cutRegion(box, { width, height }) {
  const margin = box.thickness * 0.6
  const x = Math.max(0, Math.floor(box.x - margin))
  const y = Math.max(0, Math.floor(box.y - margin))
  return {
    x,
    y,
    width: Math.max(1, Math.min(width, Math.ceil(box.x + box.width + margin)) - x),
    height: Math.max(1, Math.min(height, Math.ceil(box.y + box.height + margin)) - y)
  }
}

// The row of digits cut out of a picture (RGBA) and turned level, `zoom`
// times its size, with a little paper around it: { data, width, height }
export function cutSerial({ data, width, height }, box, zoom = 1) {
  // blur and the cells' coarseness can cut a digit at either end short
  const marginU = box.thickness * 0.6
  const marginV = box.thickness * 0.3
  const W = Math.max(1, Math.round((box.length + marginU * 2) * zoom))
  const H = Math.max(1, Math.round((box.thickness + marginV * 2) * zoom))
  const out = new Uint8ClampedArray(W * H * 4)
  const ux = Math.cos(box.angle)
  const uy = Math.sin(box.angle)
  for (let j = 0; j < H; j++) {
    const v = (j + 0.5) / zoom - H / zoom / 2
    for (let i = 0; i < W; i++) {
      const u = (i + 0.5) / zoom - W / zoom / 2
      // bilinear, from the turned spot
      const x = box.cx + u * ux - v * uy - 0.5
      const y = box.cy + u * uy + v * ux - 0.5
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(x)))
      const y0 = Math.max(0, Math.min(height - 1, Math.floor(y)))
      const x1 = Math.min(width - 1, x0 + 1)
      const y1 = Math.min(height - 1, y0 + 1)
      const fx = Math.max(0, Math.min(1, x - x0))
      const fy = Math.max(0, Math.min(1, y - y0))
      const q = (j * W + i) * 4
      for (let c = 0; c < 3; c++) {
        const top = data[(y0 * width + x0) * 4 + c] * (1 - fx) + data[(y0 * width + x1) * 4 + c] * fx
        const bottom = data[(y1 * width + x0) * 4 + c] * (1 - fx) + data[(y1 * width + x1) * 4 + c] * fx
        out[q + c] = top * (1 - fy) + bottom * fy
      }
      out[q + 3] = 255
    }
  }
  return { data: out, width: W, height: H }
}

// a value's `share` percentile in a channel's histogram
function percentile(counts, total, share) {
  let seen = 0
  for (let value = 0; value < 256; value++) {
    seen += counts[value]
    if (seen >= total * share) return value
  }
  return 255
}

// The cut-out row (RGBA, level) as Tesseract reads it: the ink black on
// white, turned half round when `turn` is 180, with a white border.
// The ink is where green and blue drop well below the paper's while red
// stays: sharper than the red itself, which cameras keep at half the
// resolution. The ticket's dark art around the label has no red left. How
// far they must drop follows the strip's contrast (Otsu), as blur leaves the
// thin strokes of a 0 only a little darker than the paper.
export function serialStrip({ data, width, height }, turn = 0, gains = [1, 1, 1]) {
  const n = width * height
  const red = new Uint32Array(256)
  const cool = new Uint32Array(256)
  const values = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) {
    const [r, g, b] = balanced(data, i * 4, gains)
    values[i * 2] = r
    values[i * 2 + 1] = (g + b) / 2
    red[Math.round(r)]++
    cool[Math.round((g + b) / 2)]++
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
      if (!ink[y * width + x]) continue
      const [tx, ty] = turn === 180 ? [width - 1 - x, height - 1 - y] : [x, y]
      const q = ((ty + pad) * W + tx + pad) * 4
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

// What Tesseract read each way up, [{ text, confidence }], as one number:
// { serial, confidence, alternatives } of the surest read that is a whole
// number of `digits` digits, or null. Which way up a ticket is held cannot be
// told from its digits alone (0620 upside down reads as 0290 just as
// surely), so `alternatives` are the other numbers it may be: what the other
// way read, and the number upside down. The lookup keeps those that are a
// ticket.
export function pickSerial(reads, digits = SERIAL_DIGITS) {
  const pattern = new RegExp(`^\\d{${digits}}$`)
  const numbers = reads
    .map((read) => ({ serial: String(read?.text ?? '').replace(/\s+/g, ''), confidence: Number(read?.confidence) || 0 }))
    .filter((read) => pattern.test(read.serial))
    .sort((a, b) => b.confidence - a.confidence)
  if (!numbers.length) return null
  const [best, ...others] = numbers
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

// ---------- the reader (browser) ----------

// longest side of the copy the number is looked for in
const FIND_MAX = 960
// height of the digits as Tesseract gets them
const DIGIT_HEIGHT = 56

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

// Reads the number on a ticket in a video frame, a picture or a canvas.
// ready() loads Tesseract (the first time takes a few seconds);
// read(source) resolves { serial, confidence, alternatives, box } or null;
// `box`
// is where the number is, in fractions of the picture, for the viewfinder.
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

    // look for the number on a smaller copy
    const scale = Math.min(1, FIND_MAX / Math.max(width, height))
    const small = canvasOf(width * scale, height * scale)
    const smallContext = small.getContext('2d', { willReadFrequently: true })
    smallContext.drawImage(source, 0, 0, small.width, small.height)
    const boxes = findSerialBoxes(smallContext.getImageData(0, 0, small.width, small.height))
    // a red mark on paper may be likelier than the number: then the next
    for (const found of boxes) {
      const serial = await readBox(source, found, { width, height, scale })
      if (!serial) continue
      return {
        ...serial,
        box: {
          x: found.x / small.width,
          y: found.y / small.height,
          width: found.width / small.width,
          height: found.height / small.height
        }
      }
    }
    return null
  }

  // the number in one place: cut from the full picture, the digits
  // DIGIT_HEIGHT tall, and read both ways up
  async function readBox(source, found, { width, height, scale }) {
    const full = scaleBox(found, 1 / scale)
    const region = cutRegion(full, { width, height })
    const part = canvasOf(region.width, region.height)
    const partContext = part.getContext('2d', { willReadFrequently: true })
    partContext.drawImage(source, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height)
    const pixels = partContext.getImageData(0, 0, region.width, region.height)
    const zoom = Math.min(4, Math.max(0.25, DIGIT_HEIGHT / Math.max(1, full.thickness)))
    const level = cutSerial(pixels, scaleBox(full, 1, [region.x, region.y]), zoom)

    const worker = await getWorker()
    const reads = []
    for (const turn of [0, 180]) {
      const strip = serialStrip(level, turn, found.gains)
      const canvas = canvasOf(strip.width, strip.height)
      canvas.getContext('2d').putImageData(new ImageData(strip.data, strip.width, strip.height), 0, 0)
      const { data } = await worker.recognize(canvas)
      reads.push({ text: data.text, confidence: data.confidence })
    }
    return pickSerial(reads, digits)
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
