// Measures the paper ticket number reader (src/utils/ticketLabel.js and
// src/utils/ticketSerialOcr.js) on photos of real tickets: how many it reads
// right, wrong and not at all, how sure Tesseract was, and how long a frame
// takes. Run it after changing either file, and before trusting a new ticket
// design to it.
//
// Each photo is read as the page reads a video frame of --size px on its
// long side (1920 is what the camera is asked for; 1280 and 960 are what
// older phones give). Only the pixels come another way here (sharp instead
// of a canvas); the reading is readSerial itself.
//
//   npm install --no-save sharp          (not a dependency of the site)
//   node scripts/measure-ticket-ocr.mjs --photos folder \
//     --truth scripts/measure-ticket-ocr.truth.json [--size 1920,1280,960] [--all]
//
// --photos: a folder of .jpg / .png (HEIC from an iPhone must be converted
// first: `sips -s format jpeg *.HEIC --out folder` on a Mac). --truth: a
// JSON file of { "file name without its ending": "0363" }; without it the
// reads are only listed. --all lists every photo, not only those not read
// right. scripts/measure-ticket-ocr.truth.json is for the 37 photos of
// 早鳥票 0363–0373 the reader was made with (2026-11-14): flat on a table,
// in the hand, tilted, upside down, in shadow, blurred and under glare.
// On those, at every size: 29 right, 1 wrong (a blurred frame, at a
// confidence the scanner does not take) and 7 not read (glare, blur, and
// one held almost edge on).
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import sharp from 'sharp'
import Tesseract from 'tesseract.js'

import { FIND_MAX, readSerial } from '../src/utils/ticketSerialOcr.js'
import { SURE_CONFIDENCE } from '../src/utils/ticketEntries.js'

const { values: options } = parseArgs({
  options: {
    photos: { type: 'string' },
    truth: { type: 'string' },
    size: { type: 'string', default: '1920,1280,960' },
    all: { type: 'boolean', default: false }
  }
})
if (!options.photos) {
  console.error('usage: node scripts/measure-ticket-ocr.mjs --photos folder [--truth file.json] [--size 1920,1280,960] [--all]')
  process.exit(1)
}

const truth = options.truth ? JSON.parse(fs.readFileSync(options.truth, 'utf8')) : null
const files = fs.readdirSync(options.photos).filter((file) => /\.(jpe?g|png)$/i.test(file)).sort()
if (!files.length) {
  console.error(`no .jpg or .png in ${options.photos}`)
  process.exit(1)
}

// RGBA pixels of a sharp pipeline: { data, width, height }
async function pixels(pipeline) {
  const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height }
}
const pictureOf = (image) => sharp(Buffer.from(image.data.buffer, image.data.byteOffset, image.data.length), { raw: { width: image.width, height: image.height, channels: 4 } })

const worker = await Tesseract.createWorker('eng', 1)
await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789' })

for (const size of options.size.split(',').map(Number).filter(Boolean)) {
  const rows = []
  const count = { right: 0, wrong: 0, none: 0, unsure: 0 }
  const took = { own: 0, tesseract: 0 }
  for (const file of files) {
    const name = path.basename(file, path.extname(file))
    const frame = await pixels(sharp(path.join(options.photos, file)).rotate().resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true }))
    const scale = Math.min(1, FIND_MAX / Math.max(frame.width, frame.height))
    const small = await pixels(pictureOf(frame).resize(Math.round(frame.width * scale), Math.round(frame.height * scale), { kernel: 'linear' }))
    // not the reader's own time: getting the pixels, and Tesseract
    let other = 0
    let tesseract = 0
    const started = performance.now()
    const read = await readSerial({
      small,
      width: frame.width,
      height: frame.height,
      async partOf(region) {
        const from = performance.now()
        const part = await pixels(pictureOf(frame).extract({ left: region.x, top: region.y, width: region.width, height: region.height }))
        other += performance.now() - from
        return part
      },
      async recognize(strip) {
        let from = performance.now()
        const png = await pictureOf(strip).png().toBuffer()
        other += performance.now() - from
        from = performance.now()
        const { data } = await worker.recognize(png, {}, { text: true, blocks: false, hocr: false, tsv: false })
        tesseract += performance.now() - from
        return { text: data.text, confidence: data.confidence }
      }
    })
    took.own += performance.now() - started - other - tesseract
    took.tesseract += tesseract

    const expected = truth?.[name] || ''
    const verdict = !read ? 'none' : !expected ? '' : read.serial === expected ? 'right' : 'WRONG'
    if (verdict === 'none') count.none++
    else if (verdict === 'right') count.right++
    else if (verdict === 'WRONG') count.wrong++
    if (read && read.confidence < SURE_CONFIDENCE) count.unsure++
    rows.push({ photo: name, expected, read: read?.serial || '', confidence: Math.round(read?.confidence || 0), wayKnown: read ? read.wayKnown : '', alternatives: (read?.alternatives || []).join(' '), verdict })
  }
  const shown = options.all || !truth ? rows : rows.filter((row) => row.verdict !== 'right' || row.confidence < SURE_CONFIDENCE)
  if (shown.length) console.table(shown)
  const per = (ms) => (ms / files.length).toFixed(1)
  console.log(
    `${size} px: ${truth ? `${count.right} right, ${count.wrong} wrong, ` : ''}${count.none} not read of ${files.length}; ` +
    `${count.unsure} read below ${SURE_CONFIDENCE} (the scanner takes none of those alone); ` +
    `per frame ${per(took.own)} ms finding and cutting, ${per(took.tesseract)} ms Tesseract`
  )
}
await worker.terminate()
