import test from 'node:test'
import assert from 'node:assert/strict'
import { LABEL_ASPECT, findLabels, flatLabel, labelRegion, project, refineCorners, scaleCorners, squareTo } from '../src/utils/ticketLabel.js'
import { ART, FLOOR, INK, NAIL, PAPER, SKIN, cornersApart, partOf, scene } from './ticketScene.js'

const found = (options) => {
  const { image, corners } = scene(options)
  const [label] = findLabels(image)
  return { image, corners, label }
}

test('the label is found where it is: level, turned, upside down, at a slant', () => {
  for (const options of [{}, { angle: 25 }, { angle: 90, cx: 300, cy: 240 }, { angle: 180, cx: 240 }, { angle: -40, squeeze: 0.3 }, { long: 60 }, { long: 170, cx: 330 }]) {
    const { corners, label } = found(options)
    assert.ok(label, JSON.stringify(options))
    assert.ok(cornersApart(label.corners, corners) < 3.5, `${JSON.stringify(options)}: ${cornersApart(label.corners, corners)}`)
    assert.ok(label.score > 0.7, String(label.score))
    // the first two corners are the ends of a long side
    const side = Math.hypot(label.corners[1][0] - label.corners[0][0], label.corners[1][1] - label.corners[0][1])
    assert.ok(side > (options.long || 110) * 0.6, String(side))
  }
})

test('in shadow in front of a bright floor, under glare, in warm or dim light', () => {
  // the label darker than the floor behind the ticket
  assert.ok(found({ paper: [120, 116, 110], ink: [112, 40, 40], art: [18, 16, 15] }).label)
  // glare: the art around it nearly as bright as paper is elsewhere
  assert.ok(found({ art: [150, 150, 152], ground: [200, 196, 190] }).label)
  const tinted = (tint) => (colour) => colour.map((value, channel) => value * tint[channel])
  for (const tint of [[0.75, 0.5, 0.25], [0.3, 0.3, 0.3]]) {
    const by = tinted(tint)
    assert.ok(found({ paper: by(PAPER), ink: by(INK), art: by(ART), ground: by(FLOOR) }).label, String(tint))
  }
})

test('what is not the label: bare paper, a fingernail, a floor tile, a lone red mark', () => {
  assert.equal(found({ digits: false }).label, undefined)
  assert.equal(found({ ink: ART }).label, undefined)
  // a nail on a finger over the ticket, the size and shape of the label
  const nail = (x, y) => (Math.abs(x - 200) < 70 && Math.abs(y - 150) < 40 ? (Math.abs(x - 200) < 48 && Math.abs(y - 150) < 19 ? NAIL : SKIN) : null)
  const withNail = scene({ extra: nail })
  const labels = findLabels(withNail.image, { limit: 5 })
  assert.equal(labels.length, 1)
  assert.ok(cornersApart(labels[0].corners, withNail.corners) < 3.5)
  // red in one end only
  const mark = scene({ digits: false, extra: (x, y) => (Math.abs(x - 370) < 8 && Math.abs(y - 260) < 10 ? INK : null) })
  assert.deepEqual(findLabels(mark.image), [])
  assert.deepEqual(findLabels({ data: new Uint8ClampedArray(0), width: 0, height: 0 }), [])
})

test('the corners are set on the label\'s edges in the full picture', () => {
  // found on a copy a third the size
  const big = scene({ width: 1920, height: 1440, cx: 1200, cy: 780, long: 330, angle: 17, squeeze: 0.2 })
  const small = scene({ width: 640, height: 480, cx: 400, cy: 260, long: 110, angle: 17, squeeze: 0.2 })
  const [label] = findLabels(small.image)
  const full = scaleCorners(label.corners, 3)
  const region = labelRegion(full, big.image)
  assert.ok(region.x >= 0 && region.y >= 0 && region.x + region.width <= 1920 && region.y + region.height <= 1440)
  const part = partOf(big.image, region)
  const truth = scaleCorners(big.corners, 1, [region.x, region.y])
  const rough = scaleCorners(full, 1, [region.x, region.y])
  const refined = refineCorners(part, rough)
  assert.ok(cornersApart(refined, truth) < 2.5, String(cornersApart(refined, truth)))
  assert.ok(cornersApart(refined, truth) <= cornersApart(rough, truth) + 0.5)
  // an edge that is not there leaves the corners where they were
  const flat = { data: new Uint8ClampedArray(200 * 200 * 4).fill(200), width: 200, height: 200 }
  const square = [[50, 80], [150, 80], [150, 120], [50, 120]]
  assert.deepEqual(refineCorners(flat, square), square)
})

test('the label is drawn flat, from any four corners, either way up', () => {
  const corners = [[100, 50], [300, 80], [290, 170], [90, 130]]
  const matrix = squareTo(corners)
  for (const [s, t, c] of [[0, 0, 0], [1, 0, 1], [1, 1, 2], [0, 1, 3]]) {
    const [x, y] = project(matrix, s, t)
    assert.ok(Math.abs(x - corners[c][0]) < 1e-6 && Math.abs(y - corners[c][1]) < 1e-6)
  }

  const { image, corners: truth } = scene({ angle: 30, squeeze: 0.25 })
  const flat = flatLabel(image, truth, { width: 245 })
  assert.equal(flat.width, 245)
  assert.equal(flat.height, Math.round(245 / LABEL_ASPECT))
  const at = (picture, s, t) => {
    const p = (Math.floor(t * picture.height) * picture.width + Math.floor(s * picture.width)) * 4
    return [...picture.data.subarray(p, p + 3)]
  }
  const near = (colour, other) => colour.every((value, channel) => Math.abs(value - other[channel]) < 30)
  // paper at its edge, ink on the first digit's left stroke, paper inside it
  assert.ok(near(at(flat, 0.05, 0.5), PAPER))
  assert.ok(near(at(flat, 0.185, 0.5), INK), String(at(flat, 0.185, 0.5)))
  assert.ok(near(at(flat, 0.23, 0.5), PAPER))
  // turned half round, the same spot is at the other end
  const turned = flatLabel(image, truth, { width: 245, turn: 180 })
  assert.ok(near(at(turned, 1 - 0.185, 0.5), INK))
  // beyond the label: the art above it, and the letters
  const above = flatLabel(image, truth, { width: 200, s0: 0.1, s1: 0.9, t0: -0.62, t1: -0.18 })
  assert.ok(near(at(above, 0.5, 0.05), ART))
  // outside the picture is black, not an error
  assert.doesNotThrow(() => flatLabel(image, truth, { s0: -40, s1: 40, t0: -40, t1: 40 }))
})
