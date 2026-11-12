// 第二步：把第一步印出的候選訂單，各自重畫一次 QR，跟截圖右下角露出來的格子比對。
//
//   node scripts/find-order-by-qr/step2-match-qr.mjs candidates.txt
//
// candidates.txt 每行「訂單編號 驗證碼」（直接貼程式搜尋的「輸出」即可，其他行會略過）。
// 要在專案根目錄跑（用專案裝的 qrcode 套件，和網站畫 QR 的是同一套）。
//
// QR 的內容和畫法跟 src/utils/qrcode.js 一樣：
//   https://tickets.cksc.tw/admin/orders/{訂單編號}?c={驗證碼}，容錯等級 M
import { readFileSync } from 'node:fs'
import QRCode from 'qrcode'

const SITE_URL = 'https://tickets.cksc.tw'
const ORDER_ID = /^[A-Z]{1,4}\d{8}(\d{4}|[A-HJ-NP-Z2-9]{6})$/

// 截圖裡看得清楚、沒被塗到的格子。座標是 QR 本體（不含白邊）的 [列, 欄]，
// 從 0 算起，最下面一列是 36。1 = 黑、0 = 白。
// 截圖的 QR 是 37×37（版本 5）：白邊兩格、每格約 6px，邊緣都對得上這個格線。
const EXPECTED_SIZE = 37
const OBSERVED = [
  // 最下面一列（36）：24–29 黑、30 白、31 黑、32–33 白、35–36 黑（34 被塗鴉蓋住）
  [36, 24, 1], [36, 25, 1], [36, 26, 1], [36, 27, 1], [36, 28, 1], [36, 29, 1],
  [36, 30, 0], [36, 31, 1], [36, 32, 0], [36, 33, 0], [36, 35, 1], [36, 36, 1],
  // 倒數第二列（35）：30–31 白、32 黑、33 白
  [35, 30, 0], [35, 31, 0], [35, 32, 1], [35, 33, 0]
]

function qrUrl(orderId, ticketCode) {
  const url = `${SITE_URL}/admin/orders/${encodeURIComponent(orderId)}`
  return ticketCode ? `${url}?c=${encodeURIComponent(ticketCode)}` : url
}

export function score(orderId, ticketCode) {
  const { modules } = QRCode.create(qrUrl(orderId, ticketCode), { errorCorrectionLevel: 'M' })
  if (modules.size !== EXPECTED_SIZE) return { size: modules.size, hits: 0, misses: OBSERVED.map(([r, c]) => `${r},${c}`) }
  const misses = []
  for (const [row, col, dark] of OBSERVED) {
    if (Number(modules.get(row, col)) !== dark) misses.push(`${row},${col}`)
  }
  return { size: modules.size, hits: OBSERVED.length - misses.length, misses }
}

function readCandidates(text) {
  const seen = new Map()
  for (const line of text.split(/\r?\n/)) {
    const [id, code] = line.trim().split(/\s+/)
    if (!id || !ORDER_ID.test(id)) continue
    seen.set(id, /^[A-Za-z0-9_-]+$/.test(code || '') ? code : '')
  }
  return [...seen]
}

function main() {
  const file = process.argv[2]
  if (!file) {
    console.error('用法：node scripts/find-order-by-qr/step2-match-qr.mjs candidates.txt')
    process.exit(1)
  }
  const candidates = readCandidates(readFileSync(file, 'utf8'))
  if (!candidates.length) {
    console.error('檔案裡沒有「訂單編號 驗證碼」格式的行')
    process.exit(1)
  }

  const results = candidates
    .map(([id, code]) => ({ id, code, ...score(id, code) }))
    .sort((a, b) => b.hits - a.hits)

  const total = OBSERVED.length
  console.log(`候選 ${results.length} 筆，比對 ${total} 格\n`)
  for (const r of results.slice(0, 20)) {
    const mark = r.hits === total ? '★ 完全吻合' : r.size !== EXPECTED_SIZE ? `QR 是 ${r.size}×${r.size}，尺寸不同` : `不符：${r.misses.join(' ')}`
    console.log(`${String(r.hits).padStart(2)}/${total}  ${r.id}${r.code ? '' : '（沒有驗證碼）'}  ${mark}`)
  }
  if (results.length > 20) console.log(`…其餘 ${results.length - 20} 筆分數更低`)

  const perfect = results.filter((r) => r.hits === total)
  console.log(perfect.length === 1
    ? `\n找到了：${perfect[0].id}`
    : perfect.length
      ? `\n有 ${perfect.length} 筆完全吻合，需要再比對其他線索`
      : '\n沒有完全吻合的。最高分只差一兩格的話，可能是那幾格判讀錯了；都很低的話，可能條件篩掉了目標訂單')
}

if (import.meta.url === `file://${process.argv[1]}`) main()
