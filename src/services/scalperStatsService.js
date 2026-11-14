import { doc, onSnapshot } from 'firebase/firestore'
import { db } from 'src/boot/firebase'
import { parseDate } from 'src/utils/datetime'

// 抓到的黃牛票 for everyone (/scalpers): settings/scalperStats, the count of
// the 黃牛紀錄 page (caughtTickets in src/utils/scalperNotices.js) without
// what it is counted from. Public, and written only by
// functions/lib/scalperStats.js: when a record changes where it counts, and
// every 15 minutes for the orders' own changes.
//   tickets    every ticket caught (疑似黃牛 and 確認黃牛)
//   confirmed  those on a 確認黃牛 record
//   invalid    those whose order was made invalid or was cancelled
//   updatedAt  when a number last changed

const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0)

// onChange gets the numbers, or null while none were ever published
export function watchScalperStats(onChange, onError) {
  return onSnapshot(
    doc(db, 'settings', 'scalperStats'),
    (snapshot) => {
      if (!snapshot.exists()) return onChange(null)
      const data = snapshot.data({ serverTimestamps: 'estimate' })
      onChange({
        tickets: count(data.tickets),
        confirmed: count(data.confirmed),
        invalid: count(data.invalid),
        updatedAt: parseDate(data.updatedAt)
      })
    },
    onError
  )
}
