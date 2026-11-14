import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SERIAL_DIGITS,
  chooseSerial,
  cutRegion,
  cutSerial,
  findSerialBox,
  isInk,
  isPaper,
  pickSerial,
  readKey,
  scaleBox,
  serialStrip,
  upsideDown,
  whiteBalance
} from '../src/utils/ticketSerialOcr.js'

// Colours measured on a photo of a COSMOS ticket (ticketsample.jpg)
const INK = [224, 70, 70]
const PAPER = [240, 236, 228]
const ART = [40, 34, 30]
const ORANGE = [240, 180, 96]

// A picture `width` × `height` of the ticket's dark art with the number's
// white label in it, turned `angle` degrees about (cx, cy): four digits drawn
// as rings `digit` px tall, as a 0 is. `ink`: their colour; `label`: false
// leaves the paper out
function scene({ width = 480, height = 360, cx = 240, cy = 180, angle = 0, digit = 40, ink = INK, label = true, tint = [1, 1, 1], extra } = {}) {
  const data = new Uint8ClampedArray(width * height * 4)
  const t = (-angle * Math.PI) / 180
  const w = digit * 0.6
  const gap = digit * 0.2
  const row = SERIAL_DIGITS * w + (SERIAL_DIGITS - 1) * gap
  const stroke = Math.max(2, digit * 0.12)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // the spot in the label's own, level frame
      const u = (x - cx) * Math.cos(t) - (y - cy) * Math.sin(t)
      const v = (x - cx) * Math.sin(t) + (y - cy) * Math.cos(t)
      let colour = extra?.(x, y) || ART
      if (label && Math.abs(u) <= row / 2 + digit * 0.8 && Math.abs(v) <= digit) colour = PAPER
      const k = Math.floor((u + row / 2) / (w + gap))
      const du = u + row / 2 - k * (w + gap)
      if (k >= 0 && k < SERIAL_DIGITS && du <= w && Math.abs(v) <= digit / 2) {
        const inside = du > stroke && du < w - stroke && Math.abs(v) < digit / 2 - stroke
        if (!inside) colour = ink
      }
      const p = (y * width + x) * 4
      data[p] = colour[0] * tint[0]
      data[p + 1] = colour[1] * tint[1]
      data[p + 2] = colour[2] * tint[2]
      data[p + 3] = 255
    }
  }
  return { data, width, height }
}

const degrees = (radians) => (((radians * 180) / Math.PI) % 180 + 180) % 180

test('the red ink is told from the ticket\'s art, its gold, skin and paper', () => {
  assert.equal(isInk(...INK), true)
  assert.equal(isInk(192, 96, 80), true)
  assert.equal(isInk(208, 112, 80), true)
  for (const colour of [ORANGE, [240, 160, 80], [224, 144, 80], ART, PAPER, [220, 170, 140], [200, 60, 200], [60, 60, 200], [70, 20, 20]]) {
    assert.equal(isInk(...colour), false, String(colour))
  }
  assert.equal(isPaper(...PAPER, 120), true)
  assert.equal(isPaper(...ART, 120), false)
  assert.equal(isPaper(...ORANGE, 120), false)
})

test('the white balance makes the brightest part white, as under warm light', () => {
  const warm = scene({ tint: [0.75, 0.5, 0.25] })
  const gains = whiteBalance(warm)
  assert.ok(gains[2] > gains[1] && gains[1] > gains[0], String(gains))
  assert.deepEqual(whiteBalance(scene()).map((gain) => Math.round(gain * 10) / 10), [1, 1, 1.1])
})

test('the number is found where it is, level or turned', () => {
  const level = findSerialBox(scene())
  assert.ok(level)
  assert.ok(Math.abs(level.cx - 240) < 8 && Math.abs(level.cy - 180) < 8, `${level.cx}, ${level.cy}`)
  assert.ok(degrees(level.angle) < 5 || degrees(level.angle) > 175, String(degrees(level.angle)))
  assert.ok(level.length > level.thickness * 2)
  assert.ok(level.paper > 0.8)

  // a ticket held upright has the number on its side
  const upright = findSerialBox(scene({ angle: 90, cx: 300, cy: 150 }))
  assert.ok(Math.abs(degrees(upright.angle) - 90) < 5, String(degrees(upright.angle)))
  assert.ok(Math.abs(upright.cx - 300) < 8 && Math.abs(upright.cy - 150) < 8)
  assert.ok(upright.height > upright.width)

  const tilted = findSerialBox(scene({ angle: 30 }))
  assert.ok(Math.abs(degrees(tilted.angle) - 30) < 6, String(degrees(tilted.angle)))
})

test('under warm or dim light too', () => {
  assert.ok(findSerialBox(scene({ tint: [0.75, 0.5, 0.25] })))
  assert.ok(findSerialBox(scene({ tint: [0.35, 0.35, 0.35] })))
})

test('no number: red off paper, gold art, or nothing at all', () => {
  assert.equal(findSerialBox(scene({ label: false })), null)
  assert.equal(findSerialBox(scene({ ink: ORANGE })), null)
  assert.equal(findSerialBox(scene({ label: false, ink: ART })), null)
  assert.equal(findSerialBox({ data: new Uint8ClampedArray(0), width: 0, height: 0 }), null)
  // a red mark on paper the shape of no row of digits
  const square = scene({ label: false, extra: (x, y) => (Math.abs(x - 100) < 30 && Math.abs(y - 100) < 30 ? (Math.abs(x - 100) < 12 && Math.abs(y - 100) < 12 ? INK : PAPER) : null) })
  assert.equal(findSerialBox(square), null)
})

test('the row is cut out level, from the full picture, and its ink is black on white', () => {
  // found on a copy half the size
  const big = scene({ width: 960, height: 720, cx: 400, cy: 420, angle: 90, digit: 80 })
  const small = scene({ width: 480, height: 360, cx: 200, cy: 210, angle: 90, digit: 40 })
  const box = findSerialBox(small)
  const full = scaleBox(box, 2)
  assert.ok(Math.abs(full.cx - 400) < 16 && Math.abs(full.cy - 420) < 16)
  const region = cutRegion(full, big)
  assert.ok(region.x >= 0 && region.y >= 0 && region.x + region.width <= 960 && region.y + region.height <= 720)

  // the region alone, as the page reads it off a canvas
  const part = { width: region.width, height: region.height, data: new Uint8ClampedArray(region.width * region.height * 4) }
  for (let y = 0; y < region.height; y++) {
    const from = ((region.y + y) * big.width + region.x) * 4
    part.data.set(big.data.subarray(from, from + region.width * 4), y * region.width * 4)
  }
  const level = cutSerial(part, scaleBox(full, 1, [region.x, region.y]), 0.7)
  assert.ok(level.width > level.height * 2, `${level.width} × ${level.height}`)

  const strip = serialStrip(level, 0, box.gains)
  const black = (x, y) => strip.data[(y * strip.width + x) * 4] === 0
  let ink = 0
  for (let y = 0; y < strip.height; y++) for (let x = 0; x < strip.width; x++) if (black(x, y)) ink++
  assert.ok(ink > 200, String(ink))
  // the border is paper
  for (let x = 0; x < strip.width; x++) assert.equal(black(x, 0), false)

  // half round: the same marks, turned
  const turned = serialStrip(level, 180, box.gains)
  for (const [x, y] of [[strip.width / 2, strip.height / 2], [20, 30], [strip.width - 40, strip.height - 25]].map(([x, y]) => [Math.floor(x), Math.floor(y)])) {
    assert.equal(turned.data[((strip.height - 1 - y) * strip.width + strip.width - 1 - x) * 4], strip.data[(y * strip.width + x) * 4])
  }
})

test('marks shorter than the digits are left out of the strip', () => {
  // the digits, and a thin red line along the label's edge
  const width = 200
  const height = 60
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const digit = y >= 15 && y < 45 && x % 40 >= 10 && x % 40 < 16
      const line = y === 5 && x > 20 && x < 120
      const colour = digit || line ? INK : PAPER
      data.set([...colour, 255], (y * width + x) * 4)
    }
  }
  const strip = serialStrip({ data, width, height })
  const pad = (strip.width - width) / 2
  const at = (x, y) => strip.data[((y + pad) * strip.width + x + pad) * 4]
  assert.equal(at(12, 30), 0)
  assert.equal(at(50, 5), 255)
})

test('a number upside down, and the reads of both ways up', () => {
  assert.equal(upsideDown('0620'), '0290')
  assert.equal(upsideDown('0960'), '0960')
  assert.equal(upsideDown('1101'), '1011')
  assert.equal(upsideDown('0734'), '')
  assert.equal(upsideDown(''), '')
  assert.equal(readKey('0620'), readKey('0290'))
  assert.notEqual(readKey('0620'), readKey('0621'))

  assert.deepEqual(pickSerial([{ text: '0620\n', confidence: 96 }, { text: '090', confidence: 0 }]), { serial: '0620', confidence: 96, alternatives: ['0290'] })
  // both ways read a number: the surer wins, the other is kept
  assert.deepEqual(pickSerial([{ text: '0290', confidence: 88 }, { text: '0 6 2 0', confidence: 95 }]), { serial: '0620', confidence: 95, alternatives: ['0290'] })
  assert.deepEqual(pickSerial([{ text: '0690', confidence: 60 }, { text: '0620', confidence: 95 }]), { serial: '0620', confidence: 95, alternatives: ['0690', '0290'] })
  assert.deepEqual(pickSerial([{ text: '0734', confidence: 90 }]), { serial: '0734', confidence: 90, alternatives: [] })
  assert.equal(pickSerial([{ text: '10620', confidence: 90 }, { text: '', confidence: 0 }]), null)
  assert.equal(pickSerial([]), null)
})

test('which way up, by the number the stack is at', () => {
  assert.equal(chooseSerial(['0734']), '0734')
  assert.equal(chooseSerial(['0620', '0620']), '0620')
  // the stack is at 0618: 0620 it is
  assert.equal(chooseSerial(['0290', '0620'], '0618'), '0620')
  assert.equal(chooseSerial(['0620', '0290'], '0301'), '0290')
  // nothing to go by, nothing near, or both near: staff pick
  assert.equal(chooseSerial(['0620', '0290']), '')
  assert.equal(chooseSerial(['0620', '0290'], '1400'), '')
  assert.equal(chooseSerial(['0960', '0906'], '0930'), '')
  assert.equal(chooseSerial([], '0620'), '')
})
