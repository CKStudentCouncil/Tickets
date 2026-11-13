// 最近掃描: the orders this device's check-in station opened (scanned,
// searched or picked from the list), newest first. PickupStation.vue keeps
// them in localStorage under RECENT_KEY, so a reload, another tab or the
// next login on this device still has them. One row per order: opening it
// again moves it to the top, and collecting it says how it was collected.
//
// a row: { id, name, at, status, how }
//   status 'open'      not collected when it was last opened
//          'delivered' collected (here, or before it was opened)
//          'gone'      no such order, or cancelled
//   how    'QR＋學生證・現場收款$300・No. 12' once collected here; for 'gone',
//          '已取消' or '找不到'

export const RECENT_KEY = 'cksc.recentScans'
export const RECENT_LIMIT = 100
// rows shown at first, and how many more each 顯示更多 adds
export const RECENT_SHOWN = 5
export const RECENT_MORE = 10

const STATUSES = ['open', 'delivered', 'gone']

// what was saved, as rows: anything else in it is dropped
export function cleanRecent(value) {
  if (!Array.isArray(value)) return []
  const rows = []
  const ids = new Set()
  for (const row of value) {
    if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id)) continue
    if (!Number.isFinite(row.at) || !STATUSES.includes(row.status)) continue
    ids.add(row.id)
    rows.push({ id: row.id, name: typeof row.name === 'string' ? row.name : '', at: row.at, status: row.status, how: typeof row.how === 'string' ? row.how : '' })
    if (rows.length === RECENT_LIMIT) break
  }
  return rows
}

// the list with this order on top. An order still delivered keeps how it was
// collected, as opening it again says nothing new about that
export function addRecent(list, row) {
  const rows = cleanRecent(list)
  const before = rows.find((item) => item.id === row.id)
  const how = row.how ?? (row.status === 'delivered' && before?.status === 'delivered' ? before.how : '')
  const name = row.name || before?.name || ''
  return cleanRecent([{ ...row, name, how }, ...rows.filter((item) => item.id !== row.id)])
}

export function recentStatusText(row) {
  if (row.status === 'open') return '未領票'
  if (row.status === 'gone') return row.how || '找不到'
  return row.how ? `已領票・${row.how}` : '已領票'
}

const taipei = (at, options) => new Date(at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, ...options })

// 14:05 today (Taipei), 11/12 14:05 on another day
export function recentTime(at, now = Date.now()) {
  const time = taipei(at, { hour: '2-digit', minute: '2-digit' })
  const day = (value) => taipei(value, { year: 'numeric', month: 'numeric', day: 'numeric' })
  if (day(at) === day(now)) return time
  return `${taipei(at, { month: 'numeric', day: 'numeric' })} ${time}`
}
