// 同名同生日 (/super_admin/same-person): orders grouped by the buyer's 姓名 and
// 生日 as 一人一帳號 compares them (nameKeyOf, cleanBirthday;
// functions/lib/orderValidation.js getPersonKey). Two orders in a group may be
// one person on two accounts, or two people who share a name and birthday.

import { cleanBirthday, nameKeyOf } from './birthday.js'
import { parseDate } from './datetime.js'

const accountOf = (order) => String(order.customerEmail || '').trim().toLowerCase()
const createdTime = (order) => parseDate(order.createdAt)?.getTime() || 0

// { groups, withoutBirthday }: each group is
// { key, names, birthday, orders (newest first), accounts (distinct emails) },
// only those of two orders or more. `withoutBirthday`: orders that cannot be
// compared (placed before birthdays were asked for, or no name).
export function groupSamePerson(orders) {
  const byKey = new Map()
  let withoutBirthday = 0

  for (const order of orders || []) {
    const nameKey = nameKeyOf(order.customerName)
    const birthday = cleanBirthday(order.customerBirthday)
    if (!nameKey || !birthday) {
      withoutBirthday += 1
      continue
    }
    const key = `${nameKey}|${birthday}`
    if (!byKey.has(key)) byKey.set(key, { key, birthday, orders: [] })
    byKey.get(key).orders.push(order)
  }

  const groups = [...byKey.values()]
    .filter((group) => group.orders.length > 1)
    .map((group) => {
      const orders = [...group.orders].sort((a, b) => createdTime(b) - createdTime(a))
      return {
        ...group,
        orders,
        names: [...new Set(orders.map((order) => String(order.customerName || '').trim()).filter(Boolean))],
        accounts: [...new Set(orders.map(accountOf).filter(Boolean))],
        latest: createdTime(orders[0])
      }
    })
    // several accounts first (一人一帳號), then the bigger groups, then the newest
    .sort((a, b) =>
      (b.accounts.length > 1) - (a.accounts.length > 1) ||
      b.orders.length - a.orders.length ||
      b.latest - a.latest
    )

  return { groups, withoutBirthday }
}

// the words a group is found by in the page's search box
export function groupSearchText(group) {
  return [
    ...group.names,
    group.birthday,
    ...group.accounts,
    ...group.orders.flatMap((order) => [order.id, order.customerPhone, order.school, order.class])
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}
