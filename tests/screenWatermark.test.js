import test from 'node:test'
import assert from 'node:assert/strict'
import { TILE_PX, decodeWatermark, isToken, randomToken, tileCells, tilePixels } from '../src/utils/screenWatermark.js'

// a page-like picture: light background, a dark header, blocks of "text"
function page(width, height) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let v = 246
      if (y < 60) v = 40
      else if ((Math.floor(y / 18) % 3 !== 0 && (x * 7 + y * 3) % 23 < 4 && x > 40 && x < width - 200) || (x > width - 160 && y > 120 && y < 300)) v = 30
      const i = (y * width + x) * 4
      data[i] = v
      data[i + 1] = Math.min(255, v + 4)
      data[i + 2] = v
      data[i + 3] = 255
    }
  }
  return { width, height, data }
}

// the tile laid over it the way a browser blends it
function overlay(image, token, strength, scale = 1) {
  const tile = tilePixels(token, { strength, scale })
  const { width, height, data } = image
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = ((y % tile.height) * tile.width + (x % tile.width)) * 4
      const a = tile.data[t + 3] / 255
      const i = (y * width + x) * 4
      for (let c = 0; c < 3; c++) data[i + c] = Math.round(data[i + c] * (1 - a) + tile.data[t + c] * a)
    }
  }
  return image
}

function crop(image, x0, y0, w, h) {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) data.set(image.data.subarray(((y0 + y) * image.width + x0) * 4, ((y0 + y) * image.width + x0 + w) * 4), y * w * 4)
  return { width: w, height: h, data }
}

test('a code is 10 hex digits and every tile cell is lighter or darker', () => {
  const token = randomToken()
  assert.ok(isToken(token))
  assert.ok(!isToken('xyz'))
  const cells = tileCells(token)
  assert.equal(cells.length, 225)
  assert.ok(cells.every((c) => c === 1 || c === -1))
  assert.notDeepEqual(tileCells('0000000000'), tileCells('0000000001'))
})

test('a whole screenshot reads back its code', () => {
  const token = 'A1B2C3D4E5'
  const result = decodeWatermark(overlay(page(800, 500), token, 3))
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.token, token)
})

test('a screenshot from a 2× screen reads back its code', () => {
  const token = '0F1E2D3C4B'
  const result = decodeWatermark(overlay(page(1000, 700), token, 3, 2))
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.token, token)
  assert.equal(result.scale, 2)
})

test('a piece of three tiles across, part text, reads back its code', () => {
  const token = '7777ABCDEF'
  const shot = overlay(page(800, 500), token, 3)
  const result = decodeWatermark(crop(shot, 523, 197, TILE_PX * 3, TILE_PX * 3))
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.token, token)
})

test('a page without the pattern reads as nothing', () => {
  const result = decodeWatermark(page(800, 500))
  assert.equal(result.ok, false)
})
