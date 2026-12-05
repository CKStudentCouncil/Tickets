// 寄信給購票人 (functions/lib/buyerMessages.js): the kinds of mail, their
// limits and the subject a mail gets when none is typed. Keep in sync with
// BUYER_MESSAGE_KINDS in functions/lib/constants.js and
// functions/lib/buyerMessages.js (functions/test/unit/consistency.test.js
// compares them).

export const BUYER_MESSAGE_LIMITS = { subject: 200, message: 8000 }

// title: the dialog's; label: in the subject
export const BUYER_MESSAGE_KINDS = {
  message: { title: '寄信給購票人', label: '通知' },
  invalid: { title: '無效訂單通知', label: '無效訂單通知' },
  // 寄信給公關票持有人 (sendGuestMessages): to many at once, from /super-admin/guests
  guest: { title: '寄信給公關票持有人', label: '公關票通知' }
}

// sendGuestMessages: how many 公關票 one send can name, and the subject a
// mail gets when none is typed
export const MAX_GUEST_MESSAGE_ORDERS = 500
export const defaultGuestSubject = () => `【建中舞會】${BUYER_MESSAGE_KINDS.guest.label}`

export const defaultBuyerSubject = (orderId, kind = 'message') =>
  `【建中舞會購票系統】${(BUYER_MESSAGE_KINDS[kind] || BUYER_MESSAGE_KINDS.message).label} - 票券編號：${orderId}`
