import test from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { attendingOf, cohortOf, phoneOf, readGuestReplies } from '../src/utils/guestImport.js'
import { sheetsOf } from '../src/utils/salesImport.js'

const at = (iso) => new Date(iso).getTime()

// a workbook written and read back the way the browser does
async function roundTrip(fill) {
  const workbook = new ExcelJS.Workbook()
  fill(workbook)
  const back = new ExcelJS.Workbook()
  await back.xlsx.load(await workbook.xlsx.writeBuffer())
  return sheetsOf(back)
}

// as a Google Form's sheet downloads: its timestamps are date cells holding
// the wall-clock (Taiwan) time
const FORM_HEADER = ['時間戳記', '電子郵件地址', '姓名', '屆數', '電話', '是否會來本次建中舞會']
const wallClock = (iso) => new Date(`${iso}Z`)

test("a Google Form's replies, with every column it asks", async () => {
  const sheets = await roundTrip((workbook) => {
    const sheet = workbook.addWorksheet('表單回覆 1')
    sheet.addRow(FORM_HEADER)
    sheet.addRow([wallClock('2026-11-14T05:03:48.529'), ' Alumni@Example.com ', ' 王大明 ', 77, '0912345678', '是'])
    sheet.addRow([wallClock('2026-11-14T07:56:16'), 'b@example.com', '陳小華', '77上', 912000111, '否'])
  })

  const result = readGuestReplies(sheets)
  assert.equal(result.sheetName, '表單回覆 1')
  assert.deepEqual(result.headers, {
    respondedAt: '時間戳記',
    email: '電子郵件地址',
    name: '姓名',
    cohort: '屆數',
    phone: '電話',
    attending: '是否會來本次建中舞會'
  })
  assert.deepEqual(result.skipped, [])
  assert.deepEqual(result.rows, [
    {
      line: 2,
      name: '王大明',
      email: 'alumni@example.com',
      phone: '0912345678',
      cohort: '77',
      note: '',
      attending: true,
      respondedAt: at('2026-11-14T05:03:48.529+08:00')
    },
    {
      line: 3,
      name: '陳小華',
      email: 'b@example.com',
      // a number cell lost the leading 0
      phone: '0912000111',
      cohort: '77上',
      note: '',
      attending: false,
      respondedAt: at('2026-11-14T07:56:16+08:00')
    }
  ])
})

test('rows without a name or a usable email are skipped with the reason; blank rows are ignored', async () => {
  const sheets = await roundTrip((workbook) => {
    const sheet = workbook.addWorksheet('表單回覆 1')
    sheet.addRow(FORM_HEADER)
    // a row of nothing but spaces (an all-empty one is not even written)
    sheet.addRow([' ', ' ', '', '', '', ''])
    sheet.addRow([wallClock('2026-11-14T05:00:00'), '', '沒信箱', 79, '', '是'])
    sheet.addRow([wallClock('2026-11-14T05:00:00'), 'not-an-email', '打錯字', 79, '', '是'])
    sheet.addRow([wallClock('2026-11-14T05:00:00'), 'c@example.com', '', 79, '', '是'])
    sheet.addRow([wallClock('2026-11-14T05:00:00'), 'd@example.com', '林小美', 79, '', '是'])
  })

  const result = readGuestReplies(sheets)
  assert.deepEqual(result.rows.map((row) => [row.line, row.name]), [[6, '林小美']])
  assert.deepEqual(result.skipped, [
    { line: 3, name: '沒信箱', email: '', reason: '沒有 Email' },
    { line: 4, name: '打錯字', email: 'not-an-email', reason: 'Email 格式不正確' },
    { line: 5, name: '', email: 'c@example.com', reason: '沒有姓名' }
  ])
})

test('only name and email are needed; another sheet, column order and a 備註 are fine', async () => {
  const sheets = await roundTrip((workbook) => {
    workbook.addWorksheet('說明').addRow(['這份表單是給校友的'])
    const sheet = workbook.addWorksheet('回覆')
    sheet.addRow(['備註', 'Email', '名字'])
    sheet.addRow(['帶一位朋友', 'e@example.com', '張三'])
  })

  const result = readGuestReplies(sheets)
  assert.equal(result.sheetName, '回覆')
  assert.deepEqual(result.rows, [
    { line: 2, name: '張三', email: 'e@example.com', phone: '', cohort: '', note: '帶一位朋友', attending: null, respondedAt: null }
  ])
})

test('a sheet without an email or name column says what is missing', async () => {
  const noEmail = await roundTrip((workbook) => workbook.addWorksheet('表單回覆 1').addRow(['時間戳記', '姓名', '電話']))
  assert.match(readGuestReplies(noEmail).error, /找不到 Email 欄位/)
  const noName = await roundTrip((workbook) => workbook.addWorksheet('表單回覆 1').addRow(['時間戳記', '電子郵件地址']))
  assert.match(readGuestReplies(noName).error, /找不到姓名欄位/)
  assert.ok(readGuestReplies([]).error)
})

test('answers, phones and 屆數 as people type them', () => {
  for (const yes of ['是', '會', '會參加', '要', 'Yes', 'y', true]) assert.equal(attendingOf(yes), true, String(yes))
  for (const no of ['否', '不會', '不參加', '沒辦法', 'No', 'n', false]) assert.equal(attendingOf(no), false, String(no))
  for (const unknown of ['', null, '不確定', '還不確定', '看情況']) assert.equal(attendingOf(unknown), null, String(unknown))

  assert.equal(phoneOf(912345678), '0912345678')
  assert.equal(phoneOf(' 0912-345-678 '), '0912-345-678')
  assert.equal(phoneOf(''), '')

  assert.equal(cohortOf(77), '77')
  assert.equal(cohortOf('77 屆'), '77')
  assert.equal(cohortOf('77上'), '77上')
})

test('the review lists imported replies by 屆數, as people write them', async () => {
  const { cohortGroupsOf, cohortLabel } = await import('../src/data/guests.js')
  const reply = (name, cohort) => ({ name, cohort, imported: true })
  const groups = cohortGroupsOf([
    reply('甲', '79'), reply('乙', '77上'), reply('丙', '9'), reply('丁', ''), reply('戊', '77'),
    { name: '己', note: '熱舞社' }, reply('庚', '校友會'), reply('辛', '79'), reply('壬', '100')
  ])
  assert.deepEqual(groups.map((group) => [group.label, group.items.map((item) => item.name).join('')]), [
    ['9 屆', '丙'], ['77 屆', '戊'], ['77上', '乙'], ['79 屆', '甲辛'], ['100 屆', '壬'],
    ['校友會', '庚'], ['未填屆數', '丁'], ['登記連結的報名', '己']
  ])
  assert.equal(new Set(groups.map((group) => group.key)).size, groups.length)
  assert.equal(cohortLabel(' 77 '), '77 屆')
  assert.deepEqual(cohortGroupsOf([]), [])
})
