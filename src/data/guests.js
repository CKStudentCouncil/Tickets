// 公關票: the officer page (/officer), the invite page and the admin page
// (/super_admin/guests). Keep MAX_GUEST_TICKETS, MAX_OFFICER_QUOTA and
// MAX_INVITE_NOTE in sync with functions/lib/constants.js (the last two
// also with firestore.rules)

// Tickets one send or invite link may carry
export const MAX_GUEST_TICKETS = 10

// A whole number of tickets one send or link may carry
export const validTicketQuantity = (quantity) =>
  Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_GUEST_TICKETS

// The random id in an invite or sign-up link (/invite/:id, /join/:id). Keep
// in sync with LINK_ID_PATTERN in functions/lib/guests.js
export const LINK_ID_PATTERN = /^[A-Za-z0-9_-]{24}$/

// The largest quota an officer (幹部) may be given
export const MAX_OFFICER_QUOTA = 500

// Characters in an invite link's note, which only its officer and super
// admins read
export const MAX_INVITE_NOTE = 100

// 公關票備忘 (guestTicketNotes): characters in who a line is for (校長), the
// tickets it may note and characters in their 票號 as typed (0101–0120).
// Keep in sync with firestore.rules
export const MAX_TICKET_NOTE_LABEL = 50
export const MAX_NOTED_TICKETS = 500
export const MAX_TICKET_NOTE_SERIALS = 200

// 公關票登記連結: characters in a sign-up link's name (shown to whoever signs
// up) and in what a guest writes about themselves for the review. Keep in
// sync with functions/lib/constants.js
export const MAX_SIGNUP_TITLE = 50
export const MAX_SIGNUP_NOTE = 100

// 匯入表單回覆: replies one import may carry. Keep in sync with
// functions/lib/constants.js
export const MAX_SIGNUP_IMPORT_ROWS = 400

// What an import does with each reply (importGuestSignups' plan)
export const IMPORT_ACTION = {
  add: '新增',
  update: '更新',
  same: '沒有變動',
  sent: '已寄出',
  sentChanged: '已寄出，回覆有變動',
  stale: '比系統裡的回覆舊',
  duplicate: '重複回覆'
}

// A sign-up's review status (guestSignupLinks/{id}/signups/{uid})
export const SIGNUP_STATUS = {
  pending: '待審核',
  approved: '已核准',
  rejected: '未通過',
  sent: '已寄出'
}

// How a guest invited before the officer quotas knew the council, kept on
// their order: "建班大學長・80 屆 主席" / "親友・副主席 鄭詠齊不存在的女朋友".
// Keep in sync with functions/lib/constants.js
export function guestRelationText(guest) {
  const detail = String(guest?.relationDetail || '').trim()
  if (guest?.relation === 'alumni') return detail ? `建班大學長・${detail}` : '建班大學長'
  if (guest?.relation === 'friend') return detail ? `親友・${detail}` : '親友'
  return ''
}

// Who gave a 公關票 out: the officer's name, or 班聯會 for one a super admin
// sent directly; older tickets show how the guest knew the council
export function guestSourceText(order) {
  if (order?.officerEmail) return order.officerName ? `${order.officerName} 邀請` : `${order.officerEmail} 邀請`
  return guestRelationText(order?.guest) || '班聯會'
}

// A 屆數 as a heading: "77" → "77 屆"; anything else as typed ("77上")
export function cohortLabel(cohort) {
  const text = String(cohort ?? '').trim()
  if (!text) return '未填屆數'
  return /^\d+$/.test(text) ? `${text} 屆` : text
}

// 屆數 as people write them, in order: by the number they start with, then
// what follows it ("77" before "77上"); then those without a number; then
// none. `LINK_GROUP` (sign-ups through a link, which ask no 屆數) last.
const LINK_GROUP = '\u0000link'
const cohortRank = (key) => (key === LINK_GROUP ? 3 : key === '' ? 2 : /^\d/.test(key) ? 0 : 1)
function compareCohorts(a, b) {
  const rank = cohortRank(a) - cohortRank(b)
  if (rank || cohortRank(a) > 1) return rank
  if (cohortRank(a) === 0) {
    const number = parseInt(a, 10) - parseInt(b, 10)
    if (number) return number
  }
  return a.localeCompare(b, 'zh-Hant')
}

// The review listed by 屆數: [{ key, label, items }], one group per 屆數 in
// order, each keeping its sign-ups' order
export function cohortGroupsOf(signups) {
  const groups = new Map()
  for (const item of signups) {
    const key = item?.imported ? String(item.cohort ?? '').trim() : LINK_GROUP
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(item)
  }
  return [...groups.keys()].sort(compareCohorts).map((key) => ({
    key: `cohort:${key}`,
    label: key === LINK_GROUP ? '登記連結的報名' : cohortLabel(key),
    items: groups.get(key)
  }))
}
