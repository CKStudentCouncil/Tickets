// The frontend and the functions each keep a copy of a few constants and of
// the Taiwan-time parser; these tests fail if the copies drift apart.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { SITE_URL, SHOP_OPEN_AT, SCHOOL_CODES, CAMPUS_SCHOOLS, HOME_SCHOOL, SCHOOL_ACCOUNT_DOMAIN, STUDENT_ACCOUNT_PREFIX, STUDENT_ACCOUNT_PREFIXES, STUDENT_ID_PATTERN, ELIGIBLE_IDENTITIES, BUYER_TYPES, MAX_SELLER_TICKETS, MAX_GUEST_TICKETS, MAX_OFFICER_QUOTA, MAX_INVITE_NOTE, MAX_SIGNUP_TITLE, MAX_SIGNUP_NOTE, MAX_SIGNUP_IMPORT_ROWS, STREET_SCHOOL, guestRelationText } from '../../lib/constants.js'
import { MAX_TICKETS_PER_ORDER } from '../../lib/orderValidation.js'
import { LINK_ID_PATTERN, newInviteId, sanitizeQuantity } from '../../lib/guests.js'
import { parseTaipeiDateTime } from '../../lib/time.js'
import { generateOrderNotificationHTML } from '../../templates/notification.js'

const srcFile = (path) => new URL(`../../../src/${path}`, import.meta.url)

test('birthdays and names are read alike at checkout and by createOrder (src/utils/birthday.js)', async () => {
  const page = await import(srcFile('utils/birthday.js'))
  const server = await import('../../lib/orderValidation.js')
  const now = new Date('2026-11-11T12:00:00+08:00')
  for (const value of ['095/08/17', '95/8/17', '0950817', '95-8-17', '０９５／０８／１７', '097/02/29', '098/02/29', '115/11/11', '115/11/12', '2006/08/17', '095/13/01', '', null, 'abc']) {
    assert.equal(page.cleanBirthday(value, now), server.cleanBirthday(value, now), String(value))
  }
  for (const name of [' 王 小明 ', '王小明.', 'Ｊｏｈｎ　Ｓｍｉｔｈ', 'John-Smith', '．．', '']) {
    assert.equal(page.nameKeyOf(name), server.nameKeyOf(name), name)
  }
})

test('SITE_URL and the default opening time match src/config/app.js', async () => {
  const app = await import(srcFile('config/app.js'))
  assert.equal(app.SITE_URL, SITE_URL)
  assert.equal(app.SHOP_OPEN_AT.getTime(), SHOP_OPEN_AT.getTime())
})

test('the analytics page and the archive derive grades and sale rows alike', async () => {
  const analytics = await import(srcFile('utils/salesAnalytics.js'))
  const salesImport = await import(srcFile('utils/salesImport.js'))
  const archive = await import('../../lib/salesArchive.js')
  for (const className of ['329', '329/三數', '１０５', '205班', '三數', '高二', '', '數資', '4012']) {
    assert.equal(analytics.gradeOf('建國中學', className), archive.gradeOf('建國中學', className), className)
  }
  const order = {
    createdAt: '2025-11-05T04:03:00.000Z', finalTotal: 1800, paid: true, delivered: false, school: '建國中學', class: '205',
    items: [{ ticketTypeId: 'open', name: '一階票', price: 900, quantity: 2 }]
  }
  assert.deepEqual(salesImport.compactRowOf({ ...order, at: Date.parse(order.createdAt) }), archive.saleRowOf(order))
})

test('檢舉黃牛 is checked with the limits, platforms and link rule of its page', async () => {
  const page = await import(srcFile('data/scalperTips.js'))
  const pageUtils = await import(srcFile('utils/scalperTips.js'))
  const server = await import('../../lib/scalperTips.js')
  assert.deepEqual(page.TIP_PLATFORMS, server.TIP_PLATFORMS)
  assert.deepEqual(page.TIP_LIMITS, server.TIP_LIMITS)
  assert.equal(page.MAX_TIP_PHOTO_BYTES, server.MAX_TIP_PHOTO_BYTES)
  assert.equal(page.MAX_TIPS_PER_DAY, server.MAX_TIPS_PER_DAY)
  assert.equal(page.TIP_FOLDER_NAME, server.TIP_FOLDER_NAME)
  const reports = await import('../../lib/scalperReports.js')
  assert.equal(page.MAX_REPORT_PHOTOS, reports.MAX_REPORT_PHOTOS)
  assert.equal(page.MAX_REPORT_PHOTO_BYTES, reports.MAX_REPORT_PHOTO_BYTES)
  assert.equal(page.REPORT_FOLDER_NAME, reports.REPORT_FOLDER_NAME)
  assert.equal(page.ORDER_ID_PATTERN.source, server.ORDER_ID_PATTERN.source)
  for (const link of ['https://www.instagram.com/p/1/', 'dcard.tw/f/ck', 'HTTP://A.TW', 'javascript:alert(1)', 'localhost:3000', 'https://u:p@a.tw', '中文', '']) {
    assert.equal(pageUtils.cleanLink(link), server.cleanLink(link), link)
  }
})

test('the party survey checks answers with the limits of its page, and takes its default questions', async () => {
  const { LIMITS: page, defaultSections } = await import(srcFile('data/partySurveyQuestions.js'))
  const { LIMITS: server, cleanAnswers } = await import('../../lib/partySurvey.js')
  assert.equal(page.other, server.other)
  assert.equal(page.text, server.text)
  // a sheet the page could send for the default questions passes
  const answers = Object.fromEntries(defaultSections().flatMap((section) => section.questions).map((question) => [
    question.id,
    question.type === 'scale' ? Object.fromEntries(question.rows.map((row) => [row.id, 5]))
      : question.type === 'multiple' ? [question.options[0]]
        : question.type === 'text' ? '好' : question.options[0]
  ]))
  assert.deepEqual(cleanAnswers(defaultSections(), answers), answers)
})

test('the purge confirmation phrase matches src/config/app.js', async () => {
  const app = await import(srcFile('config/app.js'))
  const { PURGE_CONFIRM_PHRASE } = await import('../../lib/orderPurge.js')
  assert.equal(app.PURGE_CONFIRM_PHRASE, PURGE_CONFIRM_PHRASE)
})

test('school lists match src/data/schools.js', async () => {
  const schools = await import(srcFile('data/schools.js'))
  assert.deepEqual(schools.SCHOOL_CODES, SCHOOL_CODES)
  assert.deepEqual(schools.CAMPUS_SCHOOLS, [...CAMPUS_SCHOOLS])
  assert.equal(schools.HOME_SCHOOL, HOME_SCHOOL)
  assert.equal(schools.SCHOOL_ACCOUNT_DOMAIN, SCHOOL_ACCOUNT_DOMAIN)
})

test('student card IDs and their school accounts match src/data/schools.js', async () => {
  const schools = await import(srcFile('data/schools.js'))
  const cards = await import('../../lib/studentCards.js')
  assert.equal(schools.STUDENT_ACCOUNT_PREFIX, STUDENT_ACCOUNT_PREFIX)
  assert.equal(String(schools.STUDENT_ID_PATTERN), String(STUDENT_ID_PATTERN))
  const [min, max] = schools.STUDENT_ID_LENGTH
  assert.ok(STUDENT_ID_PATTERN.test('1'.repeat(min)) && !STUDENT_ID_PATTERN.test('1'.repeat(min - 1)))
  assert.ok(STUDENT_ID_PATTERN.test('1'.repeat(max)) && !STUDENT_ID_PATTERN.test('1'.repeat(max + 1)))
  for (const id of ['1130524', ' 113 0524 ', '１１３０５２４', '12345', '123456789', 'B1234567', '', null]) {
    assert.equal(schools.studentAccountEmail(id), typeof id === 'string' ? cards.studentAccountEmail(id) : '', String(id))
  }
  assert.deepEqual(schools.STUDENT_ACCOUNT_PREFIXES, STUDENT_ACCOUNT_PREFIXES)
  assert.deepEqual(cards.STUDENT_ACCOUNT_SCHOOLS, schools.STUDENT_ACCOUNT_SCHOOLS)
  for (const school of cards.STUDENT_ACCOUNT_SCHOOLS) {
    const email = cards.studentAccountEmail('11312345', school)
    assert.equal(schools.studentAccountEmail('11312345', school), email, school)
    assert.deepEqual(schools.accountStudent(email), { school, studentId: '11312345' }, school)
  }
  // a card matches an order on the pickup screen exactly when the server collects it
  const { cardMatches } = await import(srcFile('utils/pickupChecks.js'))
  const emails = ['ck1130524@gl.ck.tp.edu.tw', ' D1130524@GAPPS.FG.TP.EDU.TW ', '1130524@cmgsh.tp.edu.tw', '1130524@gl.ck.tp.edu.tw', 'ck1130524@cmgsh.tp.edu.tw', '1130524@gmail.com', '', undefined]
  for (const customerEmail of emails) {
    for (const id of ['1130524', '1130525', '', 'ck1130524']) {
      assert.equal(cardMatches({ customerEmail }, id), cards.cardMatchesEmail(customerEmail, id), `${customerEmail} ${id}`)
    }
  }
})

test('isEduAccount matches src/data/schools.js', async () => {
  const schools = await import(srcFile('data/schools.js'))
  const { isEduAccount } = await import('../../lib/orderValidation.js')
  for (const email of ['a@gl.ck.tp.edu.tw', 'A@EDU.TW', 'a@fakeedu.tw', 'a@edu.tw.evil.com', 'a@-x.edu.tw', 'a@gmail.com', '']) {
    assert.equal(schools.isEduAccount(email), isEduAccount(email), email)
  }
})

test('ELIGIBLE_IDENTITIES match src/data/ticketTypes.js (PARTY-27)', async () => {
  const frontend = await import(srcFile('data/ticketTypes.js'))
  assert.deepEqual(frontend.ELIGIBLE_IDENTITIES, ELIGIBLE_IDENTITIES)
  assert.deepEqual(frontend.BUYER_TYPES, BUYER_TYPES)
})

test('the seller registration limit matches src/data/sellerGuide.js', async () => {
  const guide = await import(srcFile('data/sellerGuide.js'))
  assert.equal(guide.MAX_SELLER_TICKETS, MAX_SELLER_TICKETS)
})

test('路宣 sales use the school and per-sale cap of src/data', async () => {
  const schools = await import(srcFile('data/schools.js'))
  const street = await import(srcFile('data/streetSales.js'))
  assert.equal(schools.STREET_SCHOOL, STREET_SCHOOL)
  // not a school a checkout may choose
  assert.ok(!Object.hasOwn(SCHOOL_CODES, STREET_SCHOOL))
  assert.equal(street.MAX_STREET_TICKETS, MAX_TICKETS_PER_ORDER)
})

test('公關票 limits and relation text match src/data/guests.js', async () => {
  const guests = await import(srcFile('data/guests.js'))
  assert.equal(guests.MAX_GUEST_TICKETS, MAX_GUEST_TICKETS)
  assert.equal(guests.MAX_OFFICER_QUOTA, MAX_OFFICER_QUOTA)
  assert.equal(guests.MAX_INVITE_NOTE, MAX_INVITE_NOTE)
  assert.equal(guests.MAX_SIGNUP_TITLE, MAX_SIGNUP_TITLE)
  assert.equal(guests.MAX_SIGNUP_NOTE, MAX_SIGNUP_NOTE)
  assert.equal(guests.MAX_SIGNUP_IMPORT_ROWS, MAX_SIGNUP_IMPORT_ROWS)
  // the pages check a link's id, and a form's ticket count, as the functions do
  assert.equal(guests.LINK_ID_PATTERN.source, LINK_ID_PATTERN.source)
  assert.match(newInviteId(), guests.LINK_ID_PATTERN)
  for (const quantity of [-1, 0, 1, MAX_GUEST_TICKETS, MAX_GUEST_TICKETS + 1, 1.5]) {
    let accepted = true
    try {
      sanitizeQuantity({ quantity })
    } catch {
      accepted = false
    }
    assert.equal(guests.validTicketQuantity(quantity), accepted, String(quantity))
  }
  for (const guest of [
    { relation: 'alumni', relationDetail: '78 屆' },
    { relation: 'friend', relationDetail: ' 王小明 ' },
    { relation: 'alumni' },
    { relation: 'friend', relationDetail: '' },
    {},
    null
  ]) {
    assert.equal(guests.guestRelationText(guest), guestRelationText(guest), JSON.stringify(guest))
  }
})

test('client and server parse admin datetimes identically', async () => {
  const { parseDate, toStoredDateTime, toDateTimeInput } = await import(srcFile('utils/datetime.js'))
  for (const value of ['2026-11-05T12:00', '2026-11-05T12:00:00', '2026-11-05T12:00:00+08:00', '2026-11-05T04:00:00Z']) {
    assert.equal(parseDate(value).getTime(), parseTaipeiDateTime(value).getTime(), value)
  }
  assert.equal(toStoredDateTime('2026-11-05T12:00'), '2026-11-05T12:00:00+08:00')
  assert.equal(toDateTimeInput('2026-11-05T12:00:00+08:00'), '2026-11-05T12:00')
  assert.equal(toDateTimeInput('2026-11-05T04:00:00Z'), '2026-11-05T12:00')
})

test('notification email links to this site only', () => {
  const html = generateOrderNotificationHTML({ type: 'custom', message: 'hi' })
  assert.doesNotMatch(html, /souvenir\.cksc\.tw/)
  assert.match(html, new RegExp(`${SITE_URL.replace(/\./g, '\\.')}/survey`))
})

test('submitSurvey takes exactly the options and rating questions of the survey page', async () => {
  const page = await import(srcFile('data/surveyQuestions.js'))
  const server = await import('../../lib/survey.js')
  for (const name of ['IDENTITY_OPTIONS', 'CHANNEL_OPTIONS', 'DEVICE_OPTIONS', 'ISSUE_COUNT_OPTIONS', 'ISSUE_TYPE_OPTIONS']) {
    assert.deepEqual(server[name], page[name], name)
  }
  const pageScores = page.SCALE_SECTIONS.flatMap((section) => section.questions.map((q) => q.id))
  assert.deepEqual([...server.SCORE_IDS].sort(), [...pageScores].sort())
})

test('報帳 limits and 科目 match src/data/reimbursements.js', async () => {
  const page = await import(srcFile('data/reimbursements.js'))
  const server = await import('../../lib/reimbursements.js')
  for (const name of ['MAX_REIMBURSER_NAME', 'MAX_REIMBURSEMENT_AMOUNT', 'MAX_REIMBURSEMENT_NOTE', 'MAX_INVOICE_FILES', 'MAX_INVOICE_BYTES', 'REIMBURSEMENT_CATEGORIES']) {
    assert.deepEqual(page[name], server[name], name)
  }
})

test('取消訂單 reasons, limits and notice counting match src/data/cancellations.js', async () => {
  const page = await import(srcFile('data/cancellations.js'))
  const pageUtils = await import(srcFile('utils/cancellations.js'))
  const server = await import('../../lib/orderCancel.js')
  for (const name of ['CANCEL_REASONS', 'NOTE_REQUIRED_REASONS', 'PAYMENT_NOTICES_TO_CANCEL', 'PICKUP_NOTICES_TO_CANCEL', 'MAX_CANCEL_ORDERS', 'MAX_CANCEL_NOTE', 'NOTICE_TYPES_COUNTED']) {
    assert.deepEqual(page[name], server[name], name)
  }
  for (const notices of [undefined, {}, { a: { type: 'both' }, b: { type: 'pickup' }, c: { type: 'payment' }, d: { type: 'custom' }, e: null }]) {
    assert.deepEqual(pageUtils.noticeCountsOf({ notices }), server.noticeCountsOf({ notices }))
  }
  // the page offers an order for a reason exactly when the server takes it
  const cases = [
    {}, { paid: true }, { delivered: true }, { complimentary: true, paid: true }, { streetSale: true },
    { notices: { a: { type: 'payment' } } }, { paid: true, notices: { a: { type: 'payment' } } },
    { notices: { a: { type: 'pickup' }, b: { type: 'both' } } },
    { paid: true, notices: { a: { type: 'pickup' }, b: { type: 'both' }, c: { type: 'pickup' } } }
  ]
  for (const fields of cases) {
    for (const reason of Object.keys(server.CANCEL_REASONS)) {
      const order = { finalTotal: 900, ...fields }
      const pageOk = !pageUtils.cancelBlockOf(order) && !pageUtils.reasonBlockOf(order, reason)
      let serverOk = true
      try { server.checkCancellation(order, { reason, refund: 'full' }) } catch { serverOk = false }
      assert.equal(pageOk, serverOk, `${reason} ${JSON.stringify(fields)}`)
    }
  }
})

test('the order page and updateOrderDelivery agree on which orders need the student card and how else to check', async () => {
  const page = await import(srcFile('utils/buyerIdentity.js'))
  const pickup = await import(srcFile('data/pickup.js'))
  const { requiresStudentCard, ticketTypeMap } = await import('../../lib/studentCards.js')
  const { ID_CHECK_METHODS, ID_NOTE_MAX, LOOK_CHECK_METHODS } = await import('../../lib/orderActions.js')
  assert.deepEqual(pickup.ID_CHECK_METHODS.map((method) => method.value), [...ID_CHECK_METHODS])
  assert.deepEqual(pickup.LOOK_CHECK_METHODS.map((method) => method.value), [...LOOK_CHECK_METHODS])
  assert.equal(pickup.ID_NOTE_MAX, ID_NOTE_MAX)

  const types = [
    { id: 'early', name: '早鳥票', eligibleBuyerIdentity: 'campus_students' },
    { id: 'open', name: '一階票', eligibleBuyerIdentity: 'all' }
  ]
  const campus = { school: '建國中學', customerEmail: 'ck1130524@gl.ck.tp.edu.tw' }
  const orders = [
    { ...campus, items: [{ ticketTypeId: 'early', quantity: 1 }] },
    { ...campus, items: [{ ticketTypeId: 'open', quantity: 1 }] },
    { ...campus, items: [{ ticketTypeId: 'open' }, { id: 'early' }] },
    { ...campus, items: [{ ticketTypeId: 'removed' }] },
    { school: '北一女中', customerEmail: 'x@gl.fg.tp.edu.tw', items: [{ ticketTypeId: 'removed' }] },
    { ...campus, complimentary: true, items: [{ ticketTypeId: 'early' }] },
    { ...campus, streetSale: true, items: [{ ticketTypeId: 'removed' }] },
    { ...campus }
  ]
  const expected = [true, false, true, true, false, false, false, false]
  orders.forEach((order, index) => {
    assert.equal(page.requiresStudentCard(order, types), expected[index], `page ${index}`)
    assert.equal(requiresStudentCard(order, ticketTypeMap({ types })), expected[index], `server ${index}`)
  })
})

test('the login page takes the emails that sendLoginCode takes', async () => {
  const schools = await import(srcFile('data/schools.js'))
  const { LOGIN_CODE_DOMAINS, cleanLoginEmail } = await import('../../lib/loginCodes.js')
  assert.deepEqual([...schools.LOGIN_CODE_DOMAINS].sort(), [...LOGIN_CODE_DOMAINS].sort())
  const emails = [
    '11412345@gs.hs.ntnu.edu.tw', 'ck11300123@GL.CK.TP.EDU.TW', ' teacher.wang@gl.ck.tp.edu.tw ', 'a@gs.hs.ntnu.edu.tw',
    's1@mail.other.edu.tw', 'a@gmail.com', 'a@x.gs.hs.ntnu.edu.tw', '@gs.hs.ntnu.edu.tw',
    // the part before the @ is checked the same way
    'ck11300123+a@gl.ck.tp.edu.tw', '_s123@gs.hs.ntnu.edu.tw', 's123_@gs.hs.ntnu.edu.tw', 'a b@gs.hs.ntnu.edu.tw',
    'a..b@gs.hs.ntnu.edu.tw', '.a@gs.hs.ntnu.edu.tw', 'a@b@gs.hs.ntnu.edu.tw', '學號@gs.hs.ntnu.edu.tw',
    `${'a'.repeat(64)}@gs.hs.ntnu.edu.tw`, `${'a'.repeat(65)}@gs.hs.ntnu.edu.tw`, '', null, undefined, {}
  ]
  for (const email of emails) {
    assert.equal(schools.isLoginCodeEmail(email), cleanLoginEmail(email) !== '', String(email))
  }
  assert.equal(emails.filter((email) => schools.isLoginCodeEmail(email)).length, 5)
  // the schools sent straight to the code sign-in are 友校
  for (const school of schools.CODE_LOGIN_SCHOOLS) assert.ok(schools.FRIEND_SCHOOLS.includes(school), school)
})

test('the login page reads codes as sendLoginCode makes them', async () => {
  const page = await import(srcFile('data/loginCode.js'))
  const { CODE_ALPHABET, CODE_LENGTH, cleanCode, newCode } = await import('../../lib/loginCodes.js')
  assert.equal(page.LOGIN_CODE_ALPHABET, CODE_ALPHABET)
  assert.equal(page.LOGIN_CODE_LENGTH, CODE_LENGTH)
  for (const code of [newCode(), 'ab23-cd45', ' AB23 CD45', 'AB23CD4O', 'AB23CD4', '']) {
    assert.equal(page.cleanLoginCode(code), cleanCode(code), code)
  }
})

test('排斥票種 are read alike by the storefront and createOrder', async () => {
  const front = await import(srcFile('data/ticketTypes.js'))
  const { getExcludedTypeIds } = await import('../../lib/orderValidation.js')
  for (const type of [
    { id: 'a', excludedTicketTypeIds: ['b', 'a', 'b', 'c'] },
    { id: 'a', excludedTicketTypeIds: 'b' },
    { id: 'a' },
    null
  ]) {
    assert.deepEqual(front.getExcludedTypeIds(type), getExcludedTypeIds(type))
  }
})

test('寄信給購票人: the dialog\'s kinds, limits and default subject are the server\'s', async () => {
  const page = await import(srcFile('data/buyerMessages.js'))
  const server = await import('../../lib/buyerMessages.js')
  assert.deepEqual(page.BUYER_MESSAGE_LIMITS, server.BUYER_MESSAGE_LIMITS)
  assert.deepEqual(Object.keys(page.BUYER_MESSAGE_KINDS), Object.keys(server.BUYER_MESSAGE_KINDS))
  for (const kind of Object.keys(server.BUYER_MESSAGE_KINDS)) {
    assert.equal(page.BUYER_MESSAGE_KINDS[kind].label, server.BUYER_MESSAGE_KINDS[kind].label, kind)
    assert.equal(page.defaultBuyerSubject('CKS202611050001', kind), server.defaultBuyerSubject('CKS202611050001', kind), kind)
  }
  assert.equal(page.MAX_GUEST_MESSAGE_ORDERS, server.MAX_GUEST_MESSAGE_ORDERS)
  assert.equal(page.defaultGuestSubject(), server.defaultGuestSubject())
})

test('黃牛票通知: the page gives the server\'s subject, and sends to the addresses it takes', async () => {
  const page = await import(srcFile('utils/scalperNotices.js'))
  const server = await import('../../lib/scalperNotices.js')
  const { SCALPER_NOTICE, SCALPER_NOTICE_STATUSES } = await import('../../lib/constants.js')
  assert.deepEqual(page.SCALPER_NOTICE, SCALPER_NOTICE)
  assert.deepEqual(page.SCALPER_NOTICE_STATUSES, SCALPER_NOTICE_STATUSES)
  for (const orderId of ['CKS202611050001', '']) {
    assert.equal(page.defaultScalperSubject(orderId), server.defaultScalperSubject(orderId), orderId)
  }
  for (const customerEmail of ['Seller@Example.com ', 'seller@example', 'no at sign', '', `${'x'.repeat(120)}@example.com`]) {
    assert.equal(page.noticeAddress({ customerEmail }), server.noticeAddressOf({ customerEmail }), customerEmail)
  }
})

test('抓到的黃牛票 is counted alike on the 黃牛紀錄 page and for everyone on /scalpers', async () => {
  const page = await import(srcFile('utils/scalperNotices.js'))
  const { cleanOrderId } = await import(srcFile('utils/scalperTips.js'))
  const server = await import('../../lib/scalperStats.js')
  for (const id of [' cks20261112aaaaaa ', 'ＣＫＳ２０２６１１１２ＡＡＡＡＡＡ', 'PR2026111200 01', '', null]) {
    assert.equal(server.cleanOrderId(id), cleanOrderId(id), String(id))
  }

  const record = (id, fields) => ({ id, orderId: '', serials: [], status: 'suspected', ...fields })
  const reports = [
    record('a', { orderId: 'CKS20261112AAAAAA' }),
    record('b', { orderId: 'cks20261112aaaaaa ', status: 'confirmed', serials: ['0124'] }),
    record('c', { orderId: 'CKS20261104BBBBBB', serials: ['803'] }),
    record('d', { orderId: 'CKS20261112CCCCCC', status: 'cleared', serials: ['0999'] }),
    record('e', { serials: ['803', '0901', '0902'], status: 'confirmed' }),
    record('f', { serials: ['0902', '0903'] }),
    record('g', { orderId: 'CKS20261101GONE00' }),
    record('h', { orderId: 'CKS20261101GONE11', serials: ['0124', '0950'] })
  ]
  const orders = new Map([
    ['CKS20261112AAAAAA', {
      id: 'CKS20261112AAAAAA',
      invalid: { via: 'scalper' },
      items: [{ id: 't1', name: '一售票', quantity: 2 }, { id: 't2', name: '二售票（學生）', quantity: 1 }],
      ticketSerials: [{ stack: 't1', name: '一售票', serials: ['0124', '0125'] }]
    }],
    ['CKS20261104BBBBBB', {
      id: 'CKS20261104BBBBBB',
      cancelled: true,
      items: [{ id: 't1', name: '一售票', quantity: 3 }],
      ticketSerials: [{ stack: 't1', name: '一售票', serials: ['803', '804', '805'] }]
    }],
    ['CKS20261112CCCCCC', { id: 'CKS20261112CCCCCC', items: [{ id: 't1', name: '一售票', quantity: 4 }] }]
  ])
  assert.deepEqual(server.caughtOrderIds(reports), page.caughtOrderIds(reports))
  assert.deepEqual(server.caughtTickets(reports, orders), page.caughtTickets(reports, orders))
  assert.deepEqual(server.caughtTickets(reports), page.caughtTickets(reports))
})

test('the pages wait for the same mail statuses as the queue, and clear the same 無效訂單通知 fields', async () => {
  const { EMAIL_STATUS_GROUPS } = await import(srcFile('utils/orderSearch.js'))
  const page = await import(srcFile('utils/invalidOrders.js'))
  const { MAIL_IN_FLIGHT } = await import('../../lib/mailQueueCore.js')
  const server = await import('../../lib/invalidOrders.js')
  assert.deepEqual([...EMAIL_STATUS_GROUPS.pending].sort(), [...MAIL_IN_FLIGHT].sort())
  assert.deepEqual(page.INVALID_NOTICE_FIELDS, server.INVALID_NOTICE_FIELDS)
})

// the site's PARTY_YEAR (src/services/partySurveyService.js) is EVENT_DATE's year
test('檢舉黃牛 is filed under the year the site counts as the party\'s', async () => {
  const app = await import(srcFile('config/app.js'))
  const { PARTY_YEAR } = await import('../../lib/constants.js')
  assert.equal(Number(app.EVENT_DATE.slice(0, 4)), PARTY_YEAR)
})

test('編輯購票資訊 edits the same fields on the order page and in updateOrderDetails', async () => {
  const page = await import(srcFile('utils/orderDetails.js'))
  const server = await import('../../lib/orderEdit.js')
  assert.deepEqual(page.ORDER_DETAIL_FIELDS, server.ORDER_DETAIL_FIELDS)
  assert.equal(page.ORDER_EDIT_NOTE_MAX, server.ORDER_EDIT_NOTE_MAX)
  for (const order of [{}, { complimentary: true }, { streetSale: true }, { customerName: '王', school: 3 }]) {
    assert.deepEqual(page.orderDetailsOf(order), server.orderDetailsOf(order))
    assert.equal(page.hasFixedSchool(order), server.hasFixedSchool(order))
  }
})

test('入場驗票: the door page and the lookup read ticket numbers alike', async () => {
  const serials = await import(srcFile('utils/ticketSerials.js'))
  const ocr = await import(srcFile('utils/ticketSerialOcr.js'))
  const page = await import(srcFile('utils/ticketEntries.js'))
  const server = await import('../../lib/ticketEntries.js')
  assert.equal(ocr.SERIAL_DIGITS, server.PRINTED_DIGITS)
  assert.equal(page.NO_STACK, server.NO_STACK)
  assert.equal(page.MAX_LOOKUP_SERIALS, server.MAX_LOOKUP_SERIALS)
  assert.equal(page.REASON_MAX, server.REASON_MAX)
  for (const value of ['0620', ' No. ０６２０ ', '#620', 'a-0124', '', '票號', '0620/1', null, '1'.repeat(13)]) {
    assert.equal(serials.cleanSerial(value), server.cleanSerial(value), String(value))
  }
  const { cleanOrderId } = await import(srcFile('utils/scalperTips.js'))
  for (const id of [' cks20261112aaaaaa ', 'ＣＫＳ２０２６１１１２ＡＡＡＡＡＡ', '', null]) {
    assert.equal(server.cleanOrderId(id), cleanOrderId(id), String(id))
  }
  // every status the lookup gives has its words on the page
  for (const status of ['ok', 'unregistered', 'entered', 'scalper', 'cancelled', 'invalid', 'unpaid']) {
    assert.ok(page.ENTRY_STATUS[status], status)
  }
})

test('入場驗票: the page\'s own copy of the tickets says what the lookup would', async () => {
  const page = await import(srcFile('utils/ticketEntries.js'))
  const server = await import('../../lib/ticketEntries.js')
  for (const serial of ['0620', '620', '0000', '00620', 'A-0124', '1101']) {
    assert.equal(page.numberOf(serial), server.numberOf(serial), serial)
    assert.equal(page.entryId('type/1', serial), server.entryId('type/1', serial), serial)
  }

  const reports = [
    { orderId: ' cks20261104aaaaaa', serials: [], status: 'suspected' },
    { orderId: 'CKS20261112BBBBBB', serials: ['0620', ' no. 700 '], status: 'confirmed' },
    { orderId: '', serials: ['0800', 800, null], status: 'suspected' },
    { orderId: 'CKS20261104AAAAAA', serials: ['0900'], status: 'cleared' }
  ]
  const tickets = [
    { orderId: 'CKS20261104AAAAAA', serial: '0620' },
    { orderId: 'CKS20261112BBBBBB', serial: '620' },
    { orderId: 'CKS20261113CCCCCC', serial: '0700' },
    { orderId: 'CKS20261113CCCCCC', serial: '0800' },
    { orderId: null, serial: '0620' },
    { orderId: null, serial: '0900' }
  ]
  for (const missing of [new Set(), new Set(['CKS20261112BBBBBB'])]) {
    for (const ticket of tickets) {
      for (const list of [reports, reports.slice(1), reports.slice(2), []]) {
        assert.equal(page.scalperStatusOf(ticket, list, missing), server.scalperStatusOf(ticket, list, missing), JSON.stringify([ticket, list.length, [...missing]]))
      }
    }
  }

  const flags = [false, true]
  for (const scalper of [null, 'suspected']) {
    for (const cancelled of flags) {
      for (const invalid of flags) {
        for (const entry of [null, { active: true }, { active: false }]) {
          for (const order of [null, { paid: true }, { paid: false }, {}]) {
            const ticket = { scalper, cancelled, invalid, entry, order }
            assert.equal(page.ticketStatus(ticket), server.ticketStatus(ticket), JSON.stringify(ticket))
          }
        }
      }
    }
  }

  // ticketsOn: a cancelled order's ticket is left out where a live order has it
  const orderWith = (stack, serials) => ({ ticketSerials: [{ stack, name: stack, serials }], paid: true })
  const found = [
    { id: 'A', data: orderWith('t1', ['0620', '0621']), cancelled: false },
    { id: 'B', data: orderWith('二售票', ['620']), cancelled: false },
    { id: 'C', data: orderWith('t1', ['0620']), cancelled: true },
    { id: 'D', data: orderWith('t2', ['0620']), cancelled: true }
  ]
  const index = page.createEntryIndex({
    orders: found.map(({ id, data, cancelled }) => ({ id, cancelled, invalid: false, order: server.orderSummary(id, data), tickets: data.ticketSerials })),
    reports: [],
    missing: []
  })
  for (const serial of ['620', '0620', '0621', '0999']) {
    const onOrders = server.ticketsOn(found, serial)
    const tickets = index.lookup([serial])[0].tickets.filter((ticket) => ticket.order)
    assert.deepEqual(
      tickets.map((ticket) => [ticket.id, ticket.order.id, ticket.serial, ticket.cancelled, ticket.status]),
      onOrders.map((ticket) => [server.entryId(ticket.stack, ticket.serial), ticket.orderId, ticket.serial, ticket.cancelled, server.ticketStatus({ cancelled: ticket.cancelled, order: ticket.order })]),
      serial
    )
  }
})
