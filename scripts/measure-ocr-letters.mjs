// Measures which Chinese letters the 身分證／健保卡 reader can read, for
// READABLE_LETTERS in src/utils/ocrLetters.js. Run again when tesseract.js or
// its chi_tra data changes.
//
// Each letter is printed where the cards print a name — in Kai as the 身分證
// does, in Hei as the 健保卡 does, first, middle and last in a name — on a
// card as a camera of modest resolution sees it (620 px wide, with sensor
// noise), then cut out and read exactly as the desk does (cardStrips, one
// line at a time). A letter is readable when it is read at least twice of
// three in both.
//
//   npm install --no-save canvas          (node-canvas: not a dependency of the site)
//   combine_tessdata -u chi_tra.traineddata /tmp/chi_tra.
//   cut -d' ' -f1 /tmp/chi_tra.lstm-unicharset | tr -d '\n' > /tmp/letters.txt
//   node scripts/measure-ocr-letters.mjs --letters /tmp/letters.txt \
//     --kai edukai.ttf --hei "Noto Sans CJK TC" > /tmp/readable.txt
//
// --kai, --hei: a font file, or the family name of an installed font (教育部
// 標準楷書 and Noto Sans CJK TC were used). --lang: a folder with
// chi_tra.traineddata, instead of downloading it. --workers: how many read
// at once (2). The letters come out sorted, on one line; the count and the
// time go to stderr.
import fs from 'node:fs'
import { parseArgs } from 'node:util'
import { createCanvas, registerFont } from 'canvas'
import Tesseract from 'tesseract.js'

const { values: options } = parseArgs({
  options: {
    letters: { type: 'string' },
    kai: { type: 'string' },
    hei: { type: 'string' },
    lang: { type: 'string' },
    workers: { type: 'string', default: '2' }
  }
})
if (!options.letters || !options.kai || !options.hei) {
  console.error('usage: node scripts/measure-ocr-letters.mjs --letters file --kai font --hei font [--lang folder] [--workers n]')
  process.exit(1)
}
const family = (font, name) => {
  if (!/\.(ttf|otf|ttc)$/i.test(font)) return font
  registerFont(font, { family: name })
  return name
}
const FONTS = { kai: family(options.kai, 'MeasuredKai'), hei: family(options.hei, 'MeasuredHei') }

// the reader draws on canvases of the page
globalThis.document = { createElement: () => createCanvas(1, 1) }
const { cardStrips } = await import('../src/utils/idCardOcr.js')

const letters = [...new Set([...fs.readFileSync(options.letters, 'utf8')].filter((letter) => /\p{Script=Han}/u.test(letter)))]

let seed = 20261112
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647

// A card with nothing but a name on it, 620 px wide as photographed, then
// 1000 px wide as the reader takes it
function cardWith(name, font) {
  const width = 620
  const height = 391
  const small = createCanvas(width, height)
  const context = small.getContext('2d')
  context.fillStyle = 'rgb(232,230,224)'
  context.fillRect(0, 0, width, height)
  context.fillStyle = 'rgb(30,28,32)'
  context.textBaseline = 'top'
  if (font === 'kai') {
    // 身分證: letters 7.4% of the card's width, a letter apart
    context.font = `${0.074 * width}px "${FONTS.kai}"`
    ;[...name].forEach((letter, i) => context.fillText(letter, (0.152 + i * 0.135) * width, 0.466 * height))
  } else {
    // 健保卡: letters 9.4% of the card's width, set tight
    context.font = `500 ${0.094 * width}px "${FONTS.hei}"`
    ;[...name].forEach((letter, i) => context.fillText(letter, (0.351 + i * 0.096) * width, 0.385 * height))
  }
  const image = context.getImageData(0, 0, width, height)
  for (let p = 0; p < image.data.length; p += 4) {
    const noise = (random() - 0.5) * 14
    for (let c = 0; c < 3; c++) image.data[p + c] = Math.max(0, Math.min(255, image.data[p + c] + noise))
  }
  context.putImageData(image, 0, 0)
  const card = createCanvas(1000, 631)
  const cardContext = card.getContext('2d')
  cardContext.imageSmoothingQuality = 'high'
  cardContext.drawImage(small, 0, 0, card.width, card.height)
  return card
}

const NAMES = [(letter) => `陳${letter}安`, (letter) => `林明${letter}`, (letter) => `${letter}志明`]
const started = Date.now()
const readable = []
let next = 0
await Promise.all(
  Array.from({ length: Math.max(1, Number(options.workers) || 1) }, async () => {
    const worker = await Tesseract.createWorker('chi_tra', 1, options.lang ? { langPath: options.lang, gzip: false } : {})
    await worker.setParameters({ tessedit_pageseg_mode: '7' })
    while (next < letters.length) {
      const letter = letters[next++]
      const read = { kai: 0, hei: 0 }
      for (const font of ['kai', 'hei']) {
        for (const name of NAMES) {
          for (const strip of cardStrips(cardWith(name(letter), font))) {
            const { data } = await worker.recognize(strip.toBuffer('image/png'))
            if (!data.text.includes(letter)) continue
            read[font]++
            break
          }
        }
      }
      if (read.kai >= 2 && read.hei >= 2) readable.push(letter)
    }
    await worker.terminate()
  })
)
console.error(`${readable.length} of ${letters.length} letters readable, ${Math.round((Date.now() - started) / 60000)} min`)
console.log(readable.sort().join(''))
