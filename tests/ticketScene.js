// A drawn COSMOS ticket for the tests of src/utils/ticketLabel.js and
// src/utils/ticketSerialOcr.js: the ticket's dark art with the number's white
// label on it, four red digits (drawn as rings, as a 0 is) and the line of
// small white letters above. Colours measured on photos of real tickets.
import { LABEL_ASPECT } from '../src/utils/ticketLabel.js'

export const INK = [224, 70, 70]
export const PAPER = [240, 236, 228]
export const ART = [40, 34, 30]
export const FLOOR = [205, 200, 190]
export const SKIN = [214, 160, 130]
export const NAIL = [236, 200, 190]

// The picture ({ data: RGBA, width, height }) and where the label is in it:
//   cx, cy   the label's middle
//   long     its length in px (its height follows from LABEL_ASPECT)
//   angle    degrees it is turned, clockwise; 180 is upside down
//   squeeze  0–0.6: how much shorter its far end is, as when held at a slant
//   paper, art, ground  the colours of the label, the ticket and what is
//            behind the ticket
//   print    false leaves the small letters out; digits: false, the number
//   extra    (x, y) => a colour to paint over everything there, or null
// Returns { image, corners }: the label's corners in the picture, top left
// first, going round as it reads.
export function scene({ width = 640, height = 480, cx = 400, cy = 260, long = 110, angle = 0, squeeze = 0, paper = PAPER, art = ART, ground = FLOOR, ink = INK, print = true, digits = true, extra } = {}) {
  const data = new Uint8ClampedArray(width * height * 4)
  const short = long / LABEL_ASPECT
  const t = (angle * Math.PI) / 180
  const cos = Math.cos(t)
  const sin = Math.sin(t)

  // the picture's (x, y) as the ticket's own (u, v), in label heights from
  // the label's top left, undoing the turn and the slant
  const own = (x, y) => {
    const dx = x - cx
    const dy = y - cy
    let u = dx * cos + dy * sin
    let v = -dx * sin + dy * cos
    // the far (right) end is drawn smaller: spots there are further apart
    const scale = 1 - squeeze * (u / long)
    u /= scale
    v /= scale
    return [u / short + LABEL_ASPECT / 2, v / short + 0.5]
  }
  const there = (u, v) => {
    const du = (u - LABEL_ASPECT / 2) * short
    const dv = (v - 0.5) * short
    const scale = 1 / (1 + (squeeze * du) / long)
    const x = du * scale
    const y = dv * scale
    return [cx + x * cos - y * sin, cy + x * sin + y * cos]
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [u, v] = own(x + 0.5, y + 0.5)
      let colour = ground
      // the ticket: far to the label's left and above, a little right and below
      if (u > -18 && u < LABEL_ASPECT + 0.9 && v > -4.6 && v < 2) colour = art
      if (u >= 0 && u <= LABEL_ASPECT && v >= 0 && v <= 1) {
        colour = paper
        if (digits) {
          // four digits, each 0.3 wide and 0.52 tall, a little left of the middle
          const k = Math.floor((u - 0.42) / 0.36)
          const du = u - 0.42 - k * 0.36
          if (k >= 0 && k < 4 && du <= 0.3 && Math.abs(v - 0.5) <= 0.26) {
            const inside = du > 0.07 && du < 0.23 && Math.abs(v - 0.5) < 0.19
            if (!inside) colour = ink
          }
        }
      }
      // the small letters: a broken white line above the label
      if (print && v > -0.5 && v < -0.28 && u > 0.5 && u < LABEL_ASPECT - 0.5 && Math.floor(u / 0.11) % 2 === 0) colour = PAPER
      colour = extra?.(x, y) || colour
      const p = (y * width + x) * 4
      data[p] = colour[0]
      data[p + 1] = colour[1]
      data[p + 2] = colour[2]
      data[p + 3] = 255
    }
  }
  return { image: { data, width, height }, corners: [there(0, 0), there(LABEL_ASPECT, 0), there(LABEL_ASPECT, 1), there(0, 1)] }
}

// a part of a picture, as the page cuts it off a canvas
export function partOf(image, region) {
  const data = new Uint8ClampedArray(region.width * region.height * 4)
  for (let y = 0; y < region.height; y++) {
    const from = ((region.y + y) * image.width + region.x) * 4
    data.set(image.data.subarray(from, from + region.width * 4), y * region.width * 4)
  }
  return { data, width: region.width, height: region.height }
}

// how far two sets of corners are apart at most, whichever corner each
// starts from and whichever way round
export function cornersApart(found, truth) {
  let best = Infinity
  for (const order of [truth, [...truth].reverse()]) {
    for (let shift = 0; shift < 4; shift++) {
      let worst = 0
      for (let c = 0; c < 4; c++) {
        const [x, y] = order[(c + shift) % 4]
        worst = Math.max(worst, Math.hypot(found[c][0] - x, found[c][1] - y))
      }
      best = Math.min(best, worst)
    }
  }
  return best
}
