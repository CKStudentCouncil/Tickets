// 領票確認 (functions/lib/receiptChecks.js): emails asking buyers whether
// they have their tickets, and what they answered on /receipt/:key.

// Keep in sync with RECEIPT_LIMITS in functions/lib/receiptChecks.js
export const RECEIPT_LIMITS = { message: 1000, note: 300, photos: 6, answers: 30 }
export const MAX_RECEIPT_PHOTO_BYTES = 7 * 1024 * 1024
export const RECEIPT_PHOTO_ACCEPT = 'image/*,.heic,.heif'

export const RECEIPT_TARGETS = [
  { value: 'undelivered', label: '尚未領票', hint: '系統顯示還沒領票的訂單' },
  { value: 'serials', label: '已領票、票號未登記完整', hint: '領票時沒有記下每張票的票號' },
  { value: 'both', label: '兩者都寄', hint: '以上兩種訂單' }
]

export const RECEIPT_REASON_LABELS = { undelivered: '尚未領票', serials: '票號未登記' }

export const RECEIPT_ANSWER_LABELS = { received: '已領到', not_received: '還沒領到' }

// the tabs of 回報結果
export const RECEIPT_VIEWS = [
  { value: 'received', label: '已領到' },
  { value: 'not_received', label: '還沒領到' },
  { value: 'waiting', label: '未回覆' },
  { value: 'reviewed', label: '已處理' },
  { value: 'all', label: '全部' }
]
