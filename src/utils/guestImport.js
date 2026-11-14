// 匯入表單回覆: reads the replies of a 公關票 form (a Google Form's
// responses, downloaded from its sheet as .xlsx) into the rows
// importGuestSignups takes (functions/lib/guests.js). Columns are found by
// their headers, so another form asking much the same works too; only name
// and email are needed. Pure, so tests/guestImport.test.js runs it with node.
import { parseExportTime } from './salesImport.js'

const EMAIL_PATTERN = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/

// Each field and the headers it is read from, in the order they claim a
// column: a column goes to the first field it matches
const FIELDS = [
  ['respondedAt', /時間戳記|timestamp/i],
  ['email', /電子郵件|郵件地址|e-?mail|信箱/i],
  ['name', /姓名|名字|^name$/i],
  ['phone', /電話|手機|phone|mobile/i],
  ['cohort', /屆/],
  ['attending', /會來|出席|參加|attend|是否/i],
  ['note', /備註|留言|note/i]
]

// what each field is called on the page
export const FIELD_LABELS = {
  name: '姓名',
  email: 'Email',
  phone: '電話',
  cohort: '屆數',
  attending: '是否出席',
  respondedAt: '填答時間',
  note: '備註'
}

const text = (value) => String(value ?? '').trim()

// "是" / "會" / "要參加" → true, "否" / "不會" → false, anything else (an
// empty cell, "不確定" aside) → null: left for the review
export function attendingOf(value) {
  if (typeof value === 'boolean') return value
  const answer = text(value).toLowerCase()
  if (!answer || /^不確定|^還不確定|^未定/.test(answer)) return null
  if (/^(否|不|沒|no\b|n$)/.test(answer)) return false
  if (/^(是|會|要|有|參加|出席|yes\b|y$|ok)/.test(answer)) return true
  return null
}

// A phone as typed; a number cell lost its leading 0 (952962688)
export function phoneOf(value) {
  if (typeof value === 'number') {
    const digits = String(Math.round(value))
    return digits.length === 9 && digits.startsWith('9') ? `0${digits}` : digits
  }
  return text(value).slice(0, 20)
}

// "77", "77上": a trailing 屆 goes, since the page says 屆數 itself
export const cohortOf = (value) => text(value).replace(/\s*屆$/, '').slice(0, 10)

// { field: column index } from a header row, and which header each came from
function columnsOf(header) {
  const names = header.map(text)
  const columns = {}
  const headers = {}
  const taken = new Set()
  for (const [field, pattern] of FIELDS) {
    const index = names.findIndex((name, i) => name && !taken.has(i) && pattern.test(name))
    if (index < 0) continue
    columns[field] = index
    headers[field] = names[index]
    taken.add(index)
  }
  return { columns, headers }
}

// sheets: [{ name, rows: [[cell values]] }] (sheetsOf in salesImport.js),
// header first. The first sheet with a name and an email column is read.
// Returns { sheetName, headers, rows, skipped }: rows as importGuestSignups
// takes them, each with `line` (its row in the sheet); skipped rows as
// { line, name, reason }. Or { error }.
export function readGuestReplies(sheets) {
  let sheet = null
  let found = null
  for (const candidate of sheets) {
    const result = columnsOf(candidate.rows[0] || [])
    if ('name' in result.columns && 'email' in result.columns) {
      sheet = candidate
      found = result
      break
    }
  }
  if (!sheet) {
    const anyEmail = sheets.some((candidate) => 'email' in columnsOf(candidate.rows[0] || []).columns)
    return {
      error: anyEmail
        ? '找不到姓名欄位，請確認第一列是表單的題目'
        : '找不到 Email 欄位：表單要收集填答者的 Email 才能寄公關票，請確認第一列是表單的題目'
    }
  }

  const { columns, headers } = found
  const cell = (row, field) => (field in columns ? row[columns[field]] : '')
  const rows = []
  const skipped = []

  sheet.rows.slice(1).forEach((row, i) => {
    const line = i + 2
    if (!row || row.every((value) => text(value) === '')) return
    const name = text(cell(row, 'name')).slice(0, 50)
    const email = text(cell(row, 'email')).toLowerCase()
    let reason = ''
    if (!email) reason = '沒有 Email'
    else if (!EMAIL_PATTERN.test(email) || email.length > 254) reason = 'Email 格式不正確'
    else if (!name) reason = '沒有姓名'
    if (reason) {
      skipped.push({ line, name, email, reason })
      return
    }
    rows.push({
      line,
      name,
      email,
      phone: phoneOf(cell(row, 'phone')),
      cohort: cohortOf(cell(row, 'cohort')),
      note: text(cell(row, 'note')).slice(0, 100),
      attending: 'attending' in columns ? attendingOf(cell(row, 'attending')) : null,
      respondedAt: 'respondedAt' in columns ? parseExportTime(cell(row, 'respondedAt')) : null
    })
  })

  return { sheetName: sheet.name, headers, rows, skipped }
}
