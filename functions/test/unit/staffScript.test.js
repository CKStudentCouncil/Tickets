// scripts/staff.js (yarn staff): what it reads off the command line, and the
// invite it writes. The Firestore side runs by hand against the emulator
// (FIRESTORE_EMULATOR_HOST=… yarn staff … --as <developer email>).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { UsageError, cleanEmail, findAccount, formatStaffList, inviteRecord, parseArgs, parseRole, resolveProject } from '../../scripts/staff.js'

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
    ['developer', 'developer'], ['dev', 'developer'], ['4', 'developer'], ['開發者', 'developer']
  ]) {
    assert.equal(parseRole(input), role, input)
  }
  for (const bad of ['', '0', '5', 'owner', 'super', null]) assert.equal(parseRole(bad), '', String(bad))
})

test('add takes the email, the role and the rest as the name', () => {
  assert.deepEqual(parseArgs(['add', 'A@B.com', 'super_admin', '王', '小明']), {
    command: 'add', email: 'a@b.com', role: 'super_admin', name: '王 小明', project: '', yes: false, as: ''
  })
  // `add` may be left out, and create / invite mean add
  assert.equal(parseArgs(['a@b.com', 'admin']).command, 'add')
  assert.equal(parseArgs(['create', 'a@b.com', '1']).role, 'manager')
  assert.equal(parseArgs(['invite', 'a@b.com', 'dev']).role, 'developer')
  // nothing given: asked for in the terminal
  assert.deepEqual(parseArgs([]), { command: 'add', email: '', role: '', name: '', project: '', yes: false, as: '' })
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
    ['add', 'a@b.com', 'owner'],
    ['remove', 'a@b.com'],
    ['list', 'extra'],
    ['--project'],
    ['--project', '--yes'],
    ['--force']
  ]) {
    assert.throws(() => parseArgs(argv), UsageError, argv.join(' '))
  }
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
