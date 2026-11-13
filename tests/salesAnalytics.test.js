import test from 'node:test'
import assert from 'node:assert/strict'
import {
  archivedSale,
  bucketLabels,
  buildReport,
  channelShares,
  currentSale,
  defaultGranularity,
  formatCompact,
  formatCount,
  formatCurrency,
  formatDay,
  formatDecimal,
  formatMinutes,
  formatMoment,
  formatPercent,
  formatPeriod,
  formatRoughDuration,
  gradeOf,
  granularityOptions,
  groupOf,
  IDENTITY_GROUPS,
  inRange,
  niceTicks,
  peakDays,
  periodSeries,
  resolvePeriod,
  rowsFromArchive,
  saleRowOf,
  sellOutTimes,
  summarize,
  taipeiDate,
  taipeiDayStart,
  trailingMean
} from '../src/utils/salesAnalytics.js'

const at = (iso) => new Date(iso).getTime()
const ts = (iso) => ({ toDate: () => new Date(iso) })

const order = (iso, extra = {}) => saleRowOf({
  createdAt: ts(iso), school: '建國中學', class: '205', finalTotal: 900,
  items: [{ ticketTypeId: 'open', name: '一階票', price: 900, quantity: 1 }], ...extra
})

// This year: opens 2026-11-05 12:00, today is day 3 (11/7 15:30)
const NOW = at('2026-11-07T15:30:00+08:00')
const thisYear = (rows) => currentSale({ openAt: new Date('2026-11-05T12:00:00+08:00'), eventDate: '2026-12-13', now: NOW, rows })
// Last year: 11/3 – 11/12
const lastYear = (rows) => archivedSale({ year: 2025, openDate: '2025-11-03', closeDate: '2025-11-12' }, rows)

const current = [
  // a staff test order before the opening: day 1
  order('2026-11-01T10:00:00+08:00', { finalTotal: 0, items: [{ id: 'open', name: '一階票', price: 0, quantity: 1 }] }),
  order('2026-11-05T12:01:00+08:00', { paid: true, finalTotal: 1800, items: [{ ticketTypeId: 'open', name: '一階票', price: 900, quantity: 2 }] }),
  order('2026-11-05T21:30:00+08:00', { school: '北一女中', class: '101' }),
  order('2026-11-07T09:10:00+08:00', { class: '三數', paid: true })
]
const previous = rowsFromArchive([
  { t: at('2025-11-03T12:05:00+08:00'), v: 1000, p: true, d: true, s: '建國中學', g: 1, i: [{ k: 'early', q: 1, u: 1000 }] },
  { t: at('2025-11-05T14:00:00+08:00'), v: 2000, p: true, d: false, s: '建國中學', g: 3, i: [{ k: 'early', q: 2, u: 1000 }] },
  // after this moment of its sale (day 3, 15:30): only in 全期
  { t: at('2025-11-05T18:00:00+08:00'), v: 3000, p: false, d: false, s: '其他學校或社會人士', g: 0, i: [{ k: 'late', q: 3, u: 1000 }] },
  // after its last day: counts on the last day
  { t: at('2025-11-20T10:00:00+08:00'), v: 1000, p: true, d: false, s: '建中老師', g: 0, i: [{ k: 'late', q: 1, u: 1000 }] }
], { early: { name: '早鳥票' }, late: { name: '晚鳥票' } })

const kpi = (report, key) => report.kpis.find((item) => item.key === key)

test('the grade of a 建中 student comes from the class they typed', () => {
  for (const [className, grade] of [['329', 3], ['329/三數', 3], ['１０５', 1], ['205班', 2], ['三數', 3], ['高二', 2], ['', 0], ['數資', 0], ['4012', 0]]) {
    assert.equal(gradeOf('建國中學', className), grade, className)
  }
  assert.equal(gradeOf('北一女中', '329'), 0)
})

test('a 無效訂單 is marked, so the report leaves it out of 營收 and every other figure', () => {
  assert.equal(order('2026-11-05T13:00:00+08:00').invalid, false)
  assert.equal(order('2026-11-05T13:00:00+08:00', { invalid: null }).invalid, false)
  assert.equal(order('2026-11-05T13:00:00+08:00', { invalid: { at: ts('2026-11-12T10:30:00Z'), via: 'manual' } }).invalid, true)
})

test('a sale counts its days from the opening day in Taiwan', () => {
  const sale = thisYear([])
  assert.deepEqual([sale.year, sale.openDate, sale.days], [2026, '2026-11-05', 3])
  assert.equal(sale.start, at('2026-11-05T00:00:00+08:00'))
  assert.ok(sale.elapsed > 0)

  const before = currentSale({ openAt: new Date('2026-11-05T12:00:00+08:00'), eventDate: '2026-12-13', now: at('2026-10-25T23:00:00+08:00'), rows: [] })
  assert.equal(before.days, 0)
  assert.ok(before.elapsed < 0)
  assert.equal(lastYear([]).days, 10)
  assert.equal(taipeiDate(at('2026-11-05T23:59:00+08:00')), '2026-11-05')
  assert.equal(taipeiDayStart('nope'), null)
  assert.equal(formatDay(new Date('2026-11-05T16:30:00Z')), '11/6（五）')
})

test('KPIs compare with the whole earlier sale, or with the same moment of it', () => {
  const full = buildReport({ current: thisYear(current), previous: lastYear(previous), basis: 'full', now: NOW })
  assert.equal(full.sameTime, false)
  assert.equal(full.ongoing, true)
  assert.deepEqual(kpi(full, 'revenue'), { key: 'revenue', value: 3600, previous: 7000, previousFull: null })
  assert.equal(kpi(full, 'orders').value, 4)
  // the NT$0 test order is left out of the average
  assert.equal(kpi(full, 'aov').value, 1200)
  assert.equal(kpi(full, 'tickets').value, 5)
  assert.equal(kpi(full, 'ticketsPerOrder').value, 1.25)
  assert.equal(kpi(full, 'paidRate').value, 2700 / 3600)

  const same = buildReport({ current: thisYear(current), previous: lastYear(previous), basis: 'same', now: NOW })
  assert.equal(same.sameTime, true)
  assert.deepEqual(kpi(same, 'revenue'), { key: 'revenue', value: 3600, previous: 3000, previousFull: 7000 })
  assert.equal(kpi(same, 'orders').previous, 2)

  const alone = buildReport({ current: thisYear(current), previous: null, basis: 'same', now: NOW })
  assert.deepEqual([alone.hasPrevious, alone.sameTime, kpi(alone, 'revenue').previous], [false, false, null])
  assert.equal(alone.timeline.previous, null)
})

test('the timeline lines up sale days; early and late orders fall on the first and last day', () => {
  const full = buildReport({ current: thisYear(current), previous: lastYear(previous), basis: 'full', now: NOW })
  assert.equal(full.timeline.days, 10)
  assert.deepEqual(full.timeline.current.revenue, [2700, 0, 900])
  assert.deepEqual(full.timeline.current.orders, [3, 0, 1])
  assert.deepEqual(full.timeline.current.cumulative, [2700, 2700, 3600])
  assert.deepEqual(full.timeline.current.aov, [1350, null, 900])
  assert.deepEqual(full.timeline.previous.revenue, [1000, 0, 5000, 0, 0, 0, 0, 0, 0, 1000])
  assert.equal(full.timeline.dayStart(lastYear([]), 2).getTime(), at('2025-11-05T00:00:00+08:00'))

  const same = buildReport({ current: thisYear(current), previous: lastYear(previous), basis: 'same', now: NOW })
  assert.equal(same.timeline.days, 3)
  assert.deepEqual(same.timeline.previous.cumulative, [1000, 1000, 3000])

  // before the opening, test orders still show on day 1
  const early = currentSale({ openAt: new Date('2026-11-05T12:00:00+08:00'), eventDate: '2026-12-13', now: at('2026-11-02T08:00:00+08:00'), rows: current.slice(0, 1) })
  assert.deepEqual(buildReport({ current: early, previous: null, basis: 'full', now: early.start }).timeline.current.orders, [1])
})

test('hours, identities, grades, bands and ticket types cover both years', () => {
  const report = buildReport({ current: thisYear(current), previous: lastYear(previous), basis: 'full', now: NOW })

  assert.equal(report.hours.current[12].count, 1)
  assert.equal(report.hours.current[21].share, 0.25)
  assert.equal(report.hours.previous.length, 24)

  assert.deepEqual(report.identities.map((row) => row.label), ['建國中學', '北一女中', '建中老師', '其他學校或社會人士'])
  assert.deepEqual(report.identities[0].current, { revenue: 2700, orders: 3, tickets: 4, aov: 1350 })
  assert.deepEqual(report.identities[1].previous, { revenue: 0, orders: 0, tickets: 0, aov: null })

  assert.deepEqual(report.grades.map((row) => [row.label, row.current.orders, row.previous.orders]), [
    ['高一', 0, 1], ['高二', 2, 0], ['高三', 1, 1]
  ])

  assert.deepEqual(report.values.map((row) => row.label), ['0', '1–999', '1,000–1,999', '2,000–2,999', '3,000–4,999'])
  assert.deepEqual(report.values[1].current, { count: 2, share: 0.5 })
  assert.deepEqual(report.units.map((row) => [row.label, row.current.count, row.previous.count]), [
    ['1 張', 3, 2], ['2 張', 1, 1], ['3 張', 0, 1]
  ])
  // the same bands by the tickets their orders sold
  assert.deepEqual(report.unitTickets.map((row) => [row.label, row.current.count, row.previous.count]), [
    ['1 張', 3, 2], ['2 張', 2, 2], ['3 張', 0, 3]
  ])
  assert.equal(report.unitTickets[0].current.share, 0.6)

  assert.deepEqual(report.ticketTypes.current, [{ label: '一階票', units: 5, amount: 3600 }])
  assert.deepEqual(report.ticketTypes.previous.map((type) => [type.label, type.units]), [['晚鳥票', 4], ['早鳥票', 3]])
})

test('identities merge unlisted schools into other schools', () => {
  const report = buildReport({
    current: thisYear([
      saleRowOf({ createdAt: ts('2026-11-05T13:00:00+08:00'), school: '松山高中', finalTotal: 900, items: [{ id: 'open', name: '一階票', price: 900, quantity: 1 }] }),
      saleRowOf({ createdAt: ts('2026-11-05T14:00:00+08:00'), school: '中山女高', finalTotal: 900, items: [{ id: 'open', name: '一階票', price: 900, quantity: 1 }] })
    ]),
    previous: null,
    basis: 'full',
    now: NOW
  })

  assert.deepEqual(report.identities.map((row) => [row.label, row.current.orders]), [
    ['中山女高', 1], ['其他學校或社會人士', 1]
  ])
})

test('every street sale counts as 路宣, its own identity and group', () => {
  const report = buildReport({
    current: thisYear([
      saleRowOf({ createdAt: ts('2026-11-05T13:00:00+08:00'), school: '路宣', streetSale: true, paid: true, customerEmail: 'a@example.com', finalTotal: 1800, items: [{ id: 'open', name: '一階票', price: 900, quantity: 2 }] }),
      saleRowOf({ createdAt: ts('2026-11-05T14:00:00+08:00'), school: '松山高中', finalTotal: 900, items: [{ id: 'open', name: '一階票', price: 900, quantity: 1 }] })
    ]),
    previous: null,
    basis: 'full',
    now: NOW
  })

  assert.deepEqual(report.identities.map((row) => [row.label, row.current.orders]), [
    ['其他學校或社會人士', 1], ['路宣', 1]
  ])
  const groups = Object.fromEntries(report.identityGroups.current.map((group) => [group.key, [group.orders, group.revenue]]))
  assert.deepEqual(groups.street, [1, 1800])
  assert.deepEqual(groups.other, [1, 900])
  assert.equal(groupOf('路宣'), 'street')
})

test('identity groups, the week grid, sale stages and repeat buyers', () => {
  const rows = [
    ...current,
    saleRowOf({ createdAt: ts('2026-11-06T20:10:00+08:00'), userId: 'buyer-b', school: '北一女中', finalTotal: 900, items: [{ id: 'open', name: '一階票', price: 900, quantity: 1 }] })
  ]
  rows[2].buyer = 'buyer-b'
  const report = buildReport({ current: thisYear(rows), previous: lastYear(previous), basis: 'full', now: NOW })

  assert.deepEqual(report.identityGroups.current.map((group) => [group.key, group.orders, group.revenue]), [
    ['home', 3, 2700], ['tfg', 2, 1800], ['zs', 0, 0], ['jm', 0, 0], ['cg', 0, 0],
    ['hsnu', 0, 0], ['parent', 0, 0], ['teacher', 0, 0], ['street', 0, 0], ['other', 0, 0]
  ])
  assert.equal(report.identityGroups.current[0].share, 0.6)
  // 本校 4 of 6 tickets this year; the earlier year's 本校 had 3 of 7
  assert.deepEqual([report.identityGroups.current[0].tickets, report.identityGroups.current[0].ticketShare], [4, 4 / 6])
  assert.equal(report.identityGroups.previous[0].ticketShare, 3 / 7)

  // orders by hour within each group, groups without orders left out
  assert.deepEqual(report.groupHours.map((group) => [group.key, group.orders]), [['home', 3], ['tfg', 2]])
  assert.deepEqual(report.groupHours[1].hours[20], { count: 1, share: 0.5 })
  assert.equal(report.identityGroups.previous.find((group) => group.key === 'teacher').orders, 1)

  // Thursday 11/5 12:01 and 21:30, Friday 11/6 20:10 (Monday is row 0)
  assert.equal(report.weekHours[3][12], 1)
  assert.equal(report.weekHours[3][21], 1)
  assert.equal(report.weekHours[4][20], 1)
  assert.equal(report.weekHours.flat().reduce((sum, n) => sum + n, 0), 5)
  assert.deepEqual(report.weekdays.map((day) => day.current.count), [0, 0, 0, 2, 1, 1, 1])
  assert.equal(report.weekdays[3].label, '週四')

  // tickets by stage: the test order and the opening day, then day 2–3
  assert.deepEqual(report.stages.map((stage) => [stage.label, stage.current.count, stage.previous.count]), [
    ['開賣首日', 4, 1], ['第 2–3 天', 2, 5], ['第 15 天以後', 0, 1]
  ])
  // this year's stages by identity group: 本校 then 北一女中
  assert.deepEqual(report.stageGroups.map((stage) => [stage.label, stage.tickets, stage.groups[0].count, stage.groups[1].share]), [
    ['開賣首日', 4, 3, 0.25], ['第 2–3 天', 2, 1, 0.5]
  ])
  assert.equal(report.stageGroups[0].groups.length, IDENTITY_GROUPS.length)

  assert.equal(report.repeat.buyers, 1)
  assert.deepEqual(report.repeat.bands.map((band) => band.count), [0, 1, 0])

  // day 1 has nothing before it; day 2 is under day 1, day 3 under their mean
  assert.deepEqual(report.peaks.baseline, [null, 3, 2])
  assert.deepEqual(report.peaks.days, [])
  // only buyer-b is known: all of the known revenue
  assert.equal(report.concentration.buyers, 1)
  assert.deepEqual([report.concentration.curve[0], report.concentration.curve[20]], [0, 1])
})

test('days are measured against the days before them, and buyers by their revenue', () => {
  const baseline = trailingMean([10, 2, 4, 30, 6, 6, 6, 6, 6, 50], 7)
  assert.deepEqual(baseline.slice(0, 4), [null, 10, 6, 16 / 3])
  // the 7 days before the last one: indexes 2–8
  assert.equal(baseline[9], (4 + 30 + 6 + 6 + 6 + 6 + 6) / 7)
  assert.deepEqual(peakDays([10, 2, 4, 30, 6, 6, 6, 6, 6, 50], baseline, 2).map((entry) => entry.day), [9, 3])

  const buyer = (id, total) => saleRowOf({ createdAt: ts('2026-11-05T13:00:00+08:00'), userId: id, finalTotal: total, items: [] })
  const rows = [buyer('a', 6000), buyer('b', 2000), buyer('b', 0), buyer('c', 1000), buyer('d', 500), buyer('e', 500)]
  const { concentration } = buildReport({ current: thisYear(rows), previous: null, basis: 'full', now: NOW })
  assert.equal(concentration.buyers, 5)
  // the top 20% is one buyer of five
  assert.equal(concentration.curve[4], 0.6)
  assert.equal(concentration.curve[20], 1)
})

test('得知管道 counts each respondent once per channel they named', () => {
  const { respondents, rows, identities } = channelShares([
    { identity: '北一女中學生', channels: ['班聯會官方 Instagram', '同學或朋友分享'] },
    { identity: '建國中學學生', channels: ['班聯會官方 Instagram', '班聯會官方 Instagram'] },
    { identity: '建國中學學生', channels: ['不在選項中'] },
    {}
  ])
  assert.equal(respondents, 4)
  assert.deepEqual(rows.slice(0, 2), [
    { label: '班聯會官方 Instagram', count: 2, share: 0.5 },
    { label: '同學或朋友分享', count: 1, share: 0.25 }
  ])
  assert.equal(rows.length, 7)

  // by identity, in the survey's order, channels in the order of `rows`
  assert.deepEqual(identities.map((row) => [row.label, row.respondents, row.channels[0].share, row.channels[1].count]), [
    ['建國中學學生', 2, 0.5, 0], ['北一女中學生', 1, 1, 1], ['未填寫', 1, 0, 0]
  ])
  assert.equal(identities[0].channels.length, 7)
})

test('a window is compared with the same part of the window before it', () => {
  const today = resolvePeriod('today', { now: NOW })
  assert.deepEqual(today, {
    start: at('2026-11-07T00:00:00+08:00'), end: NOW,
    previous: { start: at('2026-11-06T00:00:00+08:00'), end: at('2026-11-06T15:30:00+08:00') }
  })
  const week = resolvePeriod('7d', { now: NOW })
  assert.deepEqual(week.previous, { start: at('2026-10-25T00:00:00+08:00'), end: at('2026-10-31T15:30:00+08:00') })
  // March 31 against a 28-day February stops where February ends
  const march = resolvePeriod('month', { now: at('2026-03-31T12:00:00+08:00') })
  assert.deepEqual(march.previous, { start: at('2026-02-01T00:00:00+08:00'), end: at('2026-03-01T00:00:00+08:00') })
  assert.deepEqual(resolvePeriod('all', { now: NOW, earliest: at('2026-11-01T10:00:00+08:00') }), {
    start: at('2026-11-01T00:00:00+08:00'), end: NOW, previous: null
  })

  assert.deepEqual(granularityOptions(today).map((option) => option.key), ['hour', 'day', 'month'])
  assert.deepEqual(granularityOptions(resolvePeriod('30d', { now: NOW })).map((option) => option.key), ['day', 'month'])
  assert.equal(defaultGranularity(today), 'hour')
  assert.equal(defaultGranularity(week), 'day')

  const series = periodSeries(current, resolvePeriod('7d', { now: NOW }), 'day')
  assert.equal(series.length, 7)
  // the staff test order on 11/1 opens the window
  assert.deepEqual(series.map((point) => point.current.orders), [1, 0, 0, 0, 2, 0, 1])
  assert.equal(series[4].title, '11/5（四）')
  assert.equal(series[4].previous.title, '10/29（四）')
  assert.equal(series[4].current.aov, 1350)
  assert.equal(inRange(current, today).length, 1)
  assert.equal(summarize(inRange(current, today)).revenue, 900)

  const hourly = periodSeries(current, today, 'hour')
  assert.equal(hourly.length, 16)
  assert.equal(hourly[9].label, '09:00')
  assert.equal(periodSeries([], resolvePeriod('7d', { now: NOW }), 'hour')[0].label, '11/1 00:00')
  assert.equal(formatPeriod(week, NOW), '11/1 – 11/7')
  assert.equal(formatPeriod({ start: at('2025-12-30T00:00:00+08:00'), end: at('2026-01-06T00:00:00+08:00') }, at('2026-01-05T00:00:00+08:00')), '2025/12/30 – 1/5')
  assert.equal(bucketLabels(at('2025-12-01T00:00:00+08:00'), 'month').title, '2025 年 12 月')
})

test('a ticket type sells out with the order or registration that takes its last ticket', () => {
  const open = at('2026-11-05T12:00:00+08:00')
  const item = (key, quantity) => ({ items: [{ ticketTypeId: key, name: key, price: 900, quantity }] })
  const rows = [
    // out of order, as the snapshot gives them
    order('2026-11-05T12:03:12+08:00', item('early', 2)),
    order('2026-11-05T12:00:40+08:00', item('early', 3)),
    // a legacy item keeps its ticket type in `id`
    order('2026-11-05T12:05:00+08:00', { items: [{ id: 'early', name: '早鳥票', price: 900, quantity: 4 }] }),
    order('2026-11-05T13:00:00+08:00', item('open', 3)),
    order('2026-11-06T12:00:00+08:00', item('closed', 1))
  ]
  const types = [
    { id: 'early', name: '早鳥票', stock: 5, startAt: open, endAt: null },
    { id: 'open', name: '一售', stock: 10, startAt: open, endAt: null },
    { id: 'second', name: '二售', stock: 4, startAt: at('2026-11-10T12:00:00+08:00'), endAt: null },
    { id: 'later', name: '晚鳥票', stock: 10, startAt: at('2026-11-10T12:00:00+08:00'), endAt: null },
    { id: 'closed', name: '限時票', stock: 10, startAt: open, endAt: at('2026-11-06T23:59:00+08:00') }
  ]
  // the seller registrations took all of 二售 before it opened
  const sellers = [{ ticketTypeId: 'second', at: at('2026-11-03T09:00:00+08:00'), quantity: 4 }]

  const byId = Object.fromEntries(sellOutTimes(types, rows, sellers, NOW).map((type) => [type.id, type]))
  // 3 at 12:00:40, then 2 at 12:03:12 reach the 5; the later 4 still count as sold
  assert.equal(byId.early.state, 'soldOut')
  assert.equal(byId.early.sold, 9)
  assert.equal(byId.early.soldOutAt, at('2026-11-05T12:03:12+08:00'))
  assert.equal(byId.early.duration, 192_000)
  assert.deepEqual([byId.open.state, byId.open.sold, byId.open.duration], ['selling', 3, null])
  assert.deepEqual([byId.second.state, byId.second.duration], ['soldOut', 0])
  assert.deepEqual([byId.later.state, byId.later.sold], ['upcoming', 0])
  assert.equal(byId.closed.state, 'ended')

  assert.deepEqual([30_500, 192_000, 2_700_000, 183_600_000].map(formatMinutes), ['30 秒', '3.2 分鐘', '45 分鐘', '3,060 分鐘'])
  assert.equal(formatMinutes(null), '—')
  assert.equal(formatRoughDuration(7_500_000), '2 小時 5 分')
  assert.equal(formatRoughDuration(183_600_000), '2 天 3 小時')
  assert.equal(formatMoment(open), '11/5 12:00')
  assert.equal(formatMoment(at('2026-11-05T12:03:12+08:00'), { seconds: true, sameDayAs: open }), '12:03:12')
  assert.equal(formatMoment(at('2026-11-06T00:30:05+08:00'), { seconds: true, sameDayAs: open }), '11/6 00:30:05')
})

test('numbers are formatted for tiles, tables and axes', () => {
  assert.equal(formatCurrency(1284600), 'NT$ 1,284,600')
  assert.equal(formatCurrency(null), '—')
  assert.equal(formatCount(1432.4), '1,432')
  assert.equal(formatPercent(0.125), '12.5%')
  assert.equal(formatDecimal(1.25), '1.25')
  assert.deepEqual([0, 950, 1000, 1200, 12000, 1250000].map(formatCompact), ['0', '950', '1K', '1.2K', '12K', '1.3M'])
  assert.deepEqual(niceTicks(1800), [0, 500, 1000, 1500, 2000])
  assert.deepEqual(niceTicks(3, { integer: true }), [0, 1, 2, 3])
  assert.deepEqual(niceTicks(0), [0, 1])
})
