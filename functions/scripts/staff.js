// 帳號管理 from the terminal, for developers: invite a 友校幹部 (manager),
// 建班幹部 (admin), 舞會總副召 (super_admin) or 開發者 (developer), or list
// the staff accounts. The invite is the one 帳號管理 (/admin/account) makes,
// pendingUsers/{email}; it becomes the account (users/{uid}) the first time
// that Google account signs in on the site.
//
// Run on your own computer, from the repository root:
//
//   gcloud auth application-default login         once, as your 開發者 Google account
//   yarn --cwd functions install                    once
//   yarn staff                                      asks for the email, role and name
//   yarn staff add someone@gmail.com super_admin 王小明
//   yarn staff list
//
// It writes with the Admin SDK, which the Firestore rules do not check, so it
// checks the one thing they would ask of an invite for any role: that the
// Google account it runs as is a 開發者 (users/{uid}.role == 'developer').
// Anyone whose own Google credentials reach the project's Firestore could
// write the invite without the tool; the check keeps the tool itself to
// developers, and each invite is recorded in systemLogs (type staff.invite)
// with who made it.
//
// With FIRESTORE_EMULATOR_HOST set it works on the emulator instead, and
// --as <email> says which developer you are, since there is no sign-in.
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { applicationDefault, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'

import { SITE_URL } from '../lib/constants.js'
import { ROLE_RANK, STAFF_ROLES, roleLabel } from '../../src/data/roles.js'

const USAGE = `Staff accounts (帳號管理) from the terminal. Developers only.

  yarn staff                                  asks for the email, role and name
  yarn staff add <email> <role> [name]        invites one account
  yarn staff list                             lists the accounts and invites

Roles:
${STAFF_ROLES.map((r) => `  ${r.rank}  ${r.value.padEnd(13)}${r.label}`).join('\n')}
  (the number, the role or its Chinese name all work)

Options:
  --project <id>   Firebase project (default: the one in .firebaserc)
  --yes, -y        do not ask before inviting
  --as <email>     with the Firestore emulator only: the developer you act as

Sign in first, as a Google account that is a 開發者 on the site:
  gcloud auth application-default login`

const ADD_COMMANDS = new Set(['add', 'create', 'invite'])
const LIST_COMMANDS = new Set(['list', 'ls'])

export class UsageError extends Error {}

// As 帳號管理 checks it, plus what a Firestore document id cannot hold;
// lower case, as pendingUsers/{email} is keyed. '' when not an email.
export function cleanEmail(value) {
  const email = String(value ?? '').trim().toLowerCase()
  if (email.length > 254 || email.includes('/')) return ''
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : ''
}

// 'super_admin', 'super-admin', 'SuperAdmin', '舞會總副召' or 3, and 'dev'
// for developer, all name a role; '' for anything else
export function parseRole(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  const key = text.toLowerCase().replace(/[\s_-]/g, '')
  const role = STAFF_ROLES.find((r) => String(r.rank) === text || r.label === text || r.value.replace(/_/g, '') === key)
  if (role) return role.value
  return key === 'dev' ? 'developer' : ''
}

// The command line: { command: 'add' | 'list' | 'help', email, role, name,
// project, yes, as }. A missing email, role or name is '' (asked for when
// the terminal can answer); one given but not valid is a UsageError.
export function parseArgs(argv) {
  const options = { project: '', yes: false, as: '' }
  const words = []
  let help = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const [flag, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, null]
    if (flag === '--help' || flag === '-h') help = true
    else if (flag === '--yes' || flag === '-y') options.yes = true
    else if (flag === '--project' || flag === '-P' || flag === '--as') {
      const value = inline ?? argv[++i]
      if (!value || value.startsWith('-')) throw new UsageError(`${flag} needs a value`)
      options[flag === '--as' ? 'as' : 'project'] = value
    } else if (arg.startsWith('-') && arg.length > 1) throw new UsageError(`Unknown option ${arg}`)
    else words.push(arg)
  }

  if (help || words[0] === 'help') return { command: 'help', email: '', role: '', name: '', ...options }

  // `yarn staff someone@gmail.com admin` is an add without the word
  let command = 'add'
  if (words.length && (ADD_COMMANDS.has(words[0]) || LIST_COMMANDS.has(words[0]))) {
    command = LIST_COMMANDS.has(words[0]) ? 'list' : 'add'
    words.shift()
  } else if (words.length && !words[0].includes('@')) {
    throw new UsageError(`Unknown command ${words[0]}`)
  }

  if (command === 'list') {
    if (words.length) throw new UsageError('list takes no arguments')
    return { command, email: '', role: '', name: '', ...options }
  }

  const [emailWord = '', roleWord = '', ...nameWords] = words
  const email = cleanEmail(emailWord)
  if (emailWord && !email) throw new UsageError(`Not an email: ${emailWord}`)
  const role = parseRole(roleWord)
  if (roleWord && !role) throw new UsageError(`Not a role: ${roleWord} (use ${STAFF_ROLES.map((r) => r.value).join(', ')})`)
  return { command, email, role, name: nameWords.join(' ').trim(), ...options }
}

// pendingUsers/{email}, exactly as 帳號管理 writes it: activation copies the
// role, name and createdAt into users/{uid} (staffAccountService.js), and
// the rules check the role and name against it
export function inviteRecord({ email, name, role }, now = new Date()) {
  return { email, name: name || '', role, createdAt: now.toISOString() }
}

// staff: [{ id, email, name, displayName, role, pending }], from loadStaff
export function findAccount(staff, email) {
  return staff.find((s) => String(s.email || s.id).toLowerCase() === email) || null
}

// CJK letters take two columns in a terminal
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u
const widthOf = (text) => [...text].reduce((sum, char) => sum + (WIDE.test(char) ? 2 : 1), 0)
const pad = (text, width) => text + ' '.repeat(Math.max(0, width - widthOf(text)))

// Highest role first, then activated before invited, then by email
export function formatStaffList(staff) {
  if (!staff.length) return 'No staff accounts or invites.'
  const rows = [...staff]
    .sort((a, b) => (ROLE_RANK[b.role] || 0) - (ROLE_RANK[a.role] || 0) || Number(a.pending) - Number(b.pending) || String(a.email).localeCompare(String(b.email)))
    .map((s) => [roleLabel(s.role), s.role || '', s.pending ? '待啟用' : '已啟用', s.email || s.id, s.name || s.displayName || ''])
  const header = ['角色', 'role', '狀態', 'email', '名稱']
  const widths = header.map((_, column) => Math.max(...[header, ...rows].map((row) => widthOf(row[column]))))
  const line = (row) => row.map((cell, column) => (column === row.length - 1 ? cell : pad(cell, widths[column]))).join('  ').trimEnd()
  const counts = STAFF_ROLES.map((r) => [r, staff.filter((s) => s.role === r.value).length])
    .filter(([, count]) => count)
    .reverse()
    .map(([r, count]) => `${r.label} ${count}`)
  return [line(header), ...rows.map(line), '', `${staff.length} in all: ${counts.join('、')}`].join('\n')
}

// --project, else the environment's, else .firebaserc's default
export function resolveProject(option, env = process.env) {
  if (option) return option
  if (env.GOOGLE_CLOUD_PROJECT || env.GCLOUD_PROJECT) return env.GOOGLE_CLOUD_PROJECT || env.GCLOUD_PROJECT
  try {
    const firebaserc = JSON.parse(readFileSync(new URL('../../.firebaserc', import.meta.url), 'utf8'))
    return firebaserc.projects?.default || ''
  } catch {
    return ''
  }
}

// The Google account the Application Default Credentials belong to: the
// email in the access token, as Google reads it back
async function credentialEmail(credential) {
  let token
  try {
    token = (await credential.getAccessToken()).access_token
  } catch (error) {
    throw new Error(`No Google sign-in found (${String(error?.message || error).split('\n')[0]}).\nSign in as your 開發者 account first:\n  gcloud auth application-default login`)
  }
  const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`)
  const info = await response.json().catch(() => ({}))
  if (!response.ok || !info.email) {
    throw new Error('Could not tell which Google account you are signed in as (the sign-in has no email).\nSign in again:\n  gcloud auth application-default login')
  }
  if (String(info.email_verified) !== 'true') throw new Error(`${info.email} is not a verified Google account.`)
  return String(info.email).toLowerCase()
}

async function loadStaff(db) {
  const [users, pending] = await Promise.all([db.collection('users').get(), db.collection('pendingUsers').get()])
  return [
    ...users.docs.map((d) => ({ ...d.data(), id: d.id, uid: d.id, pending: false })),
    ...pending.docs.map((d) => ({ ...d.data(), id: d.id, email: d.data().email || d.id, pending: true }))
  ]
}

function terminal() {
  let rl = null
  return {
    async ask(question) {
      if (!rl) {
        rl = createInterface({ input: process.stdin, output: process.stdout })
        rl.on('SIGINT', () => {
          rl.close()
          console.log('')
          process.exit(130)
        })
      }
      return (await rl.question(question)).trim()
    },
    close() {
      rl?.close()
    }
  }
}

async function askUntil(io, question, read, invalid) {
  for (let tries = 0; tries < 5; tries++) {
    const value = read(await io.ask(question))
    if (value) return value
    console.log(invalid)
  }
  throw new UsageError('Too many tries')
}

async function addStaff(db, staff, operator, args, io, projectId) {
  const interactive = process.stdin.isTTY
  if ((!args.email || !args.role) && !interactive) {
    throw new UsageError('Give the email and role: yarn staff add <email> <role> [name]')
  }

  const email = args.email || (await askUntil(io, 'Email: ', cleanEmail, '  Not an email; try again.'))
  const existing = findAccount(staff, email)
  if (existing) {
    const what = existing.pending ? 'already has an invite' : 'is already a staff account'
    throw new Error(`${email} ${what}, as ${roleLabel(existing.role)} (${existing.role}).\nChange or delete it in 帳號管理: ${SITE_URL}/admin/account`)
  }

  let role = args.role
  if (!role) {
    console.log('Role:')
    for (const r of STAFF_ROLES) console.log(`  ${r.rank}  ${r.value.padEnd(13)}${r.label}`)
    role = await askUntil(io, `Choose 1-${STAFF_ROLES.length}: `, parseRole, '  Not a role; type its number.')
  }
  const name = args.email && args.role ? args.name : args.name || (await io.ask('Name (shown on the site, optional): '))

  const record = inviteRecord({ email, name, role })
  if (!args.yes) {
    if (!interactive) throw new UsageError('Add --yes to invite without being asked')
    console.log(`\nInvite ${email} as ${roleLabel(role)} (${role})${name ? `, named ${name}` : ''}, in ${projectId}?`)
    const answer = await io.ask('Type y to invite: ')
    if (!/^y(es)?$/i.test(answer)) {
      console.log('Nothing was changed.')
      return
    }
  }

  // create(), not set(): an invite made meanwhile, here or in 帳號管理, fails
  // the batch instead of being replaced
  const batch = db.batch()
  batch.create(db.doc(`pendingUsers/${email}`), record)
  batch.create(db.collection('systemLogs').doc(), {
    type: 'staff.invite',
    source: 'cli',
    email,
    role,
    name: record.name,
    actorUid: operator.uid,
    actorName: operator.name || operator.displayName || operator.email,
    actorEmail: operator.email,
    occurredAt: FieldValue.serverTimestamp()
  })
  try {
    await batch.commit()
  } catch (error) {
    // 6: ALREADY_EXISTS
    if (error.code === 6) throw new Error(`${email} was invited meanwhile; nothing was changed. See: yarn staff list`)
    throw error
  }

  console.log(`\nInvited ${email} as ${roleLabel(role)} (${role}).`)
  console.log(`They sign in with Google as ${email} on ${SITE_URL}/login; that makes the account.`)
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  if (args.command === 'help') {
    console.log(USAGE)
    return
  }

  const emulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST)
  if (args.as && !emulator) throw new UsageError('--as works only with the Firestore emulator (FIRESTORE_EMULATOR_HOST)')
  if (emulator && !cleanEmail(args.as)) throw new UsageError('With the emulator, say which developer you are: --as <email>')

  const projectId = resolveProject(args.project)
  if (!projectId) throw new UsageError('No Firebase project: add --project <id>')

  const credential = emulator ? null : applicationDefault()
  initializeApp({ projectId, ...(credential ? { credential } : {}) })
  const db = getFirestore()

  console.log(`Project ${projectId}${emulator ? ` (emulator at ${process.env.FIRESTORE_EMULATOR_HOST})` : ''}`)
  const operatorEmail = emulator ? cleanEmail(args.as) : await credentialEmail(credential)
  const staff = await loadStaff(db)
  const operator = staff.find((s) => !s.pending && String(s.email).toLowerCase() === operatorEmail && s.role === 'developer')
  console.log(`Signed in as ${operatorEmail}`)
  if (!operator) {
    const account = staff.find((s) => !s.pending && String(s.email).toLowerCase() === operatorEmail)
    const now = account ? `a ${roleLabel(account.role)} (${account.role})` : 'not a staff account'
    throw new Error(`Only a 開發者 (developer) may use this tool; ${operatorEmail} is ${now} in ${projectId}.\nSign in as your developer account: gcloud auth application-default login`)
  }

  if (args.command === 'list') {
    console.log('')
    console.log(formatStaffList(staff))
    return
  }

  const io = terminal()
  try {
    await addStaff(db, staff, operator, args, io, projectId)
  } finally {
    io.close()
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then(
    () => process.exit(0),
    (error) => {
      console.error(error instanceof UsageError ? `${error.message}\nSee: yarn staff --help` : error.message || error)
      process.exit(error instanceof UsageError ? 2 : 1)
    }
  )
}
