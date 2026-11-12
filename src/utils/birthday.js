// 生日 at checkout, 民國年/月/日 (095/08/17). createOrder checks it again and,
// with the buyer's name, tells one person's accounts apart (一人一帳號:
// functions/lib/orderValidation.js cleanBirthday, nameKeyOf, sharesPersonWithOtherAccount).

// "YYYYMMDD" today in Taiwan
function taiwanDateKey(now) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(now)
    .replace(/-/g, '')
}

// The birthday as yyy/mm/dd, or '' when it is not a real date from 民國 1 年
// to today in Taiwan; 95/8/17 and 0950817 are taken too. Keep in sync with
// functions/lib/orderValidation.js
export function cleanBirthday(value, now = new Date()) {
  const text = String(value ?? '').normalize('NFKC').trim()
  const match = /^(\d{1,3})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(text) || /^(\d{3})(\d{2})(\d{2})$/.exec(text)
  if (!match) return ''

  const [year, month, day] = match.slice(1).map(Number)
  if (year < 1 || month < 1 || month > 12 || day < 1) return ''
  // 2/30 and the like roll over into the next month
  const date = new Date(Date.UTC(year + 1911, month - 1, day))
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return ''
  if ((year + 1911) * 10000 + month * 100 + day > Number(taiwanDateKey(now))) return ''

  return `${String(year).padStart(3, '0')}/${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`
}

// A buyer's name as compared between orders: its letters and digits only.
// Keep in sync with functions/lib/orderValidation.js
export function nameKeyOf(name) {
  return String(name ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

// The field's text as the buyer types: a phone's number pad has no slash, so
// digits typed alone get theirs after the year and the month (0950817 →
// 095/08/17). A part ended with a slash the buyer typed is padded (95/ →
// 095/, 095/8/ → 095/08/). A slash is only added in front of a digit, so
// deleting backwards never puts one back.
export function formatBirthdayInput(value) {
  const text = String(value ?? '').normalize('NFKC').replace(/[.-]/g, '/').replace(/[^\d/]/g, '')
  const parts = text.split('/')
  const slashes = parts.length - 1
  let [year, month = '', day = ''] = parts
  if (!year) return ''

  // digits past a part's length belong to the next one
  if (year.length > 3) {
    month = year.slice(3) + month
    year = year.slice(0, 3)
  } else if (slashes >= 1) {
    year = year.padStart(3, '0')
  }
  if (month.length > 2) {
    day = month.slice(2) + day
    month = month.slice(0, 2)
  } else if (slashes >= 2 && month) {
    month = month.padStart(2, '0')
  }
  day = day.slice(0, 2)

  return year + (month || slashes >= 1 ? `/${month}` : '') + (day || (slashes >= 2 && month) ? `/${day}` : '')
}
