// 截圖浮水印（概念驗證）: a pattern too faint to see, laid over the whole
// page, that carries a random 40-bit code. A screenshot of the page, or a
// piece of one, is enough to read the code back; only the server knows which
// account and session a code was handed to.
//
// The pattern is one tile of CELLS × CELLS cells repeated across the screen.
// Each cell is a touch lighter or darker (`strength` levels out of 255, the
// difference between a light and a dark cell). A tile holds
//   - SYNC_CELLS cells of a fixed pattern, to find where tiles start, and
//   - the code plus a CRC-16, each bit in REPS cells spread over the tile.
// Reading folds every tile of the screenshot onto one (so a bigger piece
// reads more surely), finds the fixed pattern in it, then the code.

export const CELLS = 15
export const CELL_PX = 6 // CSS px; a tile is 90 px, not a multiple of JPEG's 8
export const TILE_PX = CELLS * CELL_PX
export const TOKEN_BITS = 40
const CRC_BITS = 16
const DATA_BITS = TOKEN_BITS + CRC_BITS
const REPS = 3
const SYNC_CELLS = CELLS * CELLS - DATA_BITS * REPS // 57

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

const LAYOUT = (() => {
  const random = prng(0x5c5c2026)
  const order = Array.from({ length: CELLS * CELLS }, (_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  const sign = () => (random() < 0.5 ? -1 : 1)
  const syncCells = order.slice(0, SYNC_CELLS)
  const syncSigns = syncCells.map(sign)
  // dataCells[rep][bit]: each copy of a bit sits somewhere else in the tile
  const dataCells = Array.from({ length: REPS }, (_, rep) =>
    order.slice(SYNC_CELLS + rep * DATA_BITS, SYNC_CELLS + (rep + 1) * DATA_BITS)
  )
  // XORed onto the bits so that no code is a flat tile
  const whitening = Array.from({ length: DATA_BITS }, () => (random() < 0.5 ? 1 : 0))
  return { syncCells, syncSigns, dataCells, whitening }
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

// CRC-16/CCITT-FALSE over the bits
function crc16(bits) {
  let crc = 0xffff
  for (const bit of bits) {
    const top = ((crc >> 15) & 1) ^ bit
    crc = (crc << 1) & 0xffff
    if (top) crc ^= 0x1021
  }
  const out = []
  for (let i = CRC_BITS - 1; i >= 0; i--) out.push((crc >> i) & 1)
  return out
}

// +1 (lighter) or -1 (darker) for each cell, row by row
export function tileCells(token) {
  if (!isToken(token)) throw new Error(`not a watermark code: ${token}`)
  const payload = tokenBits(token)
  const bits = [...payload, ...crc16(payload)].map((bit, i) => bit ^ LAYOUT.whitening[i])
  const cells = new Int8Array(CELLS * CELLS)
  LAYOUT.syncCells.forEach((cell, k) => (cells[cell] = LAYOUT.syncSigns[k]))
  for (const row of LAYOUT.dataCells) row.forEach((cell, i) => (cells[cell] = bits[i] ? 1 : -1))
  return cells
}

// The tile as RGBA pixels, `scale` pixels per CSS px: white or black at an
// alpha of `strength`/255, so a light and a dark cell end up `strength`
// levels apart over any background
export function tilePixels(token, { strength = 3, scale = 1 } = {}) {
  const cells = tileCells(token)
  const cellPx = CELL_PX * scale
  const size = CELLS * cellPx
  const data = new Uint8ClampedArray(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const light = cells[Math.floor(y / cellPx) * CELLS + Math.floor(x / cellPx)] > 0
      const i = (y * size + x) * 4
      data[i] = data[i + 1] = data[i + 2] = light ? 255 : 0
      data[i + 3] = strength
    }
  }
  return { width: size, height: size, data }
}

// --- on the page ---

// Lays the pattern over the whole page and keeps it there. Gives back a
// function that takes it off for good.
//
// The layer covers the whole document, not the screen, so it scrolls with
// the page: a pattern that stays put while the text slides under it is easy
// to see. Anything fixed to the screen (a header) has it slide past instead.
// Content scrolling inside its own box (a dialog, a drawer) does the same.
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

export function mountWatermark(token, { strength = 3, zIndex = 2147483647, onTamper = null, exceptBottom = '' } = {}) {
  const tile = tilePixels(token, { strength })
  const canvas = document.createElement('canvas')
  canvas.width = tile.width
  canvas.height = tile.height
  canvas.getContext('2d').putImageData(new ImageData(tile.data, tile.width, tile.height), 0, 0)
  const declarations = [
    'position:absolute',
    'top:0',
    'left:0',
    'margin:0',
    'padding:0',
    'border:0',
    'pointer-events:none',
    `z-index:${zIndex}`,
    `background-image:url(${canvas.toDataURL('image/png')})`,
    'background-repeat:repeat',
    'background-position:0 0',
    `background-size:${TILE_PX}px ${TILE_PX}px`,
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
  // also catches what observers cannot see: a new body, observers stopped
  const timer = setInterval(() => {
    const changed = layer.getAttribute('style') !== expected
    inspect(changed ? [{ type: 'attributes', removedNodes: [] }] : [])
    if (changed || !layer.isConnected || document.body.lastElementChild !== layer) {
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

// The pattern moves a pixel by 1–2 levels from its surroundings; anything
// much more is the page, not the pattern
const CLIP = 4

// gray minus its quiet surroundings, clipped, and zero where the page itself
// is busy (text, photos): what is left is mostly the pattern
function residual(gray, weight, w, h, radius) {
  const weighted = new Float32Array(w * h)
  for (let i = 0; i < weighted.length; i++) weighted[i] = gray[i] * weight[i]
  const sum = boxMean(weighted, w, h, radius)
  const total = boxMean(weight, w, h, radius)
  const out = new Float32Array(w * h)
  for (let i = 0; i < out.length; i++) {
    if (!weight[i] || total[i] < 1e-3) continue
    out[i] = Math.max(-CLIP, Math.min(CLIP, gray[i] - sum[i] / total[i])) * weight[i]
  }
  return out
}

// 1 where the page is flat enough for the pattern to show (backgrounds,
// cards), falling to 0 around text, edges and photos
function quietness(gray, w, h) {
  const mean = boxMean(gray, w, h, 4)
  const deviation = new Float32Array(w * h)
  for (let i = 0; i < deviation.length; i++) deviation[i] = Math.abs(gray[i] - mean[i])
  const activity = boxMean(deviation, w, h, 6)
  const weight = new Float32Array(w * h)
  for (let i = 0; i < weight.length; i++) {
    const a = activity[i]
    weight[i] = a < 2 ? 1 : a < 5 ? (5 - a) / 3 : 0
  }
  return weight
}

// how alike the residual is to itself `lag` pixels across (axis 'x') or down
function autocorrelation(r, w, h, axis, minLag, maxLag) {
  const out = new Float64Array(maxLag + 2)
  const step = Math.max(1, Math.ceil((w * h) / 400000))
  for (let lag = Math.max(1, minLag - 1); lag <= maxLag + 1; lag++) {
    let sum = 0
    let count = 0
    if (axis === 'x') {
      for (let y = 0; y < h; y += step) {
        const row = y * w
        for (let x = 0; x + lag < w; x++) sum += r[row + x] * r[row + x + lag]
        count += w - lag
      }
    } else {
      for (let y = 0; y + lag < h; y += step) {
        const a = y * w
        const b = (y + lag) * w
        for (let x = 0; x < w; x++) sum += r[a + x] * r[b + x]
        count += w
      }
    }
    out[lag] = count ? sum / count : 0
  }
  return out
}

function peakAt(ac, lag) {
  const a = ac[lag - 1]
  const b = ac[lag]
  const c = ac[lag + 1]
  const bend = a - 2 * b + c
  // a peak is never more than half a lag off its highest sample; a nearly
  // flat top would otherwise throw it anywhere
  return bend < 0 ? lag + Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / bend)) : lag
}

// the best peak within ±reach of `near`
function peakNear(ac, near, reach, minLag, maxLag) {
  let best = -1
  for (let lag = Math.max(minLag, Math.floor(near - reach)); lag <= Math.min(maxLag, Math.ceil(near + reach)); lag++) {
    if (best < 0 || ac[lag] > ac[best]) best = lag
  }
  return best < 0 ? null : peakAt(ac, best)
}

// a period found at one tile, made exact from as many tiles as fit
function sharpen(ac, period, maxLag) {
  let p = period
  for (let k = 2; k * p <= maxLag; k *= 2) {
    const found = peakNear(ac, k * p, 2.5, 2, maxLag)
    if (found == null || Math.abs(found / k - p) > 2.5 / k) break
    p = found / k
  }
  return p
}

function strongestLags(ac, minLag, maxLag, count) {
  const peaks = []
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (ac[lag] > 0 && ac[lag] >= ac[lag - 1] && ac[lag] >= ac[lag + 1]) peaks.push(lag)
  }
  return peaks.sort((a, b) => ac[b] - ac[a]).slice(0, count)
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
function cellValues(folded, sx, sy, cells = null) {
  const out = new Float64Array(CELLS * CELLS)
  const which = cells || out.keys()
  for (const cell of which) {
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

// Subtracting the surroundings also takes away part of each cell's
// neighbours (a cell among others like it nearly vanishes). The fold is one
// tile, so that blur can be undone in its spectrum.
const RADIUS_CELLS = 1
const DECONVOLVE = 0.1 // keeps the frequencies the blur nearly removed from blowing up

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

function sharpenFold(folded, radius, px, py) {
  const value = new Float64Array(BINS * BINS)
  for (let b = 0; b < value.length; b++) value[b] = folded.count[b] ? folded.sum[b] / folded.count[b] : 0
  let [re, im] = dft(value, new Float64Array(value.length), true, false)
  ;[re, im] = dft(re, im, false, false)
  const hx = boxSpectrum(radius, px / BINS)
  const hy = boxSpectrum(radius, py / BINS)
  for (let fy = 0; fy < BINS; fy++) {
    for (let fx = 0; fx < BINS; fx++) {
      const g = 1 - hy[fy] * hx[fx]
      const gain = g / (g * g + DECONVOLVE)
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

function findTileStart(folded) {
  const scores = new Float64Array(BINS * BINS)
  let best = 0
  for (let sy = 0; sy < BINS; sy++) {
    for (let sx = 0; sx < BINS; sx++) {
      const v = cellValues(folded, sx, sy, LAYOUT.syncCells)
      let dot = 0
      let power = 0
      LAYOUT.syncCells.forEach((cell, k) => {
        dot += LAYOUT.syncSigns[k] * v[cell]
        power += v[cell] * v[cell]
      })
      const score = power ? dot / Math.sqrt(power * SYNC_CELLS) : 0
      scores[sy * BINS + sx] = score
      if (Math.abs(score) > Math.abs(scores[best])) best = sy * BINS + sx
    }
  }
  let mean = 0
  for (const s of scores) mean += Math.abs(s)
  mean /= scores.length
  let spread = 0
  for (const s of scores) spread += (Math.abs(s) - mean) ** 2
  spread = Math.sqrt(spread / scores.length) || 1
  return { sx: best % BINS, sy: Math.floor(best / BINS), score: scores[best], z: (Math.abs(scores[best]) - mean) / spread }
}

// Chase decoding: the CRC must hold, after flipping at most MAX_FLIPS of
// the CHASE_BITS least sure bits (22 tries)
const CHASE_BITS = 6
const MAX_FLIPS = 2

function readBits(values) {
  const soft = Array.from({ length: DATA_BITS }, (_, i) => LAYOUT.dataCells.reduce((sum, row) => sum + values[row[i]], 0))
  const hard = soft.map((s, i) => (s > 0 ? 1 : 0) ^ LAYOUT.whitening[i])
  const unsure = soft
    .map((s, i) => [Math.abs(s), i])
    .sort((a, b) => a[0] - b[0])
    .slice(0, CHASE_BITS)
    .map(([, i]) => i)
  const masks = Array.from({ length: 1 << CHASE_BITS }, (_, m) => m)
    .filter((m) => popcount(m) <= MAX_FLIPS)
    .sort((a, b) => popcount(a) - popcount(b) || a - b)
  for (const mask of masks) {
    const bits = hard.slice()
    unsure.forEach((bit, k) => {
      if (mask & (1 << k)) bits[bit] ^= 1
    })
    const payload = bits.slice(0, TOKEN_BITS)
    if (crc16(payload).every((bit, i) => bit === bits[TOKEN_BITS + i])) return { token: bitsToken(payload), flips: popcount(mask) }
  }
  return null
}

function popcount(n) {
  let c = 0
  for (; n; n >>= 1) c += n & 1
  return c
}

// screenshots as browsers take them: 90 px tiles times the screen's scale
const SCREEN_SCALES = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.625, 2.75, 3, 3.5, 4]
// how far above chance a tile start must stand out to be read at all
// (screenshots without the pattern stay under 6), and how many of the
// likeliest scales are read. A read that is not the code still passes the
// CRC about 22 × TRIES / 2^16 of the time (1 in 1,000); the server only
// accepts a code it handed out, which leaves that a 40-bit guess.
export const MIN_SYNC_Z = 5.5
const TRIES = 3

// image: { width, height, data } as from getImageData. Gives back
// { ok: true, token, scale, z, flips } or { ok: false, reason, z }
export function decodeWatermark(image, { debug = null } = {}) {
  const { width: w, height: h, data } = image
  const gray = new Float32Array(w * h)
  for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
  const weight = quietness(gray, w, h)
  const fine = residual(gray, weight, w, h, 4)

  const minLag = 30
  const maxX = Math.min(480, Math.floor(w * 0.6))
  const maxY = Math.min(480, Math.floor(h * 0.6))
  const candidates = []
  const add = (px, py, from) => {
    if (!(px >= minLag && py >= minLag && px < 1000 && py < 1000)) return
    if (!candidates.some((c) => Math.abs(c.px - px) < 0.3 && Math.abs(c.py - py) < 0.3)) candidates.push({ px, py, from })
  }
  if (maxX > minLag + 2 && maxY > minLag + 2) {
    const acX = autocorrelation(fine, w, h, 'x', minLag, maxX)
    const acY = autocorrelation(fine, w, h, 'y', minLag, maxY)
    for (const lag of strongestLags(acX, minLag, maxX, 5)) {
      const px = sharpen(acX, peakAt(acX, lag), maxX)
      const near = peakNear(acY, px, px * 0.04, minLag, maxY)
      add(px, near == null ? px : sharpen(acY, near, maxY), 'x')
    }
    for (const lag of strongestLags(acY, minLag, maxY, 3)) {
      const py = sharpen(acY, peakAt(acY, lag), maxY)
      const near = peakNear(acX, py, py * 0.04, minLag, maxX)
      add(near == null ? py : sharpen(acX, near, maxX), py, 'y')
    }
  }
  for (const s of SCREEN_SCALES) add(TILE_PX * s, TILE_PX * s, 'screen')

  const tried = []
  const residuals = new Map()
  for (const { px, py } of candidates) {
    const cell = (px + py) / 2 / CELLS
    const radius = Math.max(2, Math.round(RADIUS_CELLS * cell))
    if (!residuals.has(radius)) residuals.set(radius, residual(gray, weight, w, h, radius))
    const coarse = residuals.get(radius)
    const folded = sharpenFold(fold(coarse, weight, w, h, px, py), radius, px, py)
    tried.push({ px, py, folded, start: findTileStart(folded) })
  }
  tried.sort((a, b) => b.start.z - a.start.z)
  if (debug) debug.tried = tried.map((t) => ({ ...t, values: cellValues(t.folded, t.start.sx, t.start.sy) }))
  const top = tried[0]
  // the CRC decides; a weak tile start only narrows down where to look
  for (const { px, folded, start } of tried.slice(0, TRIES).filter((t) => t.start.z >= MIN_SYNC_Z)) {
    const sign = start.score < 0 ? -1 : 1 // colours inverted
    const values = cellValues(folded, start.sx, start.sy).map((v) => v * sign)
    const read = readBits(values)
    if (read) return { ok: true, token: read.token, flips: read.flips, z: round(start.z), scale: round(px / TILE_PX), inverted: sign < 0 }
  }
  return { ok: false, reason: top && top.start.z >= MIN_SYNC_Z ? 'code unreadable' : 'no tile pattern', z: top ? round(top.start.z) : 0 }
}

function round(n) {
  return Math.round(n * 100) / 100
}
