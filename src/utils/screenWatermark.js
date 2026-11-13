// 截圖浮水印: a pattern nobody can see, laid over the whole page, that
// carries a random 40-bit code. A screenshot of the page, or a piece of one,
// is enough to read the code back; only the server knows which account and
// session a code was handed to.
//
// The pattern is one tile of CELLS × CELLS cells repeated across the screen.
// Each cell is a touch more blue or more yellow, at the same brightness: the
// eye sees brightness in fine detail but colour only coarsely, and blue
// against yellow worst of all, so a few levels of it go unseen where one
// level of brightness would show (docs/screen-watermark.md). A tile holds
//   - SYNC_CELLS cells of a fixed pattern, to find where tiles start, and
//   - CODE_BITS cells, one for each bit of the code's codeword: the 40 bits
//     spread over 180 by a linear code, so that the code is still read when
//     one cell in five comes out wrong.
// Reading folds every tile of the screenshot onto one (so a bigger piece
// reads more surely), finds the fixed pattern in it, then the codeword
// nearest to what the other cells say.
//
// Screenshots taken before this pattern carry the one before it, of lighter
// and darker cells: src/utils/screenWatermarkLegacy.js still reads those.

export const CELLS = 15
export const TOKEN_BITS = 40
const SYNC_CELLS = 45
const CODE_BITS = CELLS * CELLS - SYNC_CELLS // 180

// A cell's side in CSS px, by the screen's device pixel ratio: about a dozen
// screen pixels where the screen has them to spare. Smaller cells are harder
// to see; JPEG keeps colour at half the resolution, so cells of fewer than
// eight or so screen pixels are lost to it.
export function cellPx(dpr = 1) {
  return dpr < 1.4 ? 8 : dpr < 2.4 ? 6 : 5
}

// --- the tile's layout: fixed, the same for every code ---

function prng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// rows of bits, 32 to a word: a codeword, then the code it stands for
const WORDS = Math.ceil((CODE_BITS + TOKEN_BITS) / 32)
const getBit = (row, i) => (row[i >>> 5] >>> (i & 31)) & 1
const flipBit = (row, i) => (row[i >>> 5] ^= 1 << (i & 31))

const LAYOUT = (() => {
  const random = prng(0x7a1e2027)
  const order = Array.from({ length: CELLS * CELLS }, (_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  const syncCells = order.slice(0, SYNC_CELLS)
  const syncSigns = syncCells.map(() => (random() < 0.5 ? -1 : 1))
  // codeCells[i]: the cell of the codeword's bit i
  const codeCells = order.slice(SYNC_CELLS)
  // XORed onto the codeword so that no code is a flat tile
  const whitening = Array.from({ length: CODE_BITS }, () => (random() < 0.5 ? 1 : 0))
  // The code: a codeword is the XOR of the rows of the code's 1 bits. The
  // rows are random, which is as good as a code this short gets (any two
  // codewords differ in about a quarter of their bits at least). Each row
  // also carries its own bit of the code, after the codeword.
  const rows = Array.from({ length: TOKEN_BITS }, (_, k) => {
    const row = new Uint32Array(WORDS)
    for (let i = 0; i < CODE_BITS; i++) if (random() < 0.5) flipBit(row, i)
    flipBit(row, CODE_BITS + k)
    return row
  })
  return { syncCells, syncSigns, codeCells, whitening, rows }
})()

// --- the code ---

export function isToken(token) {
  return typeof token === 'string' && new RegExp(`^[0-9A-F]{${TOKEN_BITS / 4}}$`).test(token)
}

export function randomToken(random = (bytes) => crypto.getRandomValues(bytes)) {
  const bytes = random(new Uint8Array(TOKEN_BITS / 8))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
}

function tokenBits(token) {
  const bits = []
  for (const digit of token) {
    const value = parseInt(digit, 16)
    for (let i = 3; i >= 0; i--) bits.push((value >> i) & 1)
  }
  return bits
}

function bitsToken(bits) {
  let token = ''
  for (let i = 0; i < bits.length; i += 4) token += ((bits[i] << 3) | (bits[i + 1] << 2) | (bits[i + 2] << 1) | bits[i + 3]).toString(16)
  return token.toUpperCase()
}

// +1 (more blue) or -1 (more yellow) for each cell, row by row
export function tileCells(token) {
  if (!isToken(token)) throw new Error(`not a watermark code: ${token}`)
  const word = new Uint32Array(WORDS)
  tokenBits(token).forEach((bit, k) => {
    if (bit) for (let w = 0; w < WORDS; w++) word[w] ^= LAYOUT.rows[k][w]
  })
  const cells = new Int8Array(CELLS * CELLS)
  LAYOUT.syncCells.forEach((cell, k) => (cells[cell] = LAYOUT.syncSigns[k]))
  LAYOUT.codeCells.forEach((cell, i) => (cells[cell] = getBit(word, i) ^ LAYOUT.whitening[i] ? 1 : -1))
  return cells
}

// --- the tile as a picture ---

// What the eye picks up of a faint colour pattern is its coarse part: blobs
// where several cells of one kind sit together. So each cell is drawn by how
// it differs from the 3 × 3 cells around it, which takes the blobs out and
// leaves the fine part, the part read back. One cell in seven would overshoot
// the range; those are cut off at it.
const SHAPE_GAIN = 0.9

function boxOfThree(k) {
  return (1 + 2 * Math.cos((2 * Math.PI * k) / CELLS)) / 3
}

// how blue each cell is: 0 (the least) to 1
function tileBlue(token) {
  const cells = tileCells(token)
  const blue = new Float64Array(CELLS * CELLS)
  for (let y = 0; y < CELLS; y++) {
    for (let x = 0; x < CELLS; x++) {
      let around = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) around += cells[((y + dy + CELLS) % CELLS) * CELLS + ((x + dx + CELLS) % CELLS)]
      }
      const shaped = SHAPE_GAIN * (cells[y * CELLS + x] - around / 9)
      blue[y * CELLS + x] = 0.5 + 0.5 * Math.max(-1, Math.min(1, shaped))
    }
  }
  return blue
}

// Levels in between two whole ones are made by giving some pixels the one
// and some the other: `threshold` says which, evenly spread and the same
// every time
function threshold(x, y, channel) {
  const u = 0.06711056 * (x + 29 * channel) + 0.00583715 * (y + 13 * channel)
  const v = 52.9829189 * (u - Math.floor(u))
  return v - Math.floor(v)
}

const dithered = (level, x, y, channel) => Math.floor(level) + (threshold(x, y, channel) < level - Math.floor(level) ? 1 : 0)

// The tile at one pixel per CSS px, as what it adds to the page under it:
// `strength` levels of blue (of 255) at most. More blue alone would also be
// a little brighter, and the eye is quick to see brightness; a level of red
// with every 7 of blue, and one of green with every 7 of blue left out,
// makes all cells as bright as each other and leaves the kind of colour
// difference the eye is worst at (blue against yellow, with red against
// green untouched).
//
// Gives { size, levels }: levels[(y * size + x) * 3 + channel].
function tileLevels(token, { strength, cell }) {
  const blue = tileBlue(token)
  const size = CELLS * cell
  const levels = new Uint8Array(size * size * 3)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const b = blue[Math.floor(y / cell) * CELLS + Math.floor(x / cell)] * strength
      const i = (y * size + x) * 3
      levels[i] = dithered(b / 7, x, y, 1)
      levels[i + 1] = dithered((strength - b) / 7, x, y, 2)
      levels[i + 2] = dithered(b, x, y, 0)
    }
  }
  return { size, levels }
}

// A layer with the same opacity everywhere, strength/255, turns the page
// under it down by that much and adds its own colour times its opacity. The
// colour that adds `level`, whichever way the browser rounds: never above
// level × 255 / strength.
const colourFor = (level, strength) => Math.min(255, Math.floor((level * 255) / strength))

// The tile as RGBA pixels, `scale` pixels per CSS px
export function tilePixels(token, { strength = 8, cell = cellPx(1), scale = 1 } = {}) {
  const { size, levels } = tileLevels(token, { strength, cell })
  const width = size * scale
  const data = new Uint8ClampedArray(width * width * 4)
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const from = (Math.floor(y / scale) * size + Math.floor(x / scale)) * 3
      const i = (y * width + x) * 4
      for (let c = 0; c < 3; c++) data[i + c] = colourFor(levels[from + c], strength)
      data[i + 3] = strength
    }
  }
  return { width, height: width, data }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes) {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const be32 = (n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]

function pngChunk(type, data) {
  const body = [...type].map((ch) => ch.charCodeAt(0)).concat(Array.from(data))
  return [...be32(data.length), ...body, ...be32(crc32(body))]
}

// The tile as a PNG, written out byte by byte. A canvas would be less code,
// but browsers that guard against fingerprinting hand back a canvas's
// pixels changed, and here every level counts.
export function tilePng(token, { strength = 8, cell = cellPx(1) } = {}) {
  const { size, levels } = tileLevels(token, { strength, cell })
  // one palette entry for each colour used
  const palette = []
  const indexOf = new Map()
  const rows = []
  for (let y = 0; y < size; y++) {
    rows.push(0) // filter: none
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 3
      const key = (levels[i] << 16) | (levels[i + 1] << 8) | levels[i + 2]
      if (!indexOf.has(key)) {
        indexOf.set(key, palette.length / 3)
        palette.push(colourFor(levels[i], strength), colourFor(levels[i + 1], strength), colourFor(levels[i + 2], strength))
      }
      rows.push(indexOf.get(key))
    }
  }
  if (palette.length / 3 > 256) throw new Error('watermark strength too high for one palette')
  // zlib, stored (not compressed): a tile is a few kB
  let a = 1
  let b = 0
  for (const byte of rows) {
    a = (a + byte) % 65521
    b = (b + a) % 65521
  }
  const zlib = [0x78, 0x01]
  for (let at = 0; at < rows.length; at += 65535) {
    const block = rows.slice(at, at + 65535)
    const last = at + 65535 >= rows.length ? 1 : 0
    zlib.push(last, block.length & 0xff, block.length >>> 8, ~block.length & 0xff, (~block.length >>> 8) & 0xff, ...block)
  }
  zlib.push(...be32(((b << 16) | a) >>> 0))
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...pngChunk('IHDR', [...be32(size), ...be32(size), 8, 3, 0, 0, 0]),
    ...pngChunk('PLTE', palette),
    ...pngChunk('tRNS', Array.from({ length: palette.length / 3 }, () => strength)),
    ...pngChunk('IDAT', zlib),
    ...pngChunk('IEND', [])
  ])
}

function dataUrl(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:image/png;base64,${btoa(text)}`
}

// --- on the page ---

// Lays the pattern over the whole page and keeps it there. Gives back a
// function that takes it off for good.
//
// The layer covers the whole document, not the screen, so it scrolls with
// the page. Anything fixed to the screen (a header) has it slide past
// instead. Content scrolling inside its own box (a dialog, a drawer) does
// the same.
//
// Every style is inline and !important, so no stylesheet can hide it. When
// it is taken off the page or hidden anyway (developer tools, a script), it
// is put back and onTamper(kind) is called once:
//   'removed'   the layer was taken out of the page
//   'hidden'    its own style was changed to hide it
//   'restyled'  its style keeps being changed (something fights it; often a
//               browser extension that restyles pages)
//
// exceptBottom: a selector for a footer to leave uncovered. Only its own
// height is left out (BOTTOM_MAX_PX at most), and only while it ends the
// page, so moving or growing it never uncovers the content above.
export const TAMPER_KINDS = ['removed', 'hidden', 'restyled']
const CHECK_EVERY_MS = 2000
const RESTYLES_ALLOWED = 20 // within RESTYLE_WINDOW_MS, before it counts as 'restyled'
const RESTYLE_WINDOW_MS = 10000
const BOTTOM_MAX_PX = 1200

export function mountWatermark(token, { strength = 8, zIndex = 2147483647, onTamper = null, exceptBottom = '' } = {}) {
  // the tile for this screen; made again when the page moves to a screen of
  // another pixel ratio or is zoomed
  let cell = 0
  let declarations = []
  const draw = () => {
    const next = cellPx(window.devicePixelRatio || 1)
    if (next === cell) return
    cell = next
    declarations = [
      'position:absolute',
      'top:0',
      'left:0',
      'margin:0',
      'padding:0',
      'border:0',
      'pointer-events:none',
      `z-index:${zIndex}`,
      `background-image:url(${dataUrl(tilePng(token, { strength, cell }))})`,
      'background-repeat:repeat',
      'background-position:0 0',
      `background-size:${CELLS * cell}px ${CELLS * cell}px`,
      'image-rendering:pixelated',
      'opacity:1',
      'display:block',
      'visibility:visible',
      'filter:none',
      'transform:none',
      'clip-path:none',
      'mask:none',
      'mix-blend-mode:normal'
    ]
  }
  const style = (extra = []) => [...declarations, ...extra].map((d) => `${d} !important`).join(';')

  const layer = document.createElement('div')
  layer.setAttribute('aria-hidden', 'true')
  let stopped = false
  let expected = ''
  let reported = false
  let restyles = []
  const tracked = new WeakSet()

  const tamper = (kind) => {
    if (stopped || reported || !onTamper) return
    reported = true
    onTamper(kind)
  }

  // sized to the page; measured without the layer, which would otherwise keep
  // the page as tall as it once was
  const place = () => {
    if (stopped) return
    mutations.disconnect()
    draw()
    layer.setAttribute('style', style())
    const root = document.documentElement
    const width = Math.max(root.scrollWidth, root.clientWidth)
    const height = Math.max(root.scrollHeight, root.clientHeight)
    expected = style([`width:${width}px`, `height:${height - bottomBand(height)}px`])
    layer.setAttribute('style', expected)
    for (const name of layer.getAttributeNames()) if (name !== 'style' && name !== 'aria-hidden') layer.removeAttribute(name)
    if (layer.parentNode !== document.body || document.body.lastElementChild !== layer) document.body.appendChild(layer)
    mutations.observe(document.body, { childList: true })
    mutations.observe(layer, { attributes: true })
  }

  // the footer's height when it ends a page this tall, else 0
  const bottomBand = (height) => {
    const footer = exceptBottom && document.querySelector(exceptBottom)
    if (!footer) return 0
    const rect = footer.getBoundingClientRect()
    if (Math.abs(rect.bottom + window.scrollY - height) > 80) return 0
    return Math.max(0, Math.min(rect.height, BOTTOM_MAX_PX, height * 0.6))
  }

  const hidden = () => {
    const css = getComputedStyle(layer)
    return (
      css.display === 'none' ||
      css.visibility !== 'visible' ||
      Number(css.opacity) < 0.99 ||
      css.backgroundImage === 'none' ||
      css.position !== 'absolute' ||
      (css.filter && css.filter !== 'none') ||
      (css.transform && css.transform !== 'none')
    )
  }

  // what happened to the layer, before it is put back
  const inspect = (records = []) => {
    if (stopped) return
    if (!layer.isConnected || layer.parentNode !== document.body || records.some((r) => [...r.removedNodes].includes(layer))) {
      tamper('removed')
    } else if (hidden()) {
      tamper('hidden')
    } else if (records.some((r) => r.type === 'attributes')) {
      const now = Date.now()
      restyles = [...restyles.filter((t) => now - t < RESTYLE_WINDOW_MS), now]
      if (restyles.length > RESTYLES_ALLOWED) tamper('restyled')
    }
  }

  // the page grows or shrinks with what is inside body
  const resizes = new ResizeObserver(() => {
    if (!layer.isConnected || layer.parentNode !== document.body) inspect() // e.g. a new body
    place()
  })
  const track = () => {
    for (const el of [document.body, ...document.body.children]) {
      if (el === layer || tracked.has(el)) continue
      tracked.add(el)
      resizes.observe(el)
    }
  }
  const mutations = new MutationObserver((records) => {
    inspect(records)
    if (records.some((r) => r.type === 'childList')) track()
    place()
  })
  // also catches what observers cannot see: a new body, observers stopped,
  // the window moved to another screen
  const timer = setInterval(() => {
    const changed = layer.getAttribute('style') !== expected
    inspect(changed ? [{ type: 'attributes', removedNodes: [] }] : [])
    if (changed || !layer.isConnected || document.body.lastElementChild !== layer || cellPx(window.devicePixelRatio || 1) !== cell) {
      track()
      place()
    }
  }, CHECK_EVERY_MS)
  window.addEventListener('resize', place)
  place()
  track()
  return () => {
    stopped = true
    clearInterval(timer)
    mutations.disconnect()
    resizes.disconnect()
    window.removeEventListener('resize', place)
    layer.remove()
  }
}

// --- reading a screenshot ---

function boxMean(src, w, h, r) {
  const W = w + 1
  const sat = new Float64Array(W * (h + 1))
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) {
      row += src[y * w + x]
      sat[(y + 1) * W + x + 1] = sat[y * W + x + 1] + row
    }
  }
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r)
    const y1 = Math.min(h, y + r + 1)
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r)
      const x1 = Math.min(w, x + r + 1)
      out[y * w + x] = (sat[y1 * W + x1] - sat[y0 * W + x1] - sat[y1 * W + x0] + sat[y0 * W + x0]) / ((y1 - y0) * (x1 - x0))
    }
  }
  return out
}

// What is read: how blue against yellow each pixel is (JPEG's Cb, which it
// keeps apart from brightness). Gray text and gray edges are nothing in it,
// so most of a page is quiet here. `luma` instead reads brightness, where a
// trace of the pattern is left in a screenshot turned gray.
function plane(data, count, luma) {
  const out = new Float32Array(count)
  if (luma) for (let i = 0; i < count; i++) out[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
  else for (let i = 0; i < count; i++) out[i] = -0.168736 * data[i * 4] - 0.331264 * data[i * 4 + 1] + 0.5 * data[i * 4 + 2]
  return out
}

// The pattern moves a pixel by 2–3 levels from its surroundings, and JPEG
// can double that; anything much more is the page, not the pattern
const CLIP = 6

// the plane minus its quiet surroundings, clipped, and zero where the page
// itself is busy (coloured edges, photos): what is left is mostly the pattern
function residual(values, weight, w, h, radius) {
  const weighted = new Float32Array(w * h)
  for (let i = 0; i < weighted.length; i++) weighted[i] = values[i] * weight[i]
  const sum = boxMean(weighted, w, h, radius)
  const total = boxMean(weight, w, h, radius)
  const out = new Float32Array(w * h)
  for (let i = 0; i < out.length; i++) {
    if (!weight[i] || total[i] < 1e-3) continue
    out[i] = Math.max(-CLIP, Math.min(CLIP, values[i] - sum[i] / total[i])) * weight[i]
  }
  return out
}

// 1 where the page is flat enough for the pattern to show, falling to 0
// around coloured edges and photos
const QUIET_BELOW = 3
const BUSY_ABOVE = 7

function quietness(values, w, h) {
  const mean = boxMean(values, w, h, 4)
  const deviation = new Float32Array(w * h)
  for (let i = 0; i < deviation.length; i++) deviation[i] = Math.abs(values[i] - mean[i])
  const activity = boxMean(deviation, w, h, 6)
  const weight = new Float32Array(w * h)
  for (let i = 0; i < weight.length; i++) {
    const a = activity[i]
    weight[i] = a < QUIET_BELOW ? 1 : a < BUSY_ABOVE ? (BUSY_ABOVE - a) / (BUSY_ABOVE - QUIET_BELOW) : 0
  }
  return weight
}

// --- how big a tile is in the screenshot ---

// A screenshot passed on has usually been made smaller, by an amount nobody
// wrote down. Whatever its size, a pattern that repeats every `period`
// pixels shows in the picture's spectrum as a grid of peaks, at every
// multiple of 1/period across and down. No peak stands out by itself, but
// all of them added up do, long before the pattern can be seen any other
// way: the search tries every period and adds up where its peaks would be.

// in place; re and im hold `size` (a power of two) values, `stride` apart
function fft(re, im, start, stride, size) {
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const a = start + i * stride
      const b = start + j * stride
      let t = re[a]
      re[a] = re[b]
      re[b] = t
      t = im[a]
      im[a] = im[b]
      im[b] = t
    }
  }
  for (let len = 2; len <= size; len <<= 1) {
    const angle = (-2 * Math.PI) / len
    const stepRe = Math.cos(angle)
    const stepIm = Math.sin(angle)
    for (let i = 0; i < size; i += len) {
      let wRe = 1
      let wIm = 0
      for (let k = 0; k < len >> 1; k++) {
        const a = start + (i + k) * stride
        const b = start + (i + k + (len >> 1)) * stride
        const tRe = re[b] * wRe - im[b] * wIm
        const tIm = re[b] * wIm + im[b] * wRe
        re[b] = re[a] - tRe
        im[b] = im[a] - tIm
        re[a] += tRe
        im[a] += tIm
        const next = wRe * stepRe - wIm * stepIm
        wIm = wRe * stepIm + wIm * stepRe
        wRe = next
      }
    }
  }
}

const SPECTRUM_SIDE = 2048 // the picture is shrunk to fit; the search costs the same whatever its size
const HARMONICS = 12 // peaks added up each way; past a tile's 15 cells there is little
const PEAK_CAP = 12
const PERIODS = 4
const SHORTEST_PERIOD = 40 // a phone's tile in a screenshot shrunk to a fifth

// The likeliest tile periods in pixels, best first: [{ period, z }], z being
// how far the peaks of that period stand above chance
function findPeriods(values, weight, w, h) {
  const shrink = Math.ceil(Math.max(w, h) / SPECTRUM_SIDE)
  // cells are a few shrunk pixels to a dozen: their surroundings are 8 around
  const r = residual(values, weight, w, h, 8 * shrink)
  const sw = Math.floor(w / shrink)
  const sh = Math.floor(h / shrink)
  if (sw < 48 || sh < 48) return []
  let mx = 64
  while (mx < sw) mx *= 2
  let my = 64
  while (my < sh) my *= 2
  const re = new Float32Array(mx * my)
  const im = new Float32Array(mx * my)
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let sum = 0
      for (let dy = 0; dy < shrink; dy++) for (let dx = 0; dx < shrink; dx++) sum += r[(y * shrink + dy) * w + x * shrink + dx]
      re[y * mx + x] = sum
    }
  }
  for (let y = 0; y < sh; y++) fft(re, im, y * mx, 1, mx)
  for (let x = 0; x < mx; x++) fft(re, im, x, mx, my)
  // power, over what is usual around it in the spectrum: the page's own
  // detail is far stronger in some parts of it than others. A peak counts
  // for PEAK_CAP at most, so that no single one (a striped background) can
  // pass for a whole grid.
  const power = re
  for (let i = 0; i < power.length; i++) power[i] = re[i] * re[i] + im[i] * im[i]
  const usual = boxMean(power, mx, my, 6)
  for (let i = 0; i < power.length; i++) power[i] = usual[i] ? Math.min(PEAK_CAP, power[i] / usual[i]) : 1
  // JPEG works in blocks of 8 pixels (16 for colour), which leaves a grid of
  // peaks of its own: those count as nothing
  const blockPeaks = (size) => {
    const marked = new Uint8Array(size)
    for (let k = 1; k < 16; k++) {
      const at = (k * shrink * size) / 16
      if (at >= size) break
      for (let d = -1; d <= 1; d++) marked[(Math.round(at) + d + size) % size] = 1
    }
    return marked
  }
  const blockX = blockPeaks(mx)
  const blockY = blockPeaks(my)
  for (let v = 0; v < my; v++) {
    for (let u = 0; u < mx; u++) if (blockX[u] || blockY[v]) power[v * mx + u] = 1
  }

  // a tile's cells have the spectrum of a box: weaker towards 15 peaks out
  const fade = Array.from({ length: HARMONICS + 1 }, (_, k) => (k ? (Math.sin((Math.PI * k) / CELLS) / ((Math.PI * k) / CELLS)) ** 2 : 1))
  const score = (period) => {
    let sum = 0
    let norm = 0
    // not the peaks straight across or straight down: every horizontal and
    // vertical edge of the page puts its own there
    for (let k = 1; k <= HARMONICS; k++) {
      const fx = k / period
      if (fx >= 0.5) break
      const u = Math.round(fx * mx) % mx
      for (let l = -HARMONICS; l <= HARMONICS; l++) {
        if (!l || Math.abs(l) / period >= 0.5) continue
        const v = (Math.round((l / period) * my) + my) % my
        const weightHere = fade[k] * fade[Math.abs(l)]
        sum += weightHere * (power[v * mx + u] - 1)
        norm += weightHere * weightHere
      }
    }
    return norm ? sum / Math.sqrt(norm) : 0
  }
  // periods close enough that the outermost peak moves half a spectrum bin
  const trials = []
  const longest = Math.min(sw, sh) / 1.5
  for (let period = SHORTEST_PERIOD / shrink; period <= longest; period += (0.5 * period * period) / (HARMONICS * Math.max(mx, my))) {
    trials.push({ period, z: score(period) })
  }
  const found = []
  const byScore = trials.map((_, i) => i).sort((a, b) => trials[b].z - trials[a].z)
  for (const i of byScore) {
    if (found.length === PERIODS) break
    const { period, z } = trials[i]
    if ((i > 0 && trials[i - 1].z > z) || (i + 1 < trials.length && trials[i + 1].z > z)) continue
    // the top of the peak, between trials
    let exact = period
    if (i > 0 && i + 1 < trials.length) {
      const bend = trials[i - 1].z - 2 * z + trials[i + 1].z
      if (bend < 0) exact += Math.max(-0.5, Math.min(0.5, (0.5 * (trials[i - 1].z - trials[i + 1].z)) / bend)) * (trials[i + 1].period - period)
    }
    if (found.some((f) => Math.abs(f.period / shrink / exact - 1) < 0.015)) continue
    found.push({ period: exact * shrink, z })
  }
  // A tile's peaks are also those of a half or a fifth of it, which can
  // score as well; of the periods about as strong as the strongest, the
  // longest is the tile
  const strong = found.filter((f) => f.z >= 0.5 * found[0].z).sort((a, b) => b.period - a.period)
  return [...strong, ...found.filter((f) => !strong.includes(f))]
}

const SUB = 6 // bins per cell when folding; a cell is read from the middle 4×4
const BINS = CELLS * SUB

function fold(r, weight, w, h, px, py) {
  const sum = new Float64Array(BINS * BINS)
  const count = new Float64Array(BINS * BINS)
  const column = new Int32Array(w)
  for (let x = 0; x < w; x++) column[x] = Math.floor((((x + 0.5) % px) / px) * BINS) % BINS
  for (let y = 0; y < h; y++) {
    const row = (Math.floor((((y + 0.5) % py) / py) * BINS) % BINS) * BINS
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!weight[i]) continue
      sum[row + column[x]] += r[i]
      count[row + column[x]] += weight[i]
    }
  }
  return { sum, count }
}

// the value of every cell when the tile starts `shift` bins into the fold
function cellValues(folded, sx, sy) {
  const out = new Float64Array(CELLS * CELLS)
  for (let cell = 0; cell < out.length; cell++) {
    const cy = Math.floor(cell / CELLS)
    const cx = cell % CELLS
    let sum = 0
    let count = 0
    for (let dy = 1; dy < SUB - 1; dy++) {
      const by = ((cy * SUB + dy + sy) % BINS) * BINS
      for (let dx = 1; dx < SUB - 1; dx++) {
        const b = by + ((cx * SUB + dx + sx) % BINS)
        sum += folded.sum[b]
        count += folded.count[b]
      }
    }
    out[cell] = count ? sum / count : 0
  }
  return out
}

// A cell reaches the fold changed twice over: drawn by how it differs from
// the cells around it (tileBlue), then read by how each pixel differs from
// its surroundings (residual). Both are blurs taken away, and the fold is
// one tile, so both can be undone in its spectrum, as far as the noise
// allows: frequencies the two nearly removed are left small.
const RADIUS_CELLS = 1
const EQUALIZE = 0.15

function boxSpectrum(radius, binPx) {
  const half = (2 * radius + 1) / binPx / 2
  const taps = []
  for (let d = -Math.ceil(half + 0.5); d <= Math.ceil(half + 0.5); d++) {
    const overlap = Math.max(0, Math.min(d + 0.5, half) - Math.max(d - 0.5, -half))
    if (overlap > 0) taps.push([d, overlap])
  }
  const total = taps.reduce((sum, [, o]) => sum + o, 0)
  return Array.from({ length: BINS }, (_, f) => taps.reduce((sum, [d, o]) => sum + (o / total) * Math.cos((2 * Math.PI * f * d) / BINS), 0))
}

const COS = Array.from({ length: BINS }, (_, k) => Math.cos((2 * Math.PI * k) / BINS))
const SIN = Array.from({ length: BINS }, (_, k) => Math.sin((2 * Math.PI * k) / BINS))

// one-dimensional DFT of every row (stride 1) or column (stride BINS)
function dft(re, im, alongRows, inverse) {
  const outRe = new Float64Array(re.length)
  const outIm = new Float64Array(re.length)
  const sign = inverse ? 1 : -1
  for (let line = 0; line < BINS; line++) {
    const at = (k) => (alongRows ? line * BINS + k : k * BINS + line)
    for (let f = 0; f < BINS; f++) {
      let sr = 0
      let si = 0
      for (let k = 0; k < BINS; k++) {
        const t = (f * k) % BINS
        const c = COS[t]
        const s = sign * SIN[t]
        const i = at(k)
        sr += re[i] * c - im[i] * s
        si += re[i] * s + im[i] * c
      }
      outRe[at(f)] = inverse ? sr / BINS : sr
      outIm[at(f)] = inverse ? si / BINS : si
    }
  }
  return [outRe, outIm]
}

function equalizeFold(folded, radius, px, py) {
  const value = new Float64Array(BINS * BINS)
  for (let b = 0; b < value.length; b++) value[b] = folded.count[b] ? folded.sum[b] / folded.count[b] : 0
  let [re, im] = dft(value, new Float64Array(value.length), true, false)
  ;[re, im] = dft(re, im, false, false)
  const hx = boxSpectrum(radius, px / BINS)
  const hy = boxSpectrum(radius, py / BINS)
  for (let fy = 0; fy < BINS; fy++) {
    for (let fx = 0; fx < BINS; fx++) {
      const g = (1 - hy[fy] * hx[fx]) * (1 - boxOfThree(fy % CELLS) * boxOfThree(fx % CELLS))
      const gain = g / (g * g + EQUALIZE)
      re[fy * BINS + fx] *= gain
      im[fy * BINS + fx] *= gain
    }
  }
  ;[re, im] = dft(re, im, false, true)
  ;[re] = dft(re, im, true, true)
  const sum = new Float64Array(BINS * BINS)
  for (let b = 0; b < sum.length; b++) sum[b] = re[b] * folded.count[b]
  return { sum, count: folded.count }
}

// Where the tile may start: the places in the fold where the fixed pattern
// stands out most, best first, each with how far above chance it stands (z)
const STARTS = 3

function findTileStarts(folded) {
  // middle[b]: the middle of a cell whose corner is bin b
  const middle = new Float64Array(BINS * BINS)
  for (let y = 0; y < BINS; y++) {
    for (let x = 0; x < BINS; x++) {
      let sum = 0
      let count = 0
      for (let dy = 1; dy < SUB - 1; dy++) {
        const by = ((y + dy) % BINS) * BINS
        for (let dx = 1; dx < SUB - 1; dx++) {
          sum += folded.sum[by + ((x + dx) % BINS)]
          count += folded.count[by + ((x + dx) % BINS)]
        }
      }
      middle[y * BINS + x] = count ? sum / count : 0
    }
  }
  const cellX = LAYOUT.syncCells.map((cell) => (cell % CELLS) * SUB)
  const cellY = LAYOUT.syncCells.map((cell) => Math.floor(cell / CELLS) * SUB)
  const scores = new Float64Array(BINS * BINS)
  for (let sy = 0; sy < BINS; sy++) {
    for (let sx = 0; sx < BINS; sx++) {
      let dot = 0
      let power = 0
      for (let k = 0; k < SYNC_CELLS; k++) {
        const v = middle[((cellY[k] + sy) % BINS) * BINS + ((cellX[k] + sx) % BINS)]
        dot += LAYOUT.syncSigns[k] * v
        power += v * v
      }
      scores[sy * BINS + sx] = power ? dot / Math.sqrt(power * SYNC_CELLS) : 0
    }
  }
  let mean = 0
  for (const s of scores) mean += Math.abs(s)
  mean /= scores.length
  let spread = 0
  for (const s of scores) spread += (Math.abs(s) - mean) ** 2
  spread = Math.sqrt(spread / scores.length) || 1
  const order = Array.from(scores.keys()).sort((a, b) => Math.abs(scores[b]) - Math.abs(scores[a]))
  const starts = []
  for (const at of order) {
    if (starts.length === STARTS) break
    const sx = at % BINS
    const sy = Math.floor(at / BINS)
    // not the same place again, a bin or two over
    const apart = (a, b) => Math.min(Math.abs(a - b), BINS - Math.abs(a - b))
    if (starts.some((s) => apart(s.sx, sx) < SUB / 2 && apart(s.sy, sy) < SUB / 2)) continue
    starts.push({ sx, sy, score: scores[at], z: (Math.abs(scores[at]) - mean) / spread })
  }
  return starts
}

// The codeword nearest to what the cells say (ordered statistics decoding):
// the code's 40 bits follow from any 40 cells that do not depend on each
// other, so take the 40 surest, and try them as read, then with every one,
// two or three of them flipped (10,701 tries); keep the codeword the other
// 140 cells agree with most.
//
// soft[i]: how blue the cell of codeword bit i is, less whitening (above 0
// for a 1). Gives { token, match }: match is 1 when every cell agrees with
// the codeword, and 0.47 or so for cells of no pattern (see MIN_MATCH).
const FLIPS = 3

export function nearestCodeword(soft) {
  const order = Array.from({ length: CODE_BITS }, (_, i) => i).sort((a, b) => Math.abs(soft[b]) - Math.abs(soft[a]))
  const rows = LAYOUT.rows.map((row) => row.slice())
  // rows[j] ends up the only one with a 1 in column pivots[j]
  const pivots = []
  for (const column of order) {
    if (pivots.length === TOKEN_BITS) break
    const rank = pivots.length
    let found = -1
    for (let j = rank; j < TOKEN_BITS; j++) {
      if (getBit(rows[j], column)) {
        found = j
        break
      }
    }
    if (found < 0) continue
    ;[rows[rank], rows[found]] = [rows[found], rows[rank]]
    for (let j = 0; j < TOKEN_BITS; j++) {
      if (j !== rank && getBit(rows[j], column)) for (let w = 0; w < WORDS; w++) rows[j][w] ^= rows[rank][w]
    }
    pivots.push(column)
  }
  if (pivots.length < TOKEN_BITS) return null

  // `differs`: the codeword of the 40 surest cells as read, XOR what every
  // cell reads as. Its cost: the sureness of the cells it has a 1 for.
  const sure = new Float64Array(WORDS * 32)
  let total = 0
  let power = 0
  for (let i = 0; i < CODE_BITS; i++) {
    sure[i] = Math.abs(soft[i])
    total += sure[i]
    power += soft[i] * soft[i]
  }
  const base = new Uint32Array(WORDS)
  for (let i = 0; i < CODE_BITS; i++) if (soft[i] > 0) flipBit(base, i)
  pivots.forEach((column, j) => {
    if (soft[column] > 0) for (let w = 0; w < WORDS; w++) base[w] ^= rows[j][w]
  })
  // (the code's own bits, after the codeword, cost nothing: sure is 0 there)
  const cost = (word, limit) => {
    let sum = 0
    for (let w = 0; w < WORDS && sum < limit; w++) {
      let bits = word[w]
      while (bits) {
        const low = bits & -bits
        sum += sure[w * 32 + (31 - Math.clz32(low))]
        bits ^= low
      }
    }
    return sum
  }
  let best = base.slice()
  let bestCost = cost(base, Infinity)
  const tryWord = (word) => {
    const c = cost(word, bestCost)
    if (c < bestCost) {
      bestCost = c
      best = word.slice()
    }
  }
  const one = new Uint32Array(WORDS)
  const two = new Uint32Array(WORDS)
  const three = new Uint32Array(WORDS)
  for (let a = 0; a < TOKEN_BITS; a++) {
    for (let w = 0; w < WORDS; w++) one[w] = base[w] ^ rows[a][w]
    tryWord(one)
    for (let b = a + 1; FLIPS > 1 && b < TOKEN_BITS; b++) {
      for (let w = 0; w < WORDS; w++) two[w] = one[w] ^ rows[b][w]
      tryWord(two)
      for (let c = b + 1; FLIPS > 2 && c < TOKEN_BITS; c++) {
        for (let w = 0; w < WORDS; w++) three[w] = two[w] ^ rows[c][w]
        tryWord(three)
      }
    }
  }
  // base had the code's bits of the cells as read (none); XORing rows in
  // has left the code's bits of the codeword chosen
  const bits = Array.from({ length: TOKEN_BITS }, (_, k) => getBit(best, CODE_BITS + k))
  return { token: bitsToken(bits), match: power ? (total - 2 * bestCost) / Math.sqrt(power * CODE_BITS) : 0 }
}

function readCode(values) {
  const soft = new Float64Array(CODE_BITS)
  LAYOUT.codeCells.forEach((cell, i) => (soft[i] = LAYOUT.whitening[i] ? -values[cell] : values[cell]))
  return nearestCodeword(soft)
}

// screenshots as browsers take them: a tile is CELLS cells of cellPx CSS px,
// times the screen's pixel ratio
const SCREEN_RATIOS = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.625, 2.75, 3, 3.5, 4]
// What decides is how well the cells match the nearest codeword. Cells of
// no pattern match some codeword by 0.47 or so (there are 2^40 to choose
// from): of 60,000 tries on noise, one in 12 reached 0.50, one in 100 0.52,
// one in 1,200 0.54, one reached 0.57 and none more.
//   MIN_MATCH   read: noise gets here less than once in a million tries, a
//               screenshot without the pattern (20 tries) less than once in
//               10,000
//   WEAK_MATCH  not read, but worth looking the code up: a code that was
//               handed out is no accident (one in ten million is)
//   SURE_MATCH  read so well that nothing else needs trying
// A period from the spectrum is tried when it stands this far above chance
// (MIN_PERIOD_Z; without the pattern the best stays under 4); a tile start,
// at a screen's own size, when it stands this far above the rest
// (MIN_SYNC_Z).
export const MIN_MATCH = 0.58
export const WEAK_MATCH = 0.5
const SURE_MATCH = 0.7
const MIN_PERIOD_Z = 6
const MIN_SYNC_Z = 4
const TRIES = 4
const MAYBES = 3

// image: { width, height, data } as from getImageData. Gives back
//   { ok: true, token, match, z, period, inverted, gray }, or
//   { ok: false, reason, match, maybe }: maybe holds the codes that nearly
//   read, likeliest first, for the caller to look up
export function decodeWatermark(image, { debug = null } = {}) {
  const result = decodePlane(image, false, debug)
  // a screenshot turned gray has no colour left to read: brightness then
  return result.gray ? decodePlane(image, true, debug) : result
}

function decodePlane(image, luma, debug) {
  const { width: w, height: h, data } = image
  const values = plane(data, w * h, luma)
  if (!luma) {
    let colour = 0
    for (let i = 0; i < values.length; i += 7) colour = Math.max(colour, Math.abs(values[i]))
    if (colour < 1) return { ok: false, reason: 'no colour', match: 0, maybe: [], gray: true }
  }
  const weight = quietness(values, w, h)
  const residuals = new Map()
  // the fold at this period, and where the tile may start in it
  const look = (px, py, from) => {
    const radius = Math.max(2, Math.round((RADIUS_CELLS * (px + py)) / 2 / CELLS))
    if (!residuals.has(radius)) residuals.set(radius, residual(values, weight, w, h, radius))
    const folded = equalizeFold(fold(residuals.get(radius), weight, w, h, px, py), radius, px, py)
    return findTileStarts(folded).map((start) => ({ px, py, from, folded, start }))
  }
  const tried = []
  if (debug) debug.tried = tried
  let best = null
  const read = (found) => {
    for (const { px, folded, start } of found) {
      const sign = start.score < 0 ? -1 : 1 // colours inverted
      const values = cellValues(folded, start.sx, start.sy).map((v) => v * sign)
      const code = readCode(values)
      if (!code) continue
      tried.push({ px, start, values, token: code.token, match: code.match })
      if (!best || code.match > best.match) best = { ...code, z: round(start.z), period: round(px), inverted: sign < 0, gray: luma }
    }
    return best && best.match >= SURE_MATCH
  }
  const result = () => {
    if (!best) return { ok: false, reason: 'no tile pattern', match: 0, maybe: [] }
    best.match = round(best.match)
    if (best.match >= MIN_MATCH) return { ok: true, ...best }
    const maybe = [...new Set(tried.filter((t) => t.match >= WEAK_MATCH).sort((a, b) => b.match - a.match).map((t) => t.token))].slice(0, MAYBES)
    return { ok: false, reason: maybe.length ? 'code unsure' : 'code unreadable', match: best.match, maybe }
  }

  // 1. the periods the spectrum shows. One is within a hair of the truth,
  // and over a wide picture a hair adds up to half a cell: the fixed pattern
  // stands out most at the exact one.
  const periods = findPeriods(values, weight, w, h)
  if (debug) debug.periods = periods
  for (const { period, z } of periods.slice(0, 3)) {
    if (z < MIN_PERIOD_Z) continue
    const step = (0.012 * period * period) / Math.max(w, h)
    for (const k of [0, -1, 1, -2, 2, -3, 3]) {
      if (read(look(period + k * step, period + k * step, 'spectrum').slice(0, 1))) return result()
    }
  }

  // 2. a piece too small to hold several tiles shows no period: the sizes
  // screens give, read where the fixed pattern stands out most
  const screens = []
  for (const ratio of SCREEN_RATIOS) {
    const period = CELLS * cellPx(ratio) * ratio
    if (period <= 1.25 * Math.max(w, h)) screens.push(...look(period, period, 'screen'))
  }
  screens.sort((a, b) => b.start.z - a.start.z)
  read(screens.slice(0, TRIES).filter((t) => t.start.z >= MIN_SYNC_Z))
  return result()
}

function round(n) {
  return Math.round(n * 100) / 100
}
