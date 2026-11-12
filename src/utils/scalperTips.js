// 檢舉黃牛 (/report, /super_admin/scalper-tips): what a reporter types, made
// ready for submitScalperTip, and the tips read back
import { OPEN_TIP_STATUSES, TIP_LIMITS, TIP_STATUSES } from '../data/scalperTips.js'

// A web address as pasted, https:// added when it was left off; '' for
// anything else (another scheme, no domain, a login inside it, too long).
// Keep in sync with cleanLink in functions/lib/scalperTips.js
export function cleanLink(value) {
  const text = String(value ?? '').trim()
  if (!text || text.length > TIP_LIMITS.link) return ''
  let url
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`)
  } catch {
    return ''
  }
  if (!['http:', 'https:'].includes(url.protocol)) return ''
  if (!url.hostname.includes('.') || url.username || url.password) return ''
  return url.href.length <= TIP_LIMITS.link ? url.href : ''
}

// a link as people read it: no scheme, Chinese not percent-encoded
export function linkLabel(href) {
  let label = String(href || '')
  try {
    label = decodeURI(label)
  } catch {
    // left encoded
  }
  return label.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')
}

// an order number as typed: full-width letters, spaces and case do not matter
export const cleanOrderId = (value) => String(value ?? '').normalize('NFKC').toUpperCase().replace(/\s+/g, '')

// the seller as written in different tips: @ticket.sell, Ticket.Sell and
// ＠ticket.sell are one account
export const sellerKey = (seller) =>
  String(seller ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '').replace(/^@+/, '')

export function countByStatus(tips) {
  const counts = Object.fromEntries(TIP_STATUSES.map((status) => [status, 0]))
  for (const tip of tips) if (Object.hasOwn(counts, tip.status)) counts[tip.status] += 1
  return counts
}

export const isOpenTip = (tip) => OPEN_TIP_STATUSES.includes(tip?.status)

// The other tips on the same seller, order or a ticket number: one seller
// reported by several people shows up this way. A seller name of one
// character says too little to match on.
export function relatedTips(tip, tips) {
  const seller = sellerKey(tip.seller)
  const serials = new Set(tip.serials || [])
  return tips.filter(
    (other) =>
      other.id !== tip.id &&
      ((seller.length > 1 && sellerKey(other.seller) === seller) ||
        (tip.orderId && other.orderId === tip.orderId) ||
        (other.serials || []).some((serial) => serials.has(serial)))
  )
}

const clip = (value, max) => (value.length > max ? `${value.slice(0, max - 1)}…` : value)

// What 黃牛紀錄 (ScalperPage.vue) starts a record with when it is opened
// from a tip: its order and ticket numbers, where it was seen, and the
// rest in the note. Limits are SCALPER_LIMITS in src/services/scalperService.js.
export function recordDraft(tip, limits = { source: 300, note: 1000 }) {
  const links = tip.links || []
  const seen = `${tip.platform}${tip.seller ? `：${tip.seller}` : ''}`
  const note = [
    `使用者檢舉：${tip.description}`,
    links.length ? `賣家：${seen}` : '',
    tip.price ? `開價：每張 NT$ ${Number(tip.price).toLocaleString()}` : '',
    ...links.slice(1).map((link) => `連結：${link}`),
    tip.photos?.length ? `截圖 ${tip.photos.length} 張，在黃牛檢舉` : ''
  ].filter(Boolean).join('\n')

  return {
    orderId: tip.orderId || '',
    serials: tip.serials || [],
    source: clip(links[0] || seen, limits.source),
    note: clip(note, limits.note)
  }
}
