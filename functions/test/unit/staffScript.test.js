// scripts/staff.js (yarn staff): what it reads off the command line, and the
// invite it writes. The Firestore side runs by hand against the emulator
// (FIRESTORE_EMULATOR_HOST=… yarn staff … --as <developer email>).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { UsageError, cleanEmail, findAccount, formatPeople, formatStaffList, inviteRecord, parseArgs, parseNameList, parsePeopleList, parsePeopleWords, parseRole, peopleToName, planInvites, resolveProject, splitNames } from '../../scripts/staff.js'

test('emails are lower-cased and checked as 帳號管理 checks them', () => {
  assert.equal(cleanEmail('  Someone@Gmail.COM '), 'someone@gmail.com')
  assert.equal(cleanEmail('a@b.co'), 'a@b.co')
  for (const bad of ['', null, 'someone', 'a@b', 'a b@c.d', 'a/b@c.d', `${'a'.repeat(250)}@b.co`]) {
    assert.equal(cleanEmail(bad), '', String(bad))
  }
})

test('a role is named by its value, its number or its Chinese name', () => {
  for (const [input, role] of [
    ['manager', 'manager'], ['1', 'manager'], ['友校幹部', 'manager'],
    ['admin', 'admin'], ['ADMIN', 'admin'], ['2', 'admin'], ['建班幹部', 'admin'],
    ['super_admin', 'super_admin'], ['super-admin', 'super_admin'], ['SuperAdmin', 'super_admin'], ['3', 'super_admin'], ['舞會總副召', 'super_admin'],
    ['developer', 'developer'], ['4', 'developer'], ['開發者', 'developer']
  ]) {
    assert.equal(parseRole(input), role, input)
  }
  // no shorter names: Dev may be someone's name
  for (const bad of ['', '0', '5', 'owner', 'super', 'dev', 'Dev', 'Admins', null]) assert.equal(parseRole(bad), '', String(bad))
})

const ARGS = { command: 'add', people: [], role: '', file: '', project: '', yes: false, as: '' }

test('add takes each email with its name after it, and the role anywhere', () => {
  assert.deepEqual(parseArgs(['add', 'A@B.com', '王小明', 'c@d.com', 'Lin', 'Amy', 'e@f.com', 'admin']), {
    ...ARGS,
    people: [{ email: 'a@b.com', name: '王小明' }, { email: 'c@d.com', name: 'Lin Amy' }, { email: 'e@f.com', name: '' }],
    role: 'admin'
  })
  // the role first, or right after a single email with the name last
  assert.deepEqual(parseArgs(['add', '舞會總副召', 'a@b.com', '王小明']).people, [{ email: 'a@b.com', name: '王小明' }])
  assert.deepEqual(parseArgs(['add', 'a@b.com', 'super_admin', '王', '小明']), {
    ...ARGS, people: [{ email: 'a@b.com', name: '王 小明' }], role: 'super_admin'
  })
  // `add` may be left out, and create / invite mean add
  assert.equal(parseArgs(['a@b.com', 'admin']).role, 'admin')
  assert.equal(parseArgs(['admin', 'a@b.com']).role, 'admin')
  assert.equal(parseArgs(['create', 'a@b.com', '1']).role, 'manager')
  assert.equal(parseArgs(['invite', 'a@b.com', 'developer']).role, 'developer')
  // nothing given: asked for in the terminal
  assert.deepEqual(parseArgs([]), ARGS)
  // the role alone: the emails are asked for
  assert.deepEqual(parseArgs(['add', 'admin']), { ...ARGS, role: 'admin' })
})

test('a line of emails and names: commas and 、 part words as spaces do', () => {
  assert.deepEqual(parsePeopleWords(['a@b.com 王小明, C@D.com Lin Amy、e@f.com,g@h.com；管理 admin']), {
    people: [
      { email: 'a@b.com', name: '王小明' },
      { email: 'c@d.com', name: 'Lin Amy' },
      { email: 'e@f.com', name: '' },
      { email: 'g@h.com', name: '管理' }
    ],
    role: 'admin'
  })
  // the same email twice counts once, keeping the name it was given
  assert.deepEqual(parsePeopleWords(['a@b.com', 'a@b.com', '王小明', 'a@b.com']).people, [{ email: 'a@b.com', name: '王小明' }])
  // the same role twice is one role
  assert.equal(parsePeopleWords(['admin', 'a@b.com', '建班幹部']).role, 'admin')
  assert.deepEqual(parsePeopleWords(['']), { people: [], role: '' })
})

test('a list file is named with --file, with or without a role for its lines', () => {
  assert.deepEqual(parseArgs(['add', '--file', 'people.csv']), { ...ARGS, file: 'people.csv' })
  assert.equal(parseArgs(['add', '-f', 'p.txt', 'manager']).role, 'manager')
  assert.equal(parseArgs(['--file=p.csv']).file, 'p.csv')
})

test('options go anywhere, with or without =', () => {
  const args = parseArgs(['--project', 'demo', 'add', 'a@b.com', '-y', 'admin', '--as=dev@b.com'])
  assert.deepEqual([args.project, args.yes, args.as, args.role], ['demo', true, 'dev@b.com', 'admin'])
  assert.equal(parseArgs(['list', '--project=x']).project, 'x')
  assert.equal(parseArgs(['ls']).command, 'list')
  assert.equal(parseArgs(['--help']).command, 'help')
  assert.equal(parseArgs(['help']).command, 'help')
})

test('what cannot be meant is refused rather than guessed', () => {
  for (const argv of [
    ['add', 'not-an-email', 'admin'],
    ['add', 'a@b', 'admin'],
    ['add', 'owner', 'a@b.com'],
    ['add', '王小明', 'a@b.com', 'admin'],
    ['add', 'a@b.com', 'admin', 'c@d.com', 'manager'],
    ['add', 'a@b.com', '王小明', 'a@b.com', '陳大文', 'admin'],
    ['add', 'a@b.com', '--file', 'p.csv'],
    ['add', '--file', 'p.csv', 'admin', '王小明'],
    ['remove', 'a@b.com'],
    ['list', 'extra'],
    ['list', '--file', 'p.csv'],
    ['--project'],
    ['--file', '--yes'],
    ['--force']
  ]) {
    assert.throws(() => parseArgs(argv), UsageError, argv.join(' '))
  }
})

test('the names line: between commas, else between spaces, one a person', () => {
  assert.deepEqual(parseNameList('王小明, Lin Amy，陳大文', 3), ['王小明', 'Lin Amy', '陳大文'])
  assert.deepEqual(parseNameList('王小明 陳大文 林小美', 3), ['王小明', '陳大文', '林小美'])
  assert.deepEqual(parseNameList('王小明,,林小美', 3), ['王小明', '', '林小美'])
  assert.deepEqual(parseNameList('  ', 2), ['', ''])
  // one person: the whole line, spaces and all
  assert.deepEqual(parseNameList('Lin Amy', 1), ['Lin Amy'])
  // a name too many or too few is asked again
  assert.equal(parseNameList('Lin Amy, 陳大文', 3), null)
  assert.equal(parseNameList('Lin Amy 陳大文', 2), null)
  assert.deepEqual(splitNames('Lin Amy 陳大文'), ['Lin', 'Amy', '陳大文'])
  assert.deepEqual(splitNames(''), [])
})

const TAB = String.fromCharCode(9)

test('a list file: CSV, spreadsheet cells or words, one person a line', () => {
  const { people, errors } = parsePeopleList([
    '# 2026 舞會幹部',
    'Sa@Example.com, super_admin, 王小明',
    '"adm@example.com","建班幹部","Lin, Amy"',
    ['mgr@example.com', '1', '友校 幹部'].join(TAB),
    '',
    'dev@example.com developer Chris Sun',
    'plain@example.com，admin，陳大文',
    'only@example.com 2'
  ].join('\r\n'))
  assert.deepEqual(errors, [])
  assert.deepEqual(people, [
    { email: 'sa@example.com', role: 'super_admin', name: '王小明', line: 2 },
    { email: 'adm@example.com', role: 'admin', name: 'Lin, Amy', line: 3 },
    { email: 'mgr@example.com', role: 'manager', name: '友校 幹部', line: 4 },
    { email: 'dev@example.com', role: 'developer', name: 'Chris Sun', line: 6 },
    { email: 'plain@example.com', role: 'admin', name: '陳大文', line: 7 },
    { email: 'only@example.com', role: 'admin', name: '', line: 8 }
  ])
})

test('a header line picks the columns, in any order', () => {
  const bom = String.fromCharCode(0xfeff)
  const { people, errors } = parsePeopleList(`${bom}姓名,信箱,班級,角色\n王小明,A@b.com,205,舞會總副召\n陳大文,c@d.com,301,\n`, 'manager')
  assert.deepEqual(errors, [])
  assert.deepEqual(people, [
    { email: 'a@b.com', role: 'super_admin', name: '王小明', line: 2 },
    { email: 'c@d.com', role: 'manager', name: '陳大文', line: 3 }
  ])
  // a header with no role column: every line takes the role given
  assert.deepEqual(parsePeopleList('email\na@b.com\nc@d.com', 'admin').people.map((p) => p.role), ['admin', 'admin'])
})

test('without a role on a line, the one given after the file is used', () => {
  const { people } = parsePeopleList('a@b.com\nc@d.com,,陳大文\ne@f.com 王小明\ng@h.com super_admin 林', 'admin')
  assert.deepEqual(people.map((p) => [p.email, p.role, p.name]), [
    ['a@b.com', 'admin', ''],
    ['c@d.com', 'admin', '陳大文'],
    ['e@f.com', 'admin', '王小明'],
    ['g@h.com', 'super_admin', '林']
  ])
})

test('every mistake in a list file is reported, by line', () => {
  const { errors } = parsePeopleList([
    'a@b.com, admin',
    'not-an-email, admin',
    'c@d.com, boss',
    'e@f.com',
    'g@h.com 王小明',
    'a@b.com, manager',
    'a@b.com, admin',
    'i@j.com, admin, 名, 205',
    ', admin'
  ].join('\n'))
  assert.deepEqual(errors, [
    'line 2: not an email: not-an-email',
    'line 3: not a role: boss',
    'line 4: no role (add one, or give one after the file: --file <list> admin)',
    'line 5: not a role: 王小明',
    'line 6: a@b.com is also on line 1, with another role or name',
    'line 8: more than 3 columns; start the file with a line naming them (email, role, name)',
    'line 9: not an email: (empty)'
  ])
})

test('those who already have an account or an invite are left out', () => {
  const staff = [
    { id: 'uid1', email: 'dev@b.com', role: 'developer', pending: false },
    { id: 'invited@b.com', email: 'invited@b.com', role: 'admin', pending: true }
  ]
  const { invite, skip } = planInvites(
    [{ email: 'new@b.com', role: 'admin' }, { email: 'invited@b.com', role: 'manager' }, { email: 'dev@b.com', role: 'admin' }],
    staff
  )
  assert.deepEqual(invite.map((p) => p.email), ['new@b.com'])
  assert.deepEqual(skip.map((p) => [p.email, p.existing.role]), [['invited@b.com', 'admin'], ['dev@b.com', 'developer']])
})

test('names are asked for, on one line, only when none came with the emails', () => {
  const staff = [{ id: 'uid1', email: 'old@b.com', role: 'admin', pending: false }]
  const people = (...list) => list.map(([email, name = '']) => ({ email, name }))
  const emailsOf = (list) => list.map((p) => p.email)

  // emails typed at the prompt: everyone new, also one
  assert.deepEqual(emailsOf(peopleToName(true, people(['a@b.com'], ['old@b.com'], ['c@d.com']), staff, true)), ['a@b.com', 'c@d.com'])
  assert.deepEqual(emailsOf(peopleToName(true, people(['a@b.com']), staff, true)), ['a@b.com'])
  // a name came with one of them: no names question
  assert.deepEqual(peopleToName(true, people(['a@b.com', '王小明'], ['c@d.com']), staff, true), [])
  // all on the command line, or no terminal, or everyone already there
  assert.deepEqual(peopleToName(false, people(['a@b.com'], ['c@d.com']), staff, true), [])
  assert.deepEqual(peopleToName(true, people(['a@b.com'], ['c@d.com']), staff, false), [])
  assert.deepEqual(peopleToName(true, people(['old@b.com']), staff, true), [])
})

test('the people about to be invited are shown lined up', () => {
  const lines = formatPeople([
    { email: 'a@b.com', role: 'super_admin', name: '王小明' },
    { email: 'long.name@b.com', role: 'manager', name: '' }
  ]).split('\n')
  assert.deepEqual(lines, ['  舞會總副召  super_admin  a@b.com          王小明', '  友校幹部    manager      long.name@b.com'])
})

test('the invite is what 帳號管理 writes to pendingUsers/{email}', () => {
  const now = new Date('2026-12-13T08:00:00Z')
  assert.deepEqual(inviteRecord({ email: 'a@b.com', name: '王小明', role: 'super_admin' }, now), {
    email: 'a@b.com', name: '王小明', role: 'super_admin', createdAt: '2026-12-13T08:00:00.000Z'
  })
  // activation compares the name with the invite's, so it is always there
  assert.equal(inviteRecord({ email: 'a@b.com', role: 'admin' }, now).name, '')
})

test('an email already used, by an account or an invite, is found', () => {
  const staff = [
    { id: 'uid1', email: 'Dev@B.com', role: 'developer', pending: false },
    { id: 'invited@b.com', email: 'invited@b.com', role: 'admin', pending: true }
  ]
  assert.equal(findAccount(staff, 'dev@b.com').id, 'uid1')
  assert.equal(findAccount(staff, 'invited@b.com').pending, true)
  assert.equal(findAccount(staff, 'new@b.com'), null)
})

test('the list puts the highest role first and counts each', () => {
  const text = formatStaffList([
    { email: 'm@b.com', role: 'manager', pending: true },
    { email: 'd@b.com', role: 'developer', name: '開發者甲', pending: false },
    { email: 's@b.com', role: 'super_admin', pending: true },
    { email: 'a@b.com', role: 'super_admin', displayName: 'Google Name', pending: false }
  ])
  const lines = text.split('\n')
  assert.deepEqual(lines.slice(1, 5).map((line) => line.split(/\s+/)[3]), ['d@b.com', 'a@b.com', 's@b.com', 'm@b.com'])
  assert.match(lines[2], /已啟用.*Google Name$/)
  assert.match(lines[3], /待啟用/)
  assert.equal(lines.at(-1), '4 in all: 開發者 1、舞會總副召 2、友校幹部 1')
  // the email column starts at one terminal column, although the role
  // names are double width (two columns a CJK letter)
  const columns = (text) => [...text].reduce((sum, char) => sum + (/[一-鿿]/.test(char) ? 2 : 1), 0)
  const emailColumn = (line) => columns(line.slice(0, line.indexOf(line.split(/\s+/)[3])))
  assert.equal(new Set(lines.slice(0, 5).map(emailColumn)).size, 1)
  assert.equal(formatStaffList([]), 'No staff accounts or invites.')
})

test('the project is --project, else the environment, else .firebaserc', () => {
  assert.equal(resolveProject('mine', { GOOGLE_CLOUD_PROJECT: 'env' }), 'mine')
  assert.equal(resolveProject('', { GOOGLE_CLOUD_PROJECT: 'env' }), 'env')
  assert.equal(resolveProject('', { GCLOUD_PROJECT: 'old' }), 'old')
  assert.equal(resolveProject('', {}), 'cksc-ticket')
})
