import test from 'node:test'
import assert from 'node:assert/strict'
import { cardMatches, pickupChecks, serialsMissingText, unfinishedRows } from '../src/utils/pickupChecks.js'

const types = [
  { id: 'early', name: '早鳥票', eligibleBuyerIdentity: 'campus_students' },
  { id: 'general', name: '一般票', eligibleBuyerIdentity: 'all' }
]
const base = { id: 'CKS20261107TESTAA', paid: true, delivered: false, ticketCode: 'code-1' }
const campus = { customerEmail: 'ck11300524@gl.ck.tp.edu.tw', school: '建國中學', buyerType: 'student' }
const early = { ...base, ...campus, items: [{ ticketTypeId: 'early', name: '早鳥票', quantity: 1 }] }
const general = { ...base, customerEmail: 'guest@example.com', buyerType: 'public', items: [{ ticketTypeId: 'general', name: '一般票', quantity: 1 }] }
const priorityOther = { ...base, customerEmail: 's@ms.hs.edu.tw', school: '師大附中', buyerType: 'student', items: [{ ticketTypeId: 'general', name: '學生優先票', quantity: 1, checkId: true }] }
const priorityCampus = { ...priorityOther, ...campus }

const check = (order, options = {}) => pickupChecks(order, { ticketTypes: types, ...options })
const states = (checks) => Object.fromEntries(checks.rows.map((row) => [row.key, row.state]))

test('a general ticket needs its QR code, then one tap', () => {
  const waiting = check(general)
  assert.deepEqual(states(waiting), { qr: 'wait' })
  assert.equal(waiting.canCollect, false)
  assert.equal(waiting.label, '等待掃描 QR Code')
  const ready = check(general, { scans: { code: 'code-1' } })
  assert.deepEqual(states(ready), { qr: 'done' })
  assert.equal(ready.canCollect, true)
  assert.equal(ready.label, '領票')
  assert.deepEqual(ready.request, { ticketCode: 'code-1', expectedDelivered: false })
})

test('早鳥票 waits for both the QR code and the card, in either order', () => {
  const qrFirst = check(early, { scans: { code: 'code-1' } })
  assert.deepEqual(states(qrFirst), { qr: 'done', id: 'wait' })
  assert.equal(qrFirst.label, '等待掃描學生證')
  assert.deepEqual(qrFirst.need, { qr: false, card: true, done: 'qr' })

  // the card alone never stands in for the QR code, even for an admin
  const cardFirst = check(early, { scans: { studentId: '11300524' }, isAdmin: true })
  assert.deepEqual(states(cardFirst), { qr: 'wait', id: 'done' })
  assert.equal(cardFirst.canCollect, false)
  assert.equal(cardFirst.label, '等待掃描 QR Code')
  assert.deepEqual(cardFirst.need, { qr: true, card: false, done: 'card' })

  const both = check(early, { scans: { code: 'code-1', studentId: '11300524' } })
  assert.equal(both.canCollect, true)
  assert.equal(both.label, '領票')
  assert.deepEqual(both.request, { ticketCode: 'code-1', expectedDelivered: false, studentId: '11300524', studentCardChecked: true })
})

test('a wrong QR code is red and blocks; another student\'s card does not tick the row', () => {
  const wrong = check(early, { scans: { code: 'forged', studentId: '11300524' } })
  assert.equal(states(wrong).qr, 'bad')
  assert.equal(wrong.label, 'QR Code 不符，不能領票')
  assert.equal(wrong.canCollect, false)
  assert.equal(states(check(early, { scans: { code: 'code-1', studentId: '1139999' } })).id, 'wait')
  assert.equal(cardMatches(early, '11300524'), true)
  assert.equal(cardMatches(early, '1139999'), false)
})

test('exceptions are chosen, shown in yellow, and sent to the server', () => {
  const noCard = check(early, { scans: { code: 'code-1' }, exceptions: { id: { method: 'kuclass', note: '' } } })
  assert.equal(states(noCard).id, 'excepted')
  assert.equal(noCard.label, '已用酷課雲查驗，領票')
  assert.deepEqual(noCard.request.idCheck, { method: 'kuclass', note: '' })

  const noQr = check(early, { scans: { studentId: '11300524' }, exceptions: { qr: { byCard: true } }, isAdmin: true })
  assert.equal(states(noQr).qr, 'excepted')
  assert.equal(noQr.canCollect, true)
  assert.equal(noQr.request.skipQr, true)

  // the card has to match for it to stand in
  assert.equal(states(check(early, { exceptions: { qr: { byCard: true } }, isAdmin: true })).qr, 'wait')

  const reason = check(general, { exceptions: { qr: { reason: '手機沒電，核對身分證' } }, isAdmin: true })
  assert.equal(reason.canCollect, true)
  assert.equal(reason.request.overrideReason, '手機沒電，核對身分證')
})

test('沒帶 QR Code is for admins; managers see it greyed out', () => {
  assert.equal(check(general).rows[0].action.allowed, false)
  assert.equal(check(general, { isAdmin: true }).rows[0].action.allowed, true)
  assert.equal(check(general, { scans: { code: 'code-1' } }).rows[0].action, undefined)
})

test('student-priority tickets: staff look at the ID and say how; a 建中 card scanned is checked too', () => {
  const other = check(priorityOther, { scans: { code: 'code-1' } })
  assert.deepEqual(states(other), { qr: 'done', id: 'look' })
  assert.equal(other.canCollect, false)
  assert.equal(other.label, '請確認學生證')
  assert.deepEqual(other.rows.find((row) => row.key === 'id').action, { kind: 'look', label: '已確認本人…', allowed: true })
  assert.equal(other.need.card, false)

  // 酷課雲 or the card looked at: the row is yellow and the order collects by itself
  for (const method of ['card_seen', 'kuclass']) {
    const seen = check(priorityOther, { scans: { code: 'code-1' }, exceptions: { id: { method, note: '' } } })
    assert.equal(states(seen).id, 'excepted')
    assert.equal(seen.canCollect, true)
    assert.equal(seen.auto, true)
    assert.deepEqual(seen.request.idCheck, { method, note: '' })
  }

  const campusScanned = check(priorityCampus, { scans: { code: 'code-1', studentId: '11300524' } })
  assert.equal(states(campusScanned).id, 'done')
  assert.equal(campusScanned.label, '領票')
})

test('a 友校 student is checked as a 建中 one: their card matches their school account', () => {
  const friend = { ...general, customerEmail: 'd11312345@gapps.fg.tp.edu.tw', school: '北一女中', buyerType: 'student' }
  const waiting = check(friend, { scans: { code: 'code-1' } })
  assert.deepEqual(states(waiting), { qr: 'done', id: 'look' })
  assert.equal(waiting.rows.find((row) => row.key === 'id').hint, '學生證放進相機，會自動比對學號；看過的話按右邊的按鈕說怎麼確認的')
  assert.equal(cardMatches(friend, '11312345'), true)
  // the same 學號 at another school is not this account
  assert.equal(cardMatches({ ...friend, customerEmail: '11312345@gapps.fg.tp.edu.tw' }, '11312345'), false)
  assert.equal(cardMatches({ ...friend, customerEmail: 'ck11312345@gl.ck.tp.edu.tw' }, '11312346'), false)

  const both = check(friend, { scans: { code: 'code-1', studentId: '11312345' } })
  assert.equal(states(both).id, 'done')
  assert.equal(both.auto, true)
  const unpaid = check({ ...friend, paid: false, finalTotal: 700 }, { scans: { code: 'code-1', studentId: '11312345' } })
  assert.equal(unpaid.autoPay, true)
  assert.equal(unpaid.request.markPaid, true)
  assert.equal(check({ ...friend, paid: false }, { scans: { code: 'code-1' } }).need.card, true)
})

test('unpaid orders are blocked until marked paid; complimentary ones are not', () => {
  const unpaid = check({ ...general, paid: false }, { scans: { code: 'code-1' } })
  assert.equal(states(unpaid).paid, 'pay')
  assert.equal(unpaid.canCollect, false)
  assert.equal(unpaid.label, '等待收款')
  assert.equal(check({ ...general, paid: false, complimentary: true }, { scans: { code: 'code-1' } }).canCollect, true)
})

test('every check done: collected by itself', () => {
  assert.equal(check(early, { scans: { code: 'code-1' } }).auto, false)
  assert.equal(check(early, { scans: { studentId: '11300524' } }).auto, false)
  assert.equal(check(early, { scans: { code: 'forged', studentId: '11300524' } }).auto, false)
  assert.equal(check(early, { scans: { code: 'code-1', studentId: '1139999' } }).auto, false)
  // an admin's card standing in for a forgotten QR code
  assert.equal(check(early, { scans: { studentId: '11300524' }, exceptions: { qr: { byCard: true } }, isAdmin: true }).auto, true)
  // a general ticket has nothing but its QR code to check
  assert.equal(check(general, { scans: { code: 'code-1' } }).auto, true)
  // 沒帶學生證, checked on 酷課雲 instead
  const kuclass = check(early, { scans: { code: 'code-1' }, exceptions: { id: { method: 'kuclass', note: '' } } })
  assert.equal(kuclass.auto, true)
  assert.equal(kuclass.label, '已用酷課雲查驗，領票')
  // card_seen is only for a card that is looked at, not one required
  assert.equal(check(early, { scans: { code: 'code-1' }, exceptions: { id: { method: 'card_seen', note: '' } } }).canCollect, false)

  const both = check(early, { scans: { code: 'code-1', studentId: '11300524' } })
  assert.equal(both.auto, true)
  assert.equal(both.autoPay, false)
  assert.equal(both.request.markPaid, undefined)
  assert.equal(check(priorityCampus, { scans: { code: 'code-1', studentId: '11300524' } }).auto, true)
  assert.equal(check({ ...early, delivered: true }, { scans: { code: 'code-1', studentId: '11300524' } }).auto, false)
})

test('unpaid, with the QR code and the card: paid at the desk and collected, by any staff', () => {
  const unpaid = { ...early, paid: false, finalTotal: 700 }
  const qrOnly = check(unpaid, { scans: { code: 'code-1' } })
  assert.equal(qrOnly.canCollect, false)
  assert.equal(qrOnly.label, '等待掃描學生證')
  assert.deepEqual(qrOnly.need, { qr: false, card: true, done: 'qr' })
  assert.match(qrOnly.rows[0].text, /一併標記付款並領票/)
  // never marked paid on its own: the one button does both
  assert.equal(qrOnly.rows[0].action, undefined)

  const cardOnly = check(unpaid, { scans: { studentId: '11300524' } })
  assert.equal(cardOnly.label, '等待掃描 QR Code')

  const both = check(unpaid, { scans: { code: 'code-1', studentId: '11300524' } })
  assert.equal(states(both).paid, 'pay')
  assert.equal(both.rows[0].action, undefined)
  assert.match(both.rows[0].text, /NT\$ 700/)
  assert.equal(both.canCollect, true)
  assert.equal(both.auto, true)
  assert.equal(both.autoPay, true)
  assert.equal(both.label, '收款 NT$ 700，領票')
  assert.equal(both.request.markPaid, true)

  // a general ticket on a 建中 account works the same way
  const campusGeneral = { ...general, ...campus, paid: false }
  assert.equal(check(campusGeneral, { scans: { code: 'code-1' } }).need.card, true)
  assert.equal(check(campusGeneral, { scans: { code: 'code-1', studentId: '11300524' } }).request.markPaid, true)

  // no card can match: door staff wait for an admin
  const other = check({ ...general, paid: false }, { scans: { code: 'code-1' } })
  assert.equal(other.need.card, false)
  assert.equal(other.label, '等待收款')
  assert.equal(other.rows[0].action, undefined)
  assert.equal(other.request.markPaid, undefined)
})

test('unpaid, no card scanned but checked another way: staff are told to call an admin', () => {
  const unpaid = { ...early, paid: false, finalTotal: 800 }
  const staff = check(unpaid, { scans: { code: 'code-1' }, exceptions: { id: { method: 'kuclass', note: '' } } })
  assert.equal(states(staff).id, 'excepted')
  assert.equal(staff.canCollect, false)
  assert.equal(staff.label, '沒掃到學生證，需管理員收款並領票')
  assert.match(staff.rows[0].text, /請管理員收款 NT\$ 800並領票/)
  // a 友校 student whose card is looked at, confirmed on 酷課雲
  const other = check({ ...priorityOther, customerEmail: 'd11431601@gapps.fg.tp.edu.tw', school: '北一女中', paid: false, finalTotal: 800 }, { scans: { code: 'code-1' }, exceptions: { id: { method: 'kuclass', note: '' } } })
  assert.equal(other.canCollect, false)
  assert.equal(other.label, '沒掃到學生證，需管理員收款並領票')
})

test('unpaid, collected by an admin: one button takes the money and collects', () => {
  const unpaid = { ...early, paid: false, finalTotal: 700 }
  // no student card: another check, then 收款，領票 in one press
  const noCard = check(unpaid, { scans: { code: 'code-1' }, exceptions: { id: { method: 'kuclass', note: '' } }, isAdmin: true })
  assert.equal(noCard.canCollect, true)
  assert.equal(noCard.auto, false)
  assert.equal(noCard.autoPay, true)
  assert.equal(noCard.label, '已用酷課雲查驗，收款 NT$ 700，領票')
  assert.equal(noCard.request.markPaid, true)
  assert.equal(noCard.rows[0].action, undefined)

  // still waiting for the card: the button stays off until it is checked
  const waiting = check(unpaid, { scans: { code: 'code-1' }, isAdmin: true })
  assert.equal(waiting.canCollect, false)
  assert.equal(waiting.label, '等待掃描學生證')

  // the card standing in for a forgotten QR code
  const byCard = check(unpaid, { scans: { studentId: '11300524' }, exceptions: { qr: { byCard: true } }, isAdmin: true })
  assert.equal(byCard.canCollect, true)
  assert.equal(byCard.request.markPaid, true)

  // a general ticket with only its QR code
  const other = check({ ...general, paid: false, finalTotal: 350 }, { scans: { code: 'code-1' }, isAdmin: true })
  assert.equal(other.canCollect, true)
  assert.equal(other.label, '收款 NT$ 350，領票')
  assert.equal(other.request.markPaid, true)

  // paid already: nothing about money
  const paid = check(general, { scans: { code: 'code-1' }, isAdmin: true })
  assert.equal(paid.label, '領票')
  assert.equal(paid.request.markPaid, undefined)
})

test('several orders, one card: a card carried over from the last order ticks the row and says so', () => {
  const carried = check(early, { scans: { code: 'code-1', studentId: '11300524', cardCarried: true } })
  assert.equal(states(carried).id, 'done')
  assert.match(carried.rows.find((row) => row.key === 'id').text, /剛才已掃/)
  assert.equal(carried.auto, true)
  assert.equal(carried.request.studentCardChecked, true)
  assert.doesNotMatch(check(early, { scans: { code: 'code-1', studentId: '11300524' } }).rows[1].text, /剛才已掃/)
})

test('an admin\'s 強制領票 lists what it skips', () => {
  const checks = check(early, { scans: { studentId: '11300524' } })
  assert.deepEqual(unfinishedRows(checks).map((row) => row.key), ['qr'])
  assert.deepEqual(unfinishedRows(check(early)).map((row) => row.key), ['qr', 'id'])
})

test('身分證／健保卡: staff compare the card with the order and say so, before anything collects', () => {
  const idTypes = [...types, { id: 'resale', name: '一般二售票', eligibleBuyerIdentity: 'all_users', requireIdCard: true }]
  const resale = {
    ...base, customerEmail: 'guest@gmail.com', buyerType: 'public', customerName: '王小明', customerBirthday: '095/08/17',
    items: [{ ticketTypeId: 'resale', name: '一般二售票', quantity: 2 }]
  }
  const at = (options) => pickupChecks(resale, { ticketTypes: idTypes, ...options })

  const waiting = at({ scans: { code: 'code-1' } })
  assert.deepEqual(states(waiting), { qr: 'done', idcard: 'wait' })
  assert.equal(waiting.canCollect, false)
  assert.equal(waiting.label, '等待核對身分證或健保卡')
  const row = waiting.rows.find((entry) => entry.key === 'idcard')
  assert.equal(row.text, '請對方出示身分證或健保卡，核對姓名 王小明、生日 095/08/17')
  assert.deepEqual(row.action, { kind: 'idcard', label: '已核對證件', allowed: true })
  assert.equal(waiting.request.idCardChecked, undefined)

  const checked = at({ scans: { code: 'code-1' }, exceptions: { idcard: { checked: true } } })
  assert.deepEqual(states(checked), { qr: 'done', idcard: 'done' })
  assert.equal(checked.canCollect, true)
  assert.equal(checked.label, '領票')
  assert.equal(checked.auto, true)
  assert.deepEqual(checked.request, { ticketCode: 'code-1', expectedDelivered: false, idCardChecked: true })
  assert.equal(checked.rows.find((entry) => entry.key === 'idcard').undo, true)

  // the card alone never stands in for the QR code
  assert.equal(at({ exceptions: { idcard: { checked: true } } }).canCollect, false)
  // an admin's 強制領票 names it among what it skips
  assert.deepEqual(unfinishedRows(at()).map((entry) => entry.key), ['qr', 'idcard'])
  // an order placed before birthdays were asked for
  const old = pickupChecks({ ...resale, customerBirthday: undefined }, { ticketTypes: idTypes })
  assert.match(old.rows.find((entry) => entry.key === 'idcard').text, /姓名 王小明（這筆訂單沒有生日）/)
})

test('身分證／健保卡 read by the camera ticks the row and says what it read', () => {
  const idTypes = [{ id: 'resale', name: '一般二售票', requireIdCard: true }]
  const resale = {
    ...base, customerEmail: 'guest@gmail.com', customerName: '王小明', customerBirthday: '095/08/17',
    items: [{ ticketTypeId: 'resale', name: '一般二售票', quantity: 1 }]
  }
  const at = (idcard, extra = {}) => pickupChecks(resale, { ticketTypes: idTypes, scans: { code: 'code-1' }, exceptions: { idcard }, ...extra })
  const row = (checks) => checks.rows.find((entry) => entry.key === 'idcard')

  // a desk with a camera says the card can be held up to it
  assert.match(row(at(null, { idCardCamera: true })).hint, /放進相機框內會自動核對/)
  assert.doesNotMatch(row(at(null)).hint, /相機/)

  const both = at({ checked: true, read: 'name_birthday' })
  assert.equal(row(both).state, 'done')
  assert.equal(row(both).text, '相機讀到證件，姓名 王小明、生日 095/08/17 相符')
  assert.equal(both.label, '領票')
  assert.deepEqual(both.request, { ticketCode: 'code-1', expectedDelivered: false, idCardChecked: true, idCardRead: 'name_birthday' })

  // the birthday alone: staff are told to look at the name, and the button says they did
  const birthday = at({ checked: true, read: 'birthday' })
  assert.equal(row(birthday).state, 'done')
  assert.match(row(birthday).text, /生日 095\/08\/17 相符；姓名沒讀到，請目視核對是 王小明/)
  assert.equal(birthday.canCollect, true)
  assert.equal(birthday.label, '已看過證件姓名，領票')
  assert.equal(birthday.request.idCardRead, 'birthday')

  // anything else the page might send is a tick by hand
  assert.equal(at({ checked: true, read: 'photo' }).request.idCardRead, undefined)
  assert.equal(at({ read: 'name_birthday' }).canCollect, false)
})

test('身分證／健保卡 is only for the types ticked, and never for 公關票 or 路宣', () => {
  const idTypes = [{ id: 'general', name: '一般票', requireIdCard: true }]
  assert.deepEqual(states(pickupChecks(general, { ticketTypes: idTypes })), { qr: 'wait', idcard: 'wait' })
  assert.deepEqual(states(check(general)), { qr: 'wait' })
  assert.deepEqual(states(pickupChecks({ ...general, complimentary: true }, { ticketTypes: idTypes })), { qr: 'wait' })
  assert.deepEqual(states(pickupChecks({ ...general, streetSale: true }, { ticketTypes: idTypes })), { qr: 'wait' })
  // a tick left over from another setting is not sent
  assert.equal(check(general, { scans: { code: 'code-1' }, exceptions: { idcard: { checked: true } } }).request.idCardChecked, undefined)
})

test('a collected order cannot be collected again', () => {
  const done = check({ ...general, delivered: true }, { scans: { code: 'code-1' } })
  assert.equal(done.canCollect, false)
  assert.equal(done.label, '已領票')
})

test('an invalid order (無效訂單) is not collected, whatever is scanned', () => {
  const mark = { invalid: { at: '2026-11-12T10:30:00Z', via: 'manual', byName: '總召' } }
  for (const [order, scans] of [[general, { code: 'code-1' }], [early, { code: 'code-1', studentId: '11300524' }]]) {
    const blocked = check({ ...order, ...mark }, { scans, isAdmin: true })
    assert.equal(blocked.invalid, true)
    assert.deepEqual(blocked.rows, [])
    assert.equal(blocked.canCollect, false)
    assert.equal(blocked.auto, false)
    assert.equal(blocked.label, '無效訂單，不得領票')
    // a paired phone is asked for nothing, and 強制領票 has nothing to skip
    assert.deepEqual(blocked.need, { qr: false, card: false, done: '' })
    assert.deepEqual(unfinishedRows(blocked), [])
  }
  // collected before it was marked: shown as collected, and flagged
  const collected = check({ ...general, ...mark, delivered: true })
  assert.equal(collected.invalid, true)
  assert.equal(collected.canCollect, false)
  assert.equal(collected.label, '已領票')
  assert.equal(check(general).invalid, false)
})

test('紙本票號: every paper ticket has its number before the order collects', () => {
  const serials = (got) => [{ stack: 'early', name: '早鳥票', count: 2, serials: got, source: got.length ? 'next' : 'none' }]
  const scans = { code: 'code-1', studentId: '11300524' }
  const none = check(early, { scans, serials: serials([]) })
  assert.equal(none.canCollect, false)
  assert.equal(none.auto, false)
  assert.equal(none.label, '請登記紙本票號')
  assert.deepEqual(none.serialsMissing, [{ stack: 'early', name: '早鳥票', missing: 2 }])
  assert.equal(serialsMissingText(none.serialsMissing), '早鳥票還差 2 張')
  assert.equal(check(early, { scans, serials: serials(['0124']) }).canCollect, false)
  const all = check(early, { scans, serials: serials(['0124', '0125']) })
  assert.equal(all.canCollect, true)
  assert.equal(all.auto, true)
  assert.deepEqual(all.serialsMissing, [])
  // other checks first
  assert.equal(check(early, { scans: { code: 'code-1' }, serials: serials([]) }).label, '等待掃描學生證')
})

test('money taken without the buyer\'s own QR code and card is not collected by itself', () => {
  const unpaid = { ...early, paid: false, finalTotal: 700 }
  const admin = check(unpaid, { scans: { code: 'code-1' }, exceptions: { id: { method: 'kuclass', note: '' } }, isAdmin: true })
  assert.equal(admin.canCollect, true)
  assert.equal(admin.auto, false)
  assert.equal(check(unpaid, { scans: { code: 'code-1', studentId: '11300524' } }).auto, true)
})
