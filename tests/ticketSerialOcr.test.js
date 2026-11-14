import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FIND_MAX,
  SERIAL_DIGITS,
  chooseSerial,
  labelStrips,
  labelWay,
  pickSerial,
  readKey,
  readSerial,
  serialStrip,
  upsideDown
} from '../src/utils/ticketSerialOcr.js'
import { flatLabel } from '../src/utils/ticketLabel.js'
import { INK, PAPER, partOf, scene } from './ticketScene.js'

test('which way up, by the small letters above the label', () => {
  const upright = scene({ angle: 12 })
  assert.equal(labelWay(upright.image, upright.corners).turn, 0)
  // the same corners the other way round: as found on a ticket upside down
  const [a, b, c, d] = upright.corners
  assert.equal(labelWay(upright.image, [c, d, a, b]).turn, 180)
  const way = labelWay(upright.image, upright.corners)
  assert.ok(way.above > 0.25 && way.below < 0.1, `${way.above} ${way.below}`)
  // a ticket without the letters: not known
  const bare = scene({ print: false })
  assert.equal(labelWay(bare.image, bare.corners).turn, null)
  // letters both sides (glare, another print): not known either
  const both = scene({ extra: (x, y) => (y > 302 && y < 312 && x > 360 && x < 440 && x % 8 < 4 ? PAPER : null) })
  assert.equal(labelWay(both.image, both.corners).turn, null)
})

test('the strip Tesseract reads: the ink black on white, marks shorter than digits left out', () => {
  const { image, corners } = scene({ long: 200, cx: 320 })
  const strip = serialStrip(flatLabel(image, corners, { width: 264, s0: 0.04, s1: 0.96, t0: 0.08, t1: 0.92 }))
  const black = (x, y) => strip.data[(y * strip.width + x) * 4] === 0
  let ink = 0
  for (let y = 0; y < strip.height; y++) for (let x = 0; x < strip.width; x++) if (black(x, y)) ink++
  assert.ok(ink > 1500 && ink < strip.width * strip.height * 0.4, String(ink))
  // the border is paper
  for (let x = 0; x < strip.width; x++) assert.equal(black(x, 0), false)
  for (let y = 0; y < strip.height; y++) assert.equal(black(0, y), false)

  // the digits, and a thin red line along the label's edge
  const width = 200
  const height = 60
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const digit = y >= 15 && y < 45 && x % 40 >= 10 && x % 40 < 16
      const line = y === 5 && x > 20 && x < 120
      data.set([...(digit || line ? INK : PAPER), 255], (y * width + x) * 4)
    }
  }
  const marks = serialStrip({ data, width, height })
  const pad = (marks.width - width) / 2
  const at = (x, y) => marks.data[((y + pad) * marks.width + x + pad) * 4]
  assert.equal(at(12, 30), 0)
  assert.equal(at(50, 5), 255)
})

test('a label is read the way up its print says, or both ways when it does not say', () => {
  // a ticket upside down, its corners as the finder gives them: from the
  // picture's left, so the label's last corners first
  const { image, corners: [a, b, c, d] } = scene({ angle: 180, cx: 260 })
  const corners = [c, d, a, b]
  const known = labelStrips(image, corners)
  assert.equal(known.way.turn, 180)
  assert.deepEqual(known.strips.map((strip) => strip.turn), [180])
  const bare = scene({ print: false })
  assert.deepEqual(labelStrips(bare.image, bare.corners).strips.map((strip) => strip.turn), [0, 180])
  assert.deepEqual(labelStrips(image, corners, [0]).strips.map((strip) => strip.turn), [0])
})

// readSerial on a drawn ticket, with `texts` what Tesseract reads off each
// strip in turn
async function readScene(options, texts) {
  const big = scene({ width: 1920, height: 1440, cx: 1200, cy: 780, long: 330, ...options })
  const small = scene({ width: FIND_MAX, height: 480, cx: 400, cy: 260, long: 110, ...options })
  const regions = []
  const strips = []
  const read = await readSerial({
    small: small.image,
    width: 1920,
    height: 1440,
    partOf(region) {
      regions.push(region)
      return partOf(big.image, region)
    },
    recognize: async (strip) => {
      strips.push(strip)
      return texts[strips.length - 1] || { text: '', confidence: 0 }
    }
  })
  return { read, regions, strips }
}

test('the number in a picture: found small, cut from the full picture, read once', async () => {
  const { read, regions, strips } = await readScene({ angle: 20 }, [{ text: '0620\n', confidence: 93 }])
  assert.equal(read.serial, '0620')
  assert.equal(read.confidence, 93)
  assert.equal(read.wayKnown, true)
  // the print said which way up: 0290 is not asked about
  assert.deepEqual(read.alternatives, [])
  assert.equal(strips.length, 1)
  assert.equal(regions.length, 1)
  const [region] = regions
  assert.ok(region.x >= 0 && region.y >= 0 && region.x + region.width <= 1920 && region.y + region.height <= 1440)
  // where the label is, in fractions of the picture
  assert.ok(Math.abs(read.box.x + read.box.width / 2 - 400 / 640) < 0.02 && Math.abs(read.box.y + read.box.height / 2 - 260 / 480) < 0.02)
  // the strip has the four digits' ink
  const [strip] = strips
  let ink = 0
  for (let i = 0; i < strip.width * strip.height; i++) if (strip.data[i * 4] === 0) ink++
  assert.ok(ink > 1500, String(ink))
})

test('without the print both ways are read; with it misleading, the other way after', async () => {
  const bare = await readScene({ print: false }, [{ text: '0290', confidence: 80 }, { text: '0620', confidence: 91 }])
  assert.equal(bare.strips.length, 2)
  assert.deepEqual([bare.read.serial, bare.read.wayKnown, bare.read.alternatives], ['0620', false, ['0290']])

  // nothing the way the print says: the other way, and no longer sure of it
  const misled = await readScene({}, [{ text: '09', confidence: 20 }, { text: '0620', confidence: 90 }])
  assert.equal(misled.strips.length, 2)
  assert.deepEqual([misled.read.serial, misled.read.wayKnown, misled.read.alternatives], ['0620', false, ['0290']])

  const nothing = await readScene({}, [])
  assert.equal(nothing.read, null)
  assert.equal((await readScene({ digits: false }, [{ text: '0620', confidence: 99 }])).read, null)
  assert.equal(await readSerial({ small: { data: new Uint8ClampedArray(0), width: 0, height: 0 }, width: 0, height: 0 }), null)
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
  assert.equal(SERIAL_DIGITS, 4)
  // the way up is known: one read, and no other number
  assert.deepEqual(pickSerial([{ text: '0620', confidence: 96 }], 4, { wayKnown: true }), { serial: '0620', confidence: 96, alternatives: [] })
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
