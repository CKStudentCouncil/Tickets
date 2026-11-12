// 截圖浮水印防移除測試：tries each way of taking the watermark off or hiding
// it on the stand-in page (page.html) in Chromium, and some ordinary things
// that must not count. Prints what mountWatermark reported for each and
// whether the watermark still covers the page afterwards.
//
//   node scripts/watermark-poc/tamper.mjs
//
// Needs Playwright with Chromium. docs/screen-watermark.md lists the results.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.jpg': 'image/jpeg' }
const server = createServer(async (req, res) => {
  try {
    const file = normalize(join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname)))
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
const PAGE = `http://127.0.0.1:${server.address().port}/scripts/watermark-poc/page.html`

/* global layerOf, wait */
// [name, what it does in the page, expected report ('' = none)]. layerOf()
// and wait(ms) are defined in the page below.
const scenarios = [
  ['用 DevTools 刪掉圖層', () => layerOf().remove(), 'removed'],
  ['把圖層改成 display:none', () => layerOf().style.setProperty('display', 'none', 'important'), 'hidden'],
  ['把圖層改成 visibility:hidden', () => layerOf().style.setProperty('visibility', 'hidden', 'important'), 'hidden'],
  ['把圖層透明度設 0', () => layerOf().style.setProperty('opacity', '0', 'important'), 'hidden'],
  ['拿掉圖層的背景圖', () => layerOf().style.setProperty('background-image', 'none', 'important'), 'hidden'],
  ['把圖層移出畫面（transform）', () => layerOf().style.setProperty('transform', 'translateX(-9999px)', 'important'), 'hidden'],
  ['刪掉圖層的 style 屬性', () => layerOf().removeAttribute('style'), 'hidden'],
  ['換掉整個 body', () => { const b = document.createElement('body'); b.innerHTML = '<p>new</p>'; document.body = b }, 'removed'],
  ['把圖層搬進別的元素裡', () => document.querySelector('main').appendChild(layerOf()), 'removed'],
  ['一直改圖層的屬性（10 秒內超過 20 次）', async () => { for (let i = 0; i < 30; i++) { layerOf().setAttribute('data-x', String(i)); await wait(30) } }, 'restyled'],
  ['注入樣式表隱藏（!important）', () => { const s = document.createElement('style'); s.textContent = 'div[aria-hidden]{display:none!important;visibility:hidden!important;opacity:0!important}'; document.head.appendChild(s) }, ''],
  ['DevTools 按 H 隱藏元素', () => { const s = document.createElement('style'); s.textContent = '.__web-inspector-hide-shortcut__{visibility:hidden!important}'; document.head.appendChild(s); layerOf().classList.add('__web-inspector-hide-shortcut__') }, ''],
  ['蓋一個元素在圖層上面', () => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:transparent'; document.body.appendChild(d) }, ''],
  ['把頁尾拉高 5000px', () => { document.querySelector('.site-footer').style.height = '5000px' }, ''],
  ['把頁尾移到頁面最上面', () => { document.querySelector('.site-footer').style.cssText = 'position:absolute;top:0;left:0;right:0;height:600px' }, ''],
  ['正常：開對話框（在 body 加節點再移除）', () => { const d = document.createElement('div'); d.textContent = 'dialog'; document.body.appendChild(d); setTimeout(() => d.remove(), 300) }, ''],
  ['正常：捲動、頁面變長再變短', async () => { scrollTo(0, 500); const x = document.createElement('div'); x.style.height = '3000px'; document.querySelector('main').appendChild(x); await wait(200); x.remove(); scrollTo(0, 0) }, ''],
  ['正常：改變視窗大小', () => {}, '']
]

const browser = await chromium.launch()
let failures = 0
for (const [name, act, expected] of scenarios) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(PAGE)
  await page.waitForSelector('body[data-ready="1"]', { state: 'attached' })
  await page.evaluate(async () => {
    // a footer that ends the page, like the site's (MainLayout.vue)
    const footer = document.createElement('footer')
    footer.className = 'site-footer'
    footer.style.cssText = 'height:400px;background:#0c1018'
    document.body.appendChild(footer)
    const { mountWatermark } = await import('/src/utils/screenWatermark.js')
    window.__reports = []
    window.layerOf = () => [...document.querySelectorAll('div')].find((d) => (d.getAttribute('style') || '').includes('background-image:url(data:image/png'))
    window.wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    mountWatermark('A1B2C3D4E5', { strength: 2, exceptBottom: '.site-footer', onTamper: (kind) => window.__reports.push(kind) })
  })
  await page.evaluate(act)
  if (name.includes('視窗')) await page.setViewportSize({ width: 600, height: 900 })
  await page.waitForTimeout(2600) // past one periodic check
  const after = await page.evaluate(() => {
    const layer = [...document.querySelectorAll('div')].find((d) => (d.getAttribute('style') || '').includes('background-image:url(data:image/png'))
    const css = layer && getComputedStyle(layer)
    return {
      reports: window.__reports,
      shown: !!layer && layer.isConnected && css.display !== 'none' && css.visibility === 'visible' && css.opacity === '1',
      height: layer ? layer.offsetHeight : 0,
      // the page's own content: down to the end of <main>, or all of a page without one
      content: document.querySelector('main')
        ? Math.round(document.querySelector('main').getBoundingClientRect().bottom + scrollY)
        : document.documentElement.scrollHeight
    }
  })
  const covers = after.shown && after.height >= after.content
  const ok = (after.reports[0] || '') === expected && covers && !errors.length
  if (!ok) failures++
  console.log(`${ok ? '✓' : '✗'} ${name}：回報 ${after.reports[0] || '無'}；浮水印${covers ? '仍蓋住內容' : '沒有蓋住內容'}${errors.length ? `；錯誤 ${errors.join(' ')}` : ''}`)
  await page.close()
}
await browser.close()
server.close()
process.exit(failures ? 1 : 0)
