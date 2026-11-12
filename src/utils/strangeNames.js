// 姓名異常 (/admin/cancel?tab=name): orders whose buyer's name is not 2 to 4
// Chinese characters, such as an English name, a nickname, digits or another
// field typed in its place. 銷售條款 第七條 asks for the buyer's real name,
// so staff check these by hand: the longer names of 原住民族 or of people
// from abroad are listed too, and may be real.

import { parseDate } from './datetime.js'

const HAN = /\p{Script=Han}/u
// spaces are not counted; a middle dot may join the parts of a name
const IGNORED = /[\s·‧・•]/gu

// Why the name does not look like 2 to 4 Chinese characters, or '' when it does
export function nameIssueOf(name) {
  const text = String(name ?? '').normalize('NFKC').replace(IGNORED, '')
  if (!text) return '沒有姓名'
  const chars = [...text]
  const han = chars.filter((char) => HAN.test(char)).length
  if (!han) return '不是中文'
  if (han < chars.length) return '夾雜非中文字'
  if (han < 2 || han > 4) return `${han} 個字`
  return ''
}

const createdTime = (order) => parseDate(order.createdAt)?.getTime() || 0

// The orders 姓名異常 lists, newest first. 公關票 (names a 幹部 typed for a
// guest) and 路宣 (paper tickets sold without a name) are left out.
export function strangeNameOrders(orders) {
  return (orders || [])
    .filter((order) => order.complimentary !== true && order.streetSale !== true && nameIssueOf(order.customerName))
    .sort((a, b) => createdTime(b) - createdTime(a) || String(a.id).localeCompare(String(b.id)))
}
