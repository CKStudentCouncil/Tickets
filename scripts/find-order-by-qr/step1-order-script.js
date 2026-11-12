// 第一步：貼到「訂單管理 → 程式搜尋」執行（狀態分頁選「全部」，其他篩選清空）
// 印出候選訂單的「訂單編號 驗證碼」，整個「輸出」區複製下來存成 candidates.txt，
// 再跑第二步：node scripts/find-order-by-qr/step2-match-qr.mjs candidates.txt
//
// 條件（照截圖）：NT$800、2026/11/12 12:00 那一分鐘下單（台灣時間）、
// 只有一種票、名稱含「二售」、2 張

const FROM = Date.parse('2026-11-12T12:00:00+08:00')
const TO = FROM + 60_000

if (order.finalTotal !== 800) return false
const at = order.createdAt?.getTime?.()
if (!(at >= FROM && at < TO)) return false

const items = order.items || []
const name = (item) => ticketTypes[item.ticketTypeId]?.name ?? item.name ?? ''
if (items.length !== 1 || !name(items[0]).includes('二售') || items[0].quantity !== 2) return false

console.log(order.id, order.ticketCode || '(沒有驗證碼)')
return `${name(items[0])}｜${order.paid ? '已付款' : '待付款'}｜${order.delivered ? '已領票' : '未領票'}`
