import test from 'node:test'
import assert from 'node:assert/strict'
import { CELLS, cellPx, decodeWatermark, isToken, randomToken, tileCells, tilePixels, tilePng } from '../src/utils/screenWatermark.js'
import { TILE_PX as OLD_TILE_PX, decodeLegacyWatermark, tilePixels as oldTilePixels } from '../src/utils/screenWatermarkLegacy.js'
import { traceScreenshot } from '../src/utils/watermarkTrace.js'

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

// a tile laid over it the way a browser blends it
function overlay(image, tile) {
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

// the page as a screen of this pixel ratio shows it
const shot = (width, height, token, strength, ratio = 1) => overlay(page(width, height), tilePixels(token, { strength, cell: cellPx(ratio), scale: ratio }))

function crop(image, x0, y0, w, h) {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) data.set(image.data.subarray(((y0 + y) * image.width + x0) * 4, ((y0 + y) * image.width + x0 + w) * 4), y * w * 4)
  return { width: w, height: h, data }
}

// made smaller the plain way: every pixel the average of what it covers
function shrink(image, factor) {
  const width = Math.round(image.width * factor)
  const height = Math.round(image.height * factor)
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x / factor)
      const x1 = Math.max(x0 + 1, Math.min(image.width, Math.floor((x + 1) / factor)))
      const y0 = Math.floor(y / factor)
      const y1 = Math.max(y0 + 1, Math.min(image.height, Math.floor((y + 1) / factor)))
      for (let c = 0; c < 4; c++) {
        let sum = 0
        for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) sum += image.data[(yy * image.width + xx) * 4 + c]
        data[(y * width + x) * 4 + c] = Math.round(sum / ((y1 - y0) * (x1 - x0)))
      }
    }
  }
  return { width, height, data }
}

test('a code is 10 hex digits and every tile cell is more blue or more yellow', () => {
  const token = randomToken()
  assert.ok(isToken(token))
  assert.ok(!isToken('xyz'))
  const cells = tileCells(token)
  assert.equal(cells.length, CELLS * CELLS)
  assert.ok(cells.every((c) => c === 1 || c === -1))
  // codes one bit apart differ in dozens of cells
  const one = tileCells('0000000000')
  const other = tileCells('0000000001')
  assert.ok(one.filter((c, i) => c !== other[i]).length > 50)
})

test('cells differ in blue, not in brightness', () => {
  const strength = 8
  const cell = 8
  const tile = tilePixels('A1B2C3D4E5', { strength, cell })
  assert.ok(tile.data.every((v, i) => i % 4 !== 3 || v === strength), 'one opacity everywhere')
  // what each cell adds to the page, in levels
  const added = Array.from({ length: CELLS * CELLS }, (_, i) => {
    const sum = [0, 0, 0]
    for (let y = 0; y < cell; y++) {
      for (let x = 0; x < cell; x++) {
        const p = ((Math.floor(i / CELLS) * cell + y) * tile.width + (i % CELLS) * cell + x) * 4
        for (let c = 0; c < 3; c++) sum[c] += (tile.data[p + c] * strength) / 255 / (cell * cell)
      }
    }
    return sum
  })
  const blue = added.map((a) => a[2])
  assert.ok(Math.max(...blue) - Math.min(...blue) > strength * 0.9, 'blue spans the strength')
  // brightness as the eye weighs red, green and blue
  const bright = added.map(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b)
  assert.ok(Math.max(...bright) - Math.min(...bright) < 0.15, `brightness spread ${Math.max(...bright) - Math.min(...bright)}`)
})

test('the tile as a PNG holds the same pixels', () => {
  const options = { strength: 8, cell: 5 }
  const png = tilePng('0F1E2D3C4B', options)
  const pixels = tilePixels('0F1E2D3C4B', options)
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const chunks = {}
  for (let at = 8; at < png.length; ) {
    const length = new DataView(png.buffer, at, 4).getUint32(0)
    chunks[String.fromCharCode(...png.subarray(at + 4, at + 8))] = png.subarray(at + 8, at + 8 + length)
    at += 12 + length
  }
  const size = new DataView(chunks.IHDR.buffer, chunks.IHDR.byteOffset, 4).getUint32(0)
  assert.equal(size, CELLS * options.cell)
  assert.ok([...chunks.tRNS].every((alpha) => alpha === options.strength))
  // stored, not compressed: 2 bytes of zlib header, 5 of block header
  const rows = chunks.IDAT.subarray(7)
  for (let y = 0; y < size; y++) {
    assert.equal(rows[y * (size + 1)], 0)
    for (let x = 0; x < size; x++) {
      const index = rows[y * (size + 1) + 1 + x]
      const p = (y * size + x) * 4
      assert.deepEqual([...chunks.PLTE.subarray(index * 3, index * 3 + 3)], [...pixels.data.subarray(p, p + 3)])
    }
  }
})

test('a whole screenshot reads back its code', () => {
  const token = 'A1B2C3D4E5'
  const result = decodeWatermark(shot(800, 500, token, 8))
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.token, token)
})

test('screenshots from 2× and 3× screens read back their codes', () => {
  for (const [ratio, token] of [[2, '0F1E2D3C4B'], [3, '5A5A0F0FC3']]) {
    const result = decodeWatermark(shot(1000, 700, token, 8, ratio))
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.token, token)
    assert.ok(Math.abs(result.period - CELLS * cellPx(ratio) * ratio) < 1.5, `period ${result.period}`)
  }
})

test('a screenshot made smaller reads back its code', () => {
  const token = '13579BDF02'
  const result = decodeWatermark(shrink(shot(1170, 1500, token, 8, 3), 0.55))
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.token, token)
})

test('a piece two tiles across, part text, reads back its code', () => {
  const token = '7777ABCDEF'
  const tile = CELLS * cellPx(1)
  const result = decodeWatermark(crop(shot(800, 500, token, 8), 523, 197, tile * 2, tile * 2))
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.token, token)
})

test('a page without the pattern reads as nothing', () => {
  const result = decodeWatermark(page(800, 500))
  assert.equal(result.ok, false)
  assert.ok(Array.isArray(result.maybe))
})

test('the pattern from before is still read, by its own reader only', () => {
  const token = 'A1B2C3D4E5'
  const old = overlay(page(800, 500), oldTilePixels(token, { strength: 3 }))
  const result = decodeLegacyWatermark(old)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.token, token)
  assert.equal(decodeWatermark(old).ok, false)
  assert.equal(decodeLegacyWatermark(shot(800, 500, token, 8)).ok, false)
  assert.equal(decodeLegacyWatermark(crop(old, 0, 0, OLD_TILE_PX * 3, OLD_TILE_PX * 3)).token, token)
})

// a lookup that knows these codes, and remembers what it was asked
function records(...codes) {
  const asked = []
  const lookup = async (code) => {
    asked.push(code)
    return codes.includes(code) ? { uid: `user-${code}` } : null
  }
  return { lookup, asked }
}

test('tracing a screenshot reads the present pattern first', async () => {
  const token = 'A1B2C3D4E5'
  const { lookup, asked } = records(token)
  const traced = await traceScreenshot(shot(800, 500, token, 8), lookup)
  assert.deepEqual(traced, { code: token, owner: { uid: `user-${token}` } })
  assert.deepEqual(asked, [token])
})

test('tracing a screenshot from before November 2026 reads the old pattern', async () => {
  for (const strength of [1, 3]) {
    const token = strength === 1 ? '0F1E2D3C4B' : 'A1B2C3D4E5'
    const old = overlay(page(800, 500), oldTilePixels(token, { strength }))
    const traced = await traceScreenshot(old, records(token).lookup)
    assert.equal(traced?.code, token, `strength ${strength}`)
    assert.equal(traced.legacy, true)
    assert.deepEqual(traced.owner, { uid: `user-${token}` })
    // a code read but never handed out is still shown, as not on record
    assert.deepEqual(await traceScreenshot(old, records().lookup), { code: token, owner: null, legacy: true })
  }
})

test('tracing a screenshot without the pattern finds nothing', async () => {
  assert.equal(await traceScreenshot(page(800, 500), records().lookup), null)
})
