// 截圖浮水印攻擊測試：screenshots the stand-in page (dark and light) with the
// watermark on it, does to them what people do before sharing (compress,
// shrink, crop, draw on, cover, filter) and reads each back. Writes tables
// of what was read to <out>/results.md (and .json), plus pictures to look at.
//
//   node scripts/watermark-poc/run.mjs [--out dir] [--quick]
//
// Needs Playwright with Chromium. --quick: the strength in use only.
import { createServer } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomToken } from '../../src/utils/screenWatermark.js'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const args = process.argv.slice(2)
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : join(ROOT, 'scripts/watermark-poc/out')
const QUICK = args.includes('--quick')
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const screens = [
  { id: 'desktop', label: '電腦 @1x', viewport: { width: 1280, height: 800 }, dpr: 1 },
  { id: 'retina', label: 'MacBook @2x', viewport: { width: 1440, height: 900 }, dpr: 2 },
  { id: 'phone', label: '手機 @3x', viewport: { width: 390, height: 844 }, dpr: 3, mobile: true }
]
const themes = [
  { id: 'dark', label: '深色' },
  { id: 'light', label: '淺色' }
]
const strengths = QUICK ? [8] : [6, 8, 10]

// css: crop sizes in CSS px, turned into screenshot pixels per screen
const attacks = [
  { name: '原圖（PNG）', steps: () => [] },
  { name: 'JPEG 品質 90', steps: () => [{ op: 'jpeg', q: 0.9 }] },
  { name: 'JPEG 品質 75', steps: () => [{ op: 'jpeg', q: 0.75 }] },
  { name: 'JPEG 品質 50', steps: () => [{ op: 'jpeg', q: 0.5 }] },
  { name: 'JPEG 品質 30', steps: () => [{ op: 'jpeg', q: 0.3 }] },
  { name: '聊天軟體：長邊縮到 1600 + JPEG 75', steps: () => [{ op: 'maxSide', px: 1600 }, { op: 'jpeg', q: 0.75 }] },
  { name: '聊天軟體：長邊縮到 1280 + JPEG 70', steps: () => [{ op: 'maxSide', px: 1280 }, { op: 'jpeg', q: 0.7 }] },
  { name: '聊天軟體：長邊縮到 1080 + JPEG 70', steps: () => [{ op: 'maxSide', px: 1080 }, { op: 'jpeg', q: 0.7 }] },
  { name: '重度壓縮：長邊縮到 800 + JPEG 60', steps: () => [{ op: 'maxSide', px: 800 }, { op: 'jpeg', q: 0.6 }] },
  { name: '轉傳兩次：縮到 1600 + JPEG 80，再縮 85% + JPEG 70', steps: () => [{ op: 'maxSide', px: 1600 }, { op: 'jpeg', q: 0.8 }, { op: 'scale', f: 0.85 }, { op: 'jpeg', q: 0.7 }] },
  { name: 'WebP 品質 60', steps: () => [{ op: 'webp', q: 0.6 }] },
  { name: '縮成 50% + JPEG 75', steps: () => [{ op: 'scale', f: 0.5 }, { op: 'jpeg', q: 0.75 }] },
  { name: '縮成 73%（任意比例）+ JPEG 80', steps: () => [{ op: 'scale', f: 0.73 }, { op: 'jpeg', q: 0.8 }] },
  { name: '裁一塊 400×300 + JPEG 75', steps: (dpr) => [{ op: 'crop', x: 0.31, y: 0.43, w: 400 * dpr, h: 300 * dpr }, { op: 'jpeg', q: 0.75 }] },
  { name: '裁一塊 250×250（幾乎全是照片）+ JPEG 75', steps: (dpr) => [{ op: 'crop', x: 0.52, y: 0.21, w: 250 * dpr, h: 250 * dpr }, { op: 'jpeg', q: 0.75 }] },
  { name: '裁一塊 180×180（卡片底色）+ JPEG 75', steps: (dpr) => [{ op: 'crop', x: 0.12, y: 0.62, w: 180 * dpr, h: 180 * dpr }, { op: 'jpeg', q: 0.75 }] },
  { name: '裁一塊 120×120（大半是 QR 碼）+ PNG', steps: (dpr) => [{ op: 'crop', x: 0.66, y: 0.71, w: 120 * dpr, h: 120 * dpr }] },
  { name: '塗鴉 + 加字 + JPEG 75', steps: () => [{ op: 'scribble', strokes: 14 }, { op: 'jpeg', q: 0.75 }] },
  { name: '貼圖蓋掉 40% + JPEG 75', steps: () => [{ op: 'cover', fraction: 0.4 }, { op: 'jpeg', q: 0.75 }] },
  { name: '貼圖蓋掉 70% + JPEG 75', steps: () => [{ op: 'cover', fraction: 0.7 }, { op: 'jpeg', q: 0.75 }] },
  { name: '蓋掉 30% + 聊天軟體（1280 + JPEG 70）', steps: () => [{ op: 'cover', fraction: 0.3, seed: 5 }, { op: 'maxSide', px: 1280 }, { op: 'jpeg', q: 0.7 }] },
  { name: '蓋掉 30% + 重度壓縮（800 + JPEG 60）', steps: () => [{ op: 'cover', fraction: 0.3, seed: 5 }, { op: 'maxSide', px: 800 }, { op: 'jpeg', q: 0.6 }] },
  { name: '調亮度 / 對比 + JPEG 75', steps: () => [{ op: 'filter', css: 'brightness(1.25) contrast(1.3)' }, { op: 'jpeg', q: 0.75 }] },
  { name: '降低飽和度 + JPEG 75', steps: () => [{ op: 'filter', css: 'saturate(0.6)' }, { op: 'jpeg', q: 0.75 }] },
  { name: '灰階 + JPEG 75', steps: () => [{ op: 'filter', css: 'grayscale(1)' }, { op: 'jpeg', q: 0.75 }] },
  { name: '反色', steps: () => [{ op: 'filter', css: 'invert(1)' }] },
  { name: '模糊 1px + JPEG 75', steps: () => [{ op: 'filter', css: 'blur(1px)' }, { op: 'jpeg', q: 0.75 }] },
  {
    name: '組合：裁半張 + 塗鴉 + 縮 80% + JPEG 70',
    steps: () => [{ op: 'crop', x: 0.2, y: 0.25, w: 0.5, h: 0.5 }, { op: 'scribble', strokes: 6, seed: 7 }, { op: 'scale', f: 0.8 }, { op: 'jpeg', q: 0.7 }]
  }
]

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' }
const shots = new Map()
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  try {
    if (path.startsWith('/shots/')) {
      res.writeHead(200, { 'content-type': 'image/png' })
      return res.end(shots.get(path.slice(7)))
    }
    const file = normalize(join(ROOT, path))
    if (!file.startsWith(ROOT)) throw new Error('outside')
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404)
    res.end()
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const BASE = `http://127.0.0.1:${server.address().port}`

await mkdir(OUT, { recursive: true })
const browser = await chromium.launch()

// 1. screenshots; strength 0 is the page without the watermark
const cases = []
for (const screen of screens) {
  const context = await browser.newContext({ viewport: screen.viewport, deviceScaleFactor: screen.dpr, isMobile: !!screen.mobile, hasTouch: !!screen.mobile })
  const page = await context.newPage()
  for (const theme of themes) {
    for (const strength of [0, ...strengths]) {
      const token = randomToken()
      await page.goto(`${BASE}/scripts/watermark-poc/page.html?token=${token}&strength=${strength}&theme=${theme.id}`)
      await page.waitForSelector('body[data-ready="1"]', { state: 'attached' })
      const name = `${screen.id}-${theme.id}-s${strength}.png`
      const png = await page.screenshot()
      shots.set(name, png)
      await writeFile(join(OUT, name), png)
      cases.push({ screen, theme, strength, token: strength ? token : null, name })
    }
  }
  await context.close()
}

// 2. attacks, read back, a few labs at a time
const jobs = cases.flatMap((c) => attacks.map((attack, a) => ({ ...c, a, attack, steps: attack.steps(c.screen.dpr) })))
const labs = await Promise.all(
  Array.from({ length: 3 }, async () => {
    const page = await (await browser.newContext()).newPage()
    await page.goto(`${BASE}/scripts/watermark-poc/lab.html`)
    await page.waitForSelector('body[data-ready="1"]', { state: 'attached' })
    return page
  })
)
const results = []
let done = 0
await Promise.all(
  labs.map(async (lab) => {
    while (jobs.length) {
      const job = jobs.shift()
      const result = await lab.evaluate(([url, steps]) => window.attack(url, steps), [`${BASE}/shots/${job.name}`, job.steps])
      // 'likely': not read for sure, but among the few codes to look up
      const verdict = !job.token
        ? result.ok ? 'false-positive' : 'none'
        : result.ok ? (result.token === job.token ? 'read' : 'wrong') : (result.maybe || []).includes(job.token) ? 'likely' : 'missed'
      results.push({ screen: job.screen.id, theme: job.theme.id, strength: job.strength, attack: job.a, verdict, ...result })
      if (++done % 50 === 0) process.stdout.write(`${done}/${cases.length * attacks.length}\n`)
    }
  })
)

// 3. pictures to look at: the same corner at each strength, and the pattern revealed
const looks = []
for (const theme of themes) {
  const steps = [{ op: 'crop', x: 0.05, y: 0.4, w: 560 * 2, h: 360 * 2 }]
  for (const s of [0, ...strengths]) {
    const png = await labs[0].evaluate(([url, steps]) => window.render(url, steps), [`${BASE}/shots/retina-${theme.id}-s${s}.png`, steps])
    await writeFile(join(OUT, `look-retina-${theme.id}-s${s}.png`), Buffer.from(png.split(',')[1], 'base64'))
    looks.push(`look-retina-${theme.id}-s${s}.png`)
  }
  for (const s of strengths) {
    const png = await labs[0].evaluate(([url, steps]) => window.reveal(url, steps), [`${BASE}/shots/retina-${theme.id}-s${s}.png`, [...steps, { op: 'jpeg', q: 0.75 }]])
    await writeFile(join(OUT, `reveal-retina-${theme.id}-s${s}.png`), Buffer.from(png.split(',')[1], 'base64'))
  }
}
await browser.close()
server.close()

// 4. the tables: one for each strength
const mark = { read: '✅', likely: '🔎', missed: '❌', wrong: '⚠️ 讀錯', none: '✅', 'false-positive': '⚠️ 誤判' }
const columns = screens.flatMap((screen) => themes.map((theme) => ({ screen, theme })))
const cell = (c, strength, a) => results.find((r) => r.screen === c.screen.id && r.theme === c.theme.id && r.strength === strength && r.attack === a)
let md = `# 截圖浮水印攻擊測試結果\n\n強度 = 最藍和最不藍的格子差幾階藍色（滿分 255）。✅ 讀回正確代碼、🔎 沒有直接讀出，但正確代碼在「查表確認」的候選裡、❌ 讀不出來。\n`
for (const strength of strengths) {
  md += `\n## 強度 ${strength}\n\n`
  md += `| 情境 | ${columns.map((c) => `${c.screen.label}<br>${c.theme.label}`).join(' | ')} |\n|---|${columns.map(() => ':-:').join('|')}|\n`
  attacks.forEach((attack, a) => {
    md += `| ${attack.name} | ${columns.map((c) => mark[cell(c, strength, a).verdict]).join(' | ')} |\n`
  })
  const count = (c, verdict) => results.filter((r) => r.screen === c.screen.id && r.theme === c.theme.id && r.strength === strength && r.verdict === verdict).length
  md += `| **讀回**（加上 🔎） | ${columns.map((c) => `**${count(c, 'read')}**${count(c, 'likely') ? `+${count(c, 'likely')}` : ''}/${attacks.length}`).join(' | ')} |\n`
  const all = results.filter((r) => r.strength === strength)
  md += `\n合計：${all.filter((r) => r.verdict === 'read').length}/${all.length} 讀回，另有 ${all.filter((r) => r.verdict === 'likely').length} 次可查表確認，讀錯 ${all.filter((r) => r.verdict === 'wrong').length} 次。\n`
}
const negatives = results.filter((r) => r.strength === 0)
md += `\n沒有浮水印的截圖（對照組）做同樣處理 ${negatives.length} 次，誤判 ${negatives.filter((r) => r.verdict === 'false-positive').length} 次，最高吻合度 ${Math.max(...negatives.map((r) => r.match || 0))}（門檻 0.58）。\n`
md += `\n解碼時間：中位數 ${median(results.map((r) => r.ms))} ms，最慢 ${Math.max(...results.map((r) => r.ms))} ms。\n`
await writeFile(join(OUT, 'results.md'), md)
await writeFile(join(OUT, 'results.json'), JSON.stringify({ attacks: attacks.map((a) => a.name), cases: cases.map(({ screen, theme, strength, token, name }) => ({ screen: screen.id, theme: theme.id, strength, token, name })), results }, null, 1))
console.log(md)
console.log(`pictures: ${looks.join(', ')} in ${OUT}`)

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}
