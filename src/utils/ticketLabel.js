// Finds the white label a paper ticket's number is printed on, in a camera
// picture, and cuts it out flat (src/utils/ticketSerialOcr.js reads the
// number off it). The label is a small white rectangle on the ticket's dark
// art, near its lower right corner, with the number in red:
//
//   ┌──────────────────────────────────────────────┐
//   │              C O S M O S          內含代售娛樂稅 │
//   │ $300元                             ┌────────┐ │
//   │ 早鳥票                              │  0620  │ │
//   │                                    └────────┘ │
//   └──────────────────────────────────────────────┘
//
// The red ink itself is no good to look for: in a video frame its strokes
// are a pixel or two wide and wash out to pink, and glare takes the rest.
// The label is the brightest thing on the ticket, at any size, so:
//
// 1. The patches brighter than each of a few levels, by their red (which the
//    paper and the ink both have, and the art has little of). At one of the
//    levels the label is a patch of its own: above glare on the art when it
//    is lit, below the floor behind the ticket when it is in shadow.
// 2. The patches the shape of the label: four corners, filled, about
//    three times as long as tall, with dark all round, white paper inside
//    and some red on it.
// 3. Its four corners, set on the label's edges in the full picture; the
//    label, or any part of the ticket round it, is then drawn flat (a
//    homography, as it is seldom held square to the camera).
//
// Which long side is the label's top is not told here: the small print
// above it tells (labelWay in src/utils/ticketSerialOcr.js).
//
// All of it is pure (RGBA pixels in, numbers out), tested in
// tests/ticketLabel.test.js on drawn tickets, and measured on photos of
// real ones by scripts/measure-ticket-ocr.mjs.

// The label as printed: its width over its height
export const LABEL_ASPECT = 2.45

const clamp = (value, low, high) => Math.max(low, Math.min(high, value))

// ---------- finding ----------

// how bright a patch must be to be looked at, as shares of the picture's
// brightest: the label is cut out of the ticket's dark art at one of them,
// whether it is lit (brighter than glare on the art) or in shadow (darker
// than the floor behind the ticket)
const LEVELS = [0.24, 0.36, 0.48, 0.6, 0.72, 0.83, 0.92]

// The labels in a picture ({ data: RGBA, width, height }, about 640 px on its
// long side), likeliest first, at most `limit`:
//   corners  [[x, y] × 4]: one long side's two ends, then the other's, going
//            round (which long side is the top is not known yet)
//   score    0–1
export function findLabels(image, { limit = 2 } = {}) {
  const { data, width, height } = image
  if (!width || !height) return []
  const n = width * height

  // red: the paper and the ink both have it, the art has little
  const red = new Uint8Array(n)
  const counts = new Uint32Array(256)
  for (let i = 0; i < n; i++) counts[(red[i] = data[i * 4])]++
  let top = 255
  for (let above = 0; top > 40; top--) {
    above += counts[top]
    if (above >= n * 0.01) break
  }

  const sizes = { least: Math.max(24, Math.round(n * 0.00012)), most: Math.round(n * 0.08) }
  const runs = runStore(width, height)
  const found = []
  for (const share of LEVELS) {
    for (const patch of patchesAbove(red, width, height, Math.round(top * share), sizes, runs)) {
      const label = labelOf(image, patch)
      if (!label) continue
      // the same label at another level: the better cut of the two
      const same = found.findIndex((other) => distance(centre(other.corners), centre(label.corners)) < distance(label.corners[0], label.corners[2]) * 0.4)
      if (same === -1) found.push(label)
      else if (label.score > found[same].score) found[same] = label
    }
  }
  return found.sort((a, b) => b.score - a.score).slice(0, limit)
}

const centre = (corners) => [(corners[0][0] + corners[1][0] + corners[2][0] + corners[3][0]) / 4, (corners[0][1] + corners[1][1] + corners[2][1] + corners[3][1]) / 4]

// room for a picture's runs: the stretches of pixels above a level in each
// row ([x0, x1) of row y), and the run each is joined to
function runStore(width, height) {
  const most = Math.ceil(width / 2) * height + height
  return { y: new Uint16Array(most), x0: new Uint16Array(most), x1: new Uint16Array(most), parent: new Int32Array(most), size: new Int32Array(most), slot: new Int32Array(most) }
}

// sum of the squares of 0 … m
const squares = (m) => (m * (m + 1) * (2 * m + 1)) / 6

// The patches of joined pixels above `level` of a size the label may be, each
// { count, mx, my, angle, runs: [[y, x0, x1], …] } (its middle, and the
// direction of its long axis). Row by row: a run joins the runs it touches
// in the row above.
function patchesAbove(red, width, height, level, { least, most }, runs) {
  const { y: runY, x0: runX0, x1: runX1, parent, size, slot } = runs
  const root = (run) => {
    while (parent[run] !== run) {
      parent[run] = parent[parent[run]]
      run = parent[run]
    }
    return run
  }
  let count = 0
  let above = 0
  let aboveEnd = 0
  for (let y = 0; y < height; y++) {
    const rowStart = count
    const row = y * width
    for (let x = 0; x < width; x++) {
      if (red[row + x] <= level) continue
      const x0 = x
      while (x < width && red[row + x] > level) x++
      const run = count++
      runY[run] = y
      runX0[run] = x0
      runX1[run] = x
      parent[run] = run
      size[run] = x - x0
      // the runs of the row above it lies under
      while (above < aboveEnd && runX1[above] <= x0) above++
      for (let other = above; other < aboveEnd && runX0[other] < x; other++) {
        const a = root(other)
        const b = root(run)
        if (a === b) continue
        parent[b] = a
        size[a] += size[b]
      }
    }
    above = rowStart
    aboveEnd = count
  }

  // the patches of the right size, and their runs
  const patches = []
  slot.fill(-1, 0, count)
  for (let run = 0; run < count; run++) {
    const r = root(run)
    if (size[r] < least || size[r] > most) continue
    if (slot[r] === -1) {
      slot[r] = patches.length
      patches.push({ count: size[r], sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0, runs: [] })
    }
    const patch = patches[slot[r]]
    const y = runY[run] + 0.5
    const x0 = runX0[run]
    const x1 = runX1[run]
    const length = x1 - x0
    // of the pixels' middles, x0 + 0.5 … x1 - 0.5
    const sum = (length * (x0 + x1)) / 2
    patch.sx += sum
    patch.sy += length * y
    patch.sxx += squares(x1 - 1) - squares(x0 - 1) + (sum - length / 2) + length / 4
    patch.syy += length * y * y
    patch.sxy += sum * y
    patch.runs.push(runY[run], x0, x1)
  }
  for (const patch of patches) {
    patch.mx = patch.sx / patch.count
    patch.my = patch.sy / patch.count
    const sxx = patch.sxx - patch.count * patch.mx * patch.mx
    const syy = patch.syy - patch.count * patch.my * patch.my
    const sxy = patch.sxy - patch.count * patch.mx * patch.my
    patch.angle = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  }
  return patches
}

// A patch as a label, or null when it is not the shape of one
function labelOf(image, { count, mx, my, angle, runs }) {
  // how far it reaches along and across its long axis (a run's furthest
  // points are its ends)
  const ux = Math.cos(angle)
  const uy = Math.sin(angle)
  let a = 0
  let b = 0
  for (let k = 0; k < runs.length; k += 3) {
    const dy = runs[k] + 0.5 - my
    for (const x of [runs[k + 1] + 0.5, runs[k + 2] - 0.5]) {
      const dx = x - mx
      a = Math.max(a, Math.abs(dx * ux + dy * uy))
      b = Math.max(b, Math.abs(-dx * uy + dy * ux))
    }
  }
  if (b < 2 || a < b * 1.2 || a > b * 7) return null

  // its corners: the pixels furthest out towards each corner of that box
  const far = [-Infinity, -Infinity, -Infinity, -Infinity]
  const corners = [null, null, null, null]
  for (let k = 0; k < runs.length; k += 3) {
    const y = runs[k] + 0.5
    const dy = y - my
    for (const x of [runs[k + 1] + 0.5, runs[k + 2] - 0.5]) {
      const dx = x - mx
      const u = (dx * ux + dy * uy) / a
      const v = (-dx * uy + dy * ux) / b
      if (-u - v > far[0]) { far[0] = -u - v; corners[0] = [x, y] }
      if (u - v > far[1]) { far[1] = u - v; corners[1] = [x, y] }
      if (u + v > far[2]) { far[2] = u + v; corners[2] = [x, y] }
      if (v - u > far[3]) { far[3] = v - u; corners[3] = [x, y] }
    }
  }
  const area = quadArea(corners)
  if (area < 12) return null
  // a rectangle fills its four corners; an L, a ring or a blob does not
  const fill = count / area
  if (fill < 0.72 || fill > 1.35) return null
  const long = (distance(corners[0], corners[1]) + distance(corners[3], corners[2])) / 2
  const short = (distance(corners[0], corners[3]) + distance(corners[1], corners[2])) / 2
  const aspect = long / Math.max(1, short)
  // held at a slant it is shorter or flatter than printed
  if (aspect < LABEL_ASPECT * 0.5 || aspect > LABEL_ASPECT * 2.4) return null

  const look = lookOf(image, corners)
  if (!look) return null
  return { corners, score: Math.min(1, fill) * (look.paper + look.ink) * look.dark * (0.5 + look.contrast / 2), ...look }
}

const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1])

function quadArea(corners) {
  let twice = 0
  for (let c = 0; c < 4; c++) {
    const [x0, y0] = corners[c]
    const [x1, y1] = corners[(c + 1) % 4]
    twice += x0 * y1 - x1 * y0
  }
  return Math.abs(twice) / 2
}

// the spot `s` along and `t` across a quad (0–1 inside it; bilinear, which
// is near enough for sampling a small one)
function spot(corners, s, t) {
  const [p0, p1, p2, p3] = corners
  return [
    (p0[0] * (1 - s) + p1[0] * s) * (1 - t) + (p3[0] * (1 - s) + p2[0] * s) * t,
    (p0[1] * (1 - s) + p1[1] * s) * (1 - t) + (p3[1] * (1 - s) + p2[1] * s) * t
  ]
}

// What is on a quad and round it: { paper, ink, dark } as shares, or null
// when it does not look like the label
function lookOf({ data, width, height }, corners) {
  // the paper's colour: the brightest of what is on it
  const COLS = 26
  const ROWS = 10
  const inside = new Uint8Array(COLS * ROWS * 3)
  const counts = [new Uint16Array(256), new Uint16Array(256), new Uint16Array(256)]
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLS; i++) {
      const [x, y] = spot(corners, (i + 0.5) / COLS, (j + 0.5) / ROWS)
      const p = (clamp(Math.round(y - 0.5), 0, height - 1) * width + clamp(Math.round(x - 0.5), 0, width - 1)) * 4
      for (let c = 0; c < 3; c++) counts[c][(inside[(j * COLS + i) * 3 + c] = data[p + c])]++
    }
  }
  const share = (channel, part) => {
    let seen = 0
    for (let value = 0; value < 256; value++) {
      seen += counts[channel][value]
      if (seen > COLS * ROWS * part) return value
    }
    return 255
  }
  const white = [0, 1, 2].map((channel) => Math.max(1, share(channel, 0.75)))
  // the number is in the label's middle, all along it, with bare paper
  // round it
  let paper = 0
  let ink = 0
  let edgeInk = 0
  let edge = 0
  const thirds = [0, 0, 0]
  for (let k = 0; k < COLS * ROWS; k++) {
    const i = k % COLS
    const j = Math.floor(k / COLS)
    const r = inside[k * 3] / white[0]
    const g = inside[k * 3 + 1] / white[1]
    const b = inside[k * 3 + 2] / white[2]
    // red: green and blue drop alike (skin and gold keep more green)
    const isInk = r > 0.6 && (g + b) / 2 < r * 0.86 && Math.abs(g - b) < (r - Math.min(g, b)) * 0.45
    const onEdge = i < 2 || i >= COLS - 2 || j < 1 || j >= ROWS - 1
    if (onEdge) edge++
    if (isInk) {
      ink++
      if (onEdge) edgeInk++
      else if (i >= 4 && i < COLS - 4) thirds[Math.floor(((i - 4) * 3) / (COLS - 8))]++
    } else if (Math.min(r, g, b) > 0.62 && Math.max(r, g, b) - Math.min(r, g, b) < 0.24) paper++
  }
  const total = COLS * ROWS
  const middle = total - edge
  const middleInk = (ink - edgeInk) / middle
  paper /= total
  ink /= total
  // a fingernail, gold or a tile is of one colour all over
  if (paper < 0.4 || paper + ink < 0.62) return null
  if (middleInk < 0.07 || middleInk > 0.6 || edgeInk / edge > middleInk * 0.8) return null
  if (thirds.some((count) => count < 2)) return null

  // darker all round: the ticket's art, even with glare on it
  const level = share(0, 0.5)
  let dark = 0
  let around = 0
  let fall = 0
  for (const out of [0.3, 0.55]) {
    for (let k = 0; k < 40; k++) {
      const along = (k + 0.5) / 10
      const side = Math.floor(along)
      const f = along - side
      // out from the long sides by a share of the label's height, and from
      // the short sides by as much
      const ratio = out / LABEL_ASPECT
      const [s, t] = [
        [f, -out],
        [1 + ratio, f],
        [1 - f, 1 + out],
        [-ratio, 1 - f]
      ][side]
      const [x, y] = spot(corners, s, t)
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      around++
      const value = data[(Math.floor(y) * width + Math.floor(x)) * 4]
      if (value < level * 0.87) dark++
      fall += Math.max(0, 1 - value / Math.max(1, level))
    }
  }
  if (around < 30) return null
  dark /= around
  if (dark < 0.8) return null
  // how much darker: 1 from a fall of two thirds
  return { paper, ink, dark, contrast: Math.min(1, fall / around / 0.66) }
}

// ---------- the corners, exactly ----------

// corners found on a copy `scale` times the size of this picture, as they
// lie in it; `offset` [x, y] when only a part of the picture is given
export const scaleCorners = (corners, scale, [ox, oy] = [0, 0]) => corners.map(([x, y]) => [x * scale - ox, y * scale - oy])

// the part of a picture (`width` × `height`) a label is cut from, with the
// room around it that tells which way up it is: { x, y, width, height }
export function labelRegion(corners, { width, height }, room = 1.3) {
  const xs = corners.map((corner) => corner[0])
  const ys = corners.map((corner) => corner[1])
  const margin = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * room
  const x = clamp(Math.floor(Math.min(...xs) - margin), 0, width - 1)
  const y = clamp(Math.floor(Math.min(...ys) - margin), 0, height - 1)
  return {
    x,
    y,
    width: Math.max(1, Math.min(width, Math.ceil(Math.max(...xs) + margin)) - x),
    height: Math.max(1, Math.min(height, Math.ceil(Math.max(...ys) + margin)) - y)
  }
}

// The corners set on the label's edges in the full picture: along each side,
// where the paper ends (the steepest fall of red going outwards), a line
// through those places, and the lines' crossings. A side whose edge cannot
// be found keeps its place.
export function refineCorners({ data, width, height }, corners) {
  const lines = []
  for (let side = 0; side < 4; side++) {
    const from = corners[side]
    const to = corners[(side + 1) % 4]
    const length = distance(from, to)
    const across = distance(corners[(side + 1) % 4], corners[(side + 2) % 4])
    if (length < 4) return corners
    const dx = (to[0] - from[0]) / length
    const dy = (to[1] - from[1]) / length
    // outwards: away from the opposite side
    const other = corners[(side + 2) % 4]
    const sign = (other[0] - from[0]) * -dy + (other[1] - from[1]) * dx > 0 ? -1 : 1
    const nx = -dy * sign
    const ny = dx * sign
    const reach = Math.max(3, Math.min(across, length) * 0.22)
    const points = []
    const count = Math.max(6, Math.min(32, Math.round(length / 3)))
    for (let k = 0; k < count; k++) {
      // not at the very ends, where the next side's edge is
      const f = 0.12 + (0.76 * (k + 0.5)) / count
      const bx = from[0] + (to[0] - from[0]) * f
      const by = from[1] + (to[1] - from[1]) * f
      let best = 0
      let bestAt = null
      let before = null
      for (let d = -reach; d <= reach; d += 0.5) {
        const value = sample(data, width, height, bx + nx * d, by + ny * d)
        if (before !== null && before - value > best) {
          best = before - value
          bestAt = d - 0.25
        }
        before = value
      }
      if (bestAt !== null && best > 6) points.push([bx + nx * bestAt, by + ny * bestAt, best])
    }
    lines.push(points.length >= 4 ? fitLine(points) : null)
  }
  const refined = corners.map((corner, c) => {
    // corner c is where side c - 1 ends and side c starts
    const first = lines[(c + 3) % 4]
    const second = lines[c]
    if (!first || !second) return corner
    const crossing = cross(first, second)
    // an edge taken for another's sends the corner far off
    return crossing && distance(crossing, corner) < distance(corners[0], corners[2]) * 0.2 ? crossing : corner
  })
  return quadArea(refined) > quadArea(corners) * 0.6 ? refined : corners
}

// red at a spot between pixels
function sample(data, width, height, x, y) {
  const x0 = clamp(Math.floor(x - 0.5), 0, width - 1)
  const y0 = clamp(Math.floor(y - 0.5), 0, height - 1)
  const x1 = Math.min(width - 1, x0 + 1)
  const y1 = Math.min(height - 1, y0 + 1)
  const fx = clamp(x - 0.5 - x0, 0, 1)
  const fy = clamp(y - 0.5 - y0, 0, 1)
  const top = data[(y0 * width + x0) * 4] * (1 - fx) + data[(y0 * width + x1) * 4] * fx
  const bottom = data[(y1 * width + x0) * 4] * (1 - fx) + data[(y1 * width + x1) * 4] * fx
  return top * (1 - fy) + bottom * fy
}

// The line through points [x, y, weight], as { x, y, dx, dy }; fitted twice,
// the second time without the points furthest from the first
function fitLine(points) {
  let line = null
  let kept = points
  for (let pass = 0; pass < 2; pass++) {
    let weight = 0
    let mx = 0
    let my = 0
    for (const [x, y, w] of kept) {
      weight += w
      mx += x * w
      my += y * w
    }
    mx /= weight
    my /= weight
    let sxx = 0
    let syy = 0
    let sxy = 0
    for (const [x, y, w] of kept) {
      sxx += (x - mx) ** 2 * w
      syy += (y - my) ** 2 * w
      sxy += (x - mx) * (y - my) * w
    }
    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy)
    line = { x: mx, y: my, dx: Math.cos(angle), dy: Math.sin(angle) }
    const off = ([x, y]) => Math.abs((x - line.x) * -line.dy + (y - line.y) * line.dx)
    const sorted = [...kept].sort((p, q) => off(p) - off(q))
    kept = sorted.slice(0, Math.max(4, Math.ceil(sorted.length * 0.75)))
  }
  return line
}

function cross(a, b) {
  const det = a.dx * b.dy - a.dy * b.dx
  if (Math.abs(det) < 1e-6) return null
  const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / det
  return [a.x + a.dx * t, a.y + a.dy * t]
}

// ---------- drawn flat ----------

// The 3 × 3 matrix (row by row, 9 numbers) taking the unit square's corners
// (0,0) (1,0) (1,1) (0,1) to `corners`
export function squareTo(corners) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners
  const dx1 = x1 - x2
  const dx2 = x3 - x2
  const dy1 = y1 - y2
  const dy2 = y3 - y2
  const sx = x0 - x1 + x2 - x3
  const sy = y0 - y1 + y2 - y3
  const det = dx1 * dy2 - dx2 * dy1
  const g = det ? (sx * dy2 - dx2 * sy) / det : 0
  const h = det ? (dx1 * sy - sx * dy1) / det : 0
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1]
}

// where the spot (s, t) of the label (0–1 on it, beyond outside it) is in
// the picture
export function project(matrix, s, t) {
  const w = matrix[6] * s + matrix[7] * t + matrix[8]
  return [(matrix[0] * s + matrix[1] * t + matrix[2]) / w, (matrix[3] * s + matrix[4] * t + matrix[5]) / w]
}

// The label drawn flat, `width` px wide (RGBA): the part of it from s0 to s1
// along and t0 to t1 across (0–1 is the label; -1 to 2 takes in its
// surroundings), turned half round when `turn` is 180
export function flatLabel({ data, width, height }, corners, { width: W = 240, s0 = 0, s1 = 1, t0 = 0, t1 = 1, turn = 0 } = {}) {
  const matrix = squareTo(corners)
  const H = Math.max(1, Math.round((W * (t1 - t0)) / (s1 - s0) / LABEL_ASPECT))
  const out = new Uint8ClampedArray(W * H * 4)
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const fs = (i + 0.5) / W
      const ft = (j + 0.5) / H
      const s = turn === 180 ? s1 - (s1 - s0) * fs : s0 + (s1 - s0) * fs
      const t = turn === 180 ? t1 - (t1 - t0) * ft : t0 + (t1 - t0) * ft
      const [px, py] = project(matrix, s, t)
      const q = (j * W + i) * 4
      out[q + 3] = 255
      if (!(px >= 0 && py >= 0 && px < width && py < height)) continue
      const x = px - 0.5
      const y = py - 0.5
      const x0 = clamp(Math.floor(x), 0, width - 1)
      const y0 = clamp(Math.floor(y), 0, height - 1)
      const x1 = Math.min(width - 1, x0 + 1)
      const y1 = Math.min(height - 1, y0 + 1)
      const fx = clamp(x - x0, 0, 1)
      const fy = clamp(y - y0, 0, 1)
      for (let c = 0; c < 3; c++) {
        const top = data[(y0 * width + x0) * 4 + c] * (1 - fx) + data[(y0 * width + x1) * 4 + c] * fx
        const bottom = data[(y1 * width + x0) * 4 + c] * (1 - fx) + data[(y1 * width + x1) * 4 + c] * fx
        out[q + c] = top * (1 - fy) + bottom * fy
      }
    }
  }
  return { data: out, width: W, height: H }
}
