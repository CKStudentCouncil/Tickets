// 帳號管理 from the terminal, for developers: invite 友校幹部 (manager),
// 建班幹部 (admin), 舞會總副召 (super_admin) or 開發者 (developer), one or
// many at a time, or list the staff accounts. Each invite is the one 帳號管理
// (/admin/account) makes, pendingUsers/{email}; it becomes the account
// (users/{uid}) the first time that Google account signs in on the site.
//
// Run on your own computer, from the repository root:
//
//   gcloud auth application-default login         once, as your 開發者 Google account
//   yarn --cwd functions install                    once
//   yarn staff                                      asks for the emails, role and name
//   yarn staff add someone@gmail.com super_admin 王小明
//   yarn staff add a@gmail.com b@gmail.com c@gmail.com admin   asks each name
//   yarn staff add --file people.csv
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

  yarn staff                                  asks for the emails, role and names
  yarn staff add <email> <role> [name]        invites one person
  yarn staff add <email> <email>... <role>    invites several, all with that role,
                                              and asks each one's name
  yarn staff add --file <list> [role]         invites everyone in a list file
  yarn staff list                             lists the accounts and invites

Roles:
${STAFF_ROLES.map((r) => `  ${r.rank}  ${r.value.padEnd(13)}${r.label}`).join('\n')}
  (the number, the role or its Chinese name all work)

A list file has one person a line: email, role, name. Separate them with
commas or tabs (a CSV, or cells copied from a spreadsheet) or with spaces.
The name is optional, and so is the role when one is given after the file.
A first line naming the columns (email, role, name) lets them come in any
order. Lines starting with # are skipped.

  someone@gmail.com, super_admin, 王小明
  other@gmail.com, admin

Options:
  --file, -f <path>  the list file
  --project <id>     Firebase project (default: the one in .firebaserc)
  --yes, -y          do not ask before inviting
  --as <email>       with the Firestore emulator only: the developer you act as

Sign in first, as a Google account that is a 開發者 on the site:
  gcloud auth application-default login`

const ADD_COMMANDS = new Set(['add', 'create', 'invite'])
const LIST_COMMANDS = new Set(['list', 'ls'])
const VALUE_OPTIONS = { '--project': 'project', '-P': 'project', '--as': 'as', '--file': 'file', '-f': 'file' }

export class UsageError extends Error {}

// As 帳號管理 checks it, plus what a Firestore document id cannot hold;
// lower case, as pendingUsers/{email} is keyed. '' when not an email.
export function cleanEmail(value) {
  const email = String(value ?? '').trim().toLowerCase()
  if (email.length > 254 || email.includes('/')) return ''
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : ''
}

// Emails typed or pasted together, between spaces, commas, semicolons or 、:
// { emails (cleaned, each once), invalid (the words that are not emails) }
export function parseEmailList(text) {
  const words = String(text ?? '').split(/[\s,;，；、]+/).filter(Boolean)
  const emails = [...new Set(words.map(cleanEmail).filter(Boolean))]
  return { emails, invalid: words.filter((word) => !cleanEmail(word)) }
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

// The command line: { command: 'add' | 'list' | 'help', emails, role, name,
// file, project, yes, as }. For add, the emails come first, then the role,
// then the name; what is missing is empty (asked for when the terminal can
// answer), and what is given but not valid is a UsageError.
export function parseArgs(argv) {
  const options = { file: '', project: '', yes: false, as: '' }
  const words = []
  let help = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const [flag, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, null]
    if (flag === '--help' || flag === '-h') help = true
    else if (flag === '--yes' || flag === '-y') options.yes = true
    else if (Object.hasOwn(VALUE_OPTIONS, flag)) {
      const value = inline ?? argv[++i]
      if (!value || value.startsWith('-')) throw new UsageError(`${flag} needs a value`)
      options[VALUE_OPTIONS[flag]] = value
    } else if (arg.startsWith('-') && arg.length > 1) throw new UsageError(`Unknown option ${arg}`)
    else words.push(arg)
  }

  const none = { emails: [], role: '', name: '' }
  if (help || words[0] === 'help') return { command: 'help', ...none, ...options }

  // `yarn staff someone@gmail.com admin` is an add without the word
  let command = 'add'
  if (words.length && (ADD_COMMANDS.has(words[0]) || LIST_COMMANDS.has(words[0]))) {
    command = LIST_COMMANDS.has(words[0]) ? 'list' : 'add'
    words.shift()
  } else if (words.length && !words[0].includes('@')) {
    throw new UsageError(`Unknown command ${words[0]}`)
  }

  if (command === 'list') {
    if (words.length || options.file) throw new UsageError('list takes no arguments')
    return { command, ...none, ...options }
  }

  // emails, also several in one word: a@b.com,c@d.com
  const emails = []
  while (words.length && words[0].includes('@')) {
    const { emails: found, invalid } = parseEmailList(words.shift())
    if (invalid.length) throw new UsageError(`Not an email: ${invalid.join(' ')}`)
    emails.push(...found)
  }

  const [roleWord = '', ...nameWords] = words
  const role = parseRole(roleWord)
  if (roleWord && !role) throw new UsageError(`Not a role: ${roleWord} (use ${STAFF_ROLES.map((r) => r.value).join(', ')})`)
  if (nameWords.some((word) => word.includes('@'))) throw new UsageError('Put every email before the role')
  const name = nameWords.join(' ').trim()

  if (options.file && emails.length) throw new UsageError('Give the emails on the command line or in --file, not both')
  if (options.file && name) throw new UsageError('With --file, the names go in the file')
  if (name && emails.length > 1) throw new UsageError('A name goes with one email; for several, each name is asked for (or list them in a file: --file)')
  return { command, emails: [...new Set(emails)], role, name, ...options }
}

const TAB = String.fromCharCode(9)
const BOM = String.fromCharCode(0xfeff)
const isSpaced = (line) => !line.includes(TAB) && !line.includes(',') && !line.includes('，')

// One line of a list file, in cells: by tab, else by comma (with CSV's
// quotes; a full-width comma counts too), else by spaces
function cellsOf(line) {
  if (isSpaced(line)) return line.trim().split(/\s+/)
  const separator = line.includes(TAB) ? TAB : ','

  const cells = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const char = separator === ',' && line[i] === '，' ? ',' : line[i]
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        cell += '"'
        i++
      } else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"' && !cell.trim()) {
      quoted = true
      cell = ''
    } else if (char === separator) {
      cells.push(cell.trim())
      cell = ''
    } else cell += char
  }
  cells.push(cell.trim())
  return cells
}

const HEADER_NAMES = {
  email: ['email', 'e-mail', 'mail', 'gmail', 'email address', '信箱', '電子郵件', '電子信箱'],
  role: ['role', '角色', '身分', '職位'],
  name: ['name', '名稱', '姓名', '名字', '顯示名稱']
}

// The people in a list file (see USAGE), each with the line they are on:
// { people: [{ email, role, name, line }], errors: ['line 3: …'] }.
// defaultRole is for lines without one. The same email twice is kept once
// when both lines agree, and is an error when they do not.
export function parsePeopleList(text, defaultRole = '') {
  const people = []
  const errors = []
  let content = String(text ?? '')
  if (content.startsWith(BOM)) content = content.slice(1)
  let columns = null // { email, role, name } cell indexes, from a header line
  let first = true

  content.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1
    if (!raw.trim() || raw.trim().startsWith('#')) return
    const cells = cellsOf(raw)

    if (first) {
      first = false
      const names = cells.map((cell) => cell.toLowerCase())
      const at = (field) => names.findIndex((name) => HEADER_NAMES[field].includes(name))
      if (at('email') >= 0) {
        columns = { email: at('email'), role: at('role'), name: at('name') }
        return
      }
    }

    let email, roleText, name
    if (columns) {
      email = cells[columns.email] || ''
      roleText = columns.role >= 0 ? cells[columns.role] || '' : ''
      name = columns.name >= 0 ? cells[columns.name] || '' : ''
    } else if (isSpaced(raw)) {
      // email, then the role if the next word is one, and the rest is the name
      const [firstWord = '', second = '', ...rest] = cells
      email = firstWord
      if (parseRole(second) || !defaultRole) {
        roleText = second
        name = rest.join(' ')
      } else {
        roleText = ''
        name = [second, ...rest].join(' ')
      }
    } else {
      if (cells.slice(3).some(Boolean)) {
        errors.push(`line ${line}: more than 3 columns; start the file with a line naming them (email, role, name)`)
        return
      }
      ;[email = '', roleText = '', name = ''] = cells
    }

    const cleaned = cleanEmail(email)
    if (!cleaned) {
      errors.push(`line ${line}: not an email: ${email || '(empty)'}`)
      return
    }
    const role = roleText ? parseRole(roleText) : defaultRole
    if (!role) {
      errors.push(roleText ? `line ${line}: not a role: ${roleText}` : `line ${line}: no role (add one, or give one after the file: --file <list> admin)`)
      return
    }

    const person = { email: cleaned, role, name: name.trim(), line }
    const earlier = people.find((p) => p.email === cleaned)
    if (!earlier) people.push(person)
    else if (earlier.role !== role || earlier.name !== person.name) {
      errors.push(`line ${line}: ${cleaned} is also on line ${earlier.line}, with another role or name`)
    }
  })

  return { people, errors }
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

// Who of `people` gets an invite, and who already has an account or an
// invite (`existing`) and is left as they are
export function planInvites(people, staff) {
  const invite = []
  const skip = []
  for (const person of people) {
    const existing = findAccount(staff, person.email)
    if (existing) skip.push({ ...person, existing })
    else invite.push(person)
  }
  return { invite, skip }
}

// Whose name to ask for in the terminal, one by one: everyone about to be
// invited whose emails were typed at the prompt (or given without a role);
// for emails given on the command line with their role, only when there are
// several (a name on the line goes with one email) and --yes was not given.
// None when the terminal cannot answer or a name was given.
export function emailsToName(args, emails, staff, interactive) {
  if (!interactive || args.name) return []
  const fresh = emails.filter((email) => !findAccount(staff, email))
  if (!args.emails.length || !args.role) return fresh
  return fresh.length > 1 && !args.yes ? fresh : []
}

// CJK letters take two columns in a terminal
const WIDE = [[0x1100, 0x115f], [0x2e80, 0xa4cf], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe30, 0xfe4f], [0xff00, 0xff60], [0xffe0, 0xffe6]]
const widthOf = (text) => [...text].reduce((sum, char) => sum + (WIDE.some(([from, to]) => char.codePointAt(0) >= from && char.codePointAt(0) <= to) ? 2 : 1), 0)
const pad = (text, width) => text + ' '.repeat(Math.max(0, width - widthOf(text)))

// rows of cells in lined-up columns, the last one not padded
function formatTable(rows, indent = '') {
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => widthOf(row[column]))))
  return rows.map((row) => indent + row.map((cell, column) => (column === row.length - 1 ? cell : pad(cell, widths[column]))).join('  ').trimEnd())
}

const byRank = (a, b) => (ROLE_RANK[b.role] || 0) - (ROLE_RANK[a.role] || 0)

// Highest role first, then activated before invited, then by email
export function formatStaffList(staff) {
  if (!staff.length) return 'No staff accounts or invites.'
  const rows = [...staff]
    .sort((a, b) => byRank(a, b) || Number(a.pending) - Number(b.pending) || String(a.email).localeCompare(String(b.email)))
    .map((s) => [roleLabel(s.role), s.role || '', s.pending ? '待啟用' : '已啟用', s.email || s.id, s.name || s.displayName || ''])
  const counts = STAFF_ROLES.map((r) => [r, staff.filter((s) => s.role === r.value).length])
    .filter(([, count]) => count)
    .reverse()
    .map(([r, count]) => `${r.label} ${count}`)
  return [...formatTable([['角色', 'role', '狀態', 'email', '名稱'], ...rows]), '', `${staff.length} in all: ${counts.join('、')}`].join('\n')
}

// The people about to be invited, in the order given
export function formatPeople(people, indent = '  ') {
  return formatTable(people.map((p) => [roleLabel(p.role), p.role, p.email, p.name || '']), indent).join('\n')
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

// Asks until `read` makes something of the answer; `invalid` says why not
async function askUntil(io, question, read, invalid) {
  for (let tries = 0; tries < 5; tries++) {
    const answer = await io.ask(question)
    const value = read(answer)
    if (value) return value
    console.log(typeof invalid === 'function' ? invalid(answer) : invalid)
  }
  throw new UsageError('Too many tries')
}

function readListFile(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    throw new Error(`Cannot read ${path} (${error.code || error.message})`)
  }
}

const accountText = (existing) => `${existing.pending ? 'already invited' : 'already has an account'}, as ${roleLabel(existing.role)} (${existing.role})`

// The people to invite: from the list file, the command line or the terminal
async function gatherPeople(staff, args, io, interactive) {
  if (args.file) {
    const { people, errors } = parsePeopleList(readListFile(args.file), args.role)
    if (errors.length) throw new Error(`Nothing was changed; fix ${args.file} first:\n${errors.map((e) => `  ${e}`).join('\n')}`)
    if (!people.length) throw new Error(`No one is listed in ${args.file}.`)
    return people
  }

  if ((!args.emails.length || !args.role) && !interactive) {
    throw new UsageError('Give the emails and role: yarn staff add <email>... <role> [name], or --file <list>')
  }

  const emails = args.emails.length
    ? args.emails
    : await askUntil(
        io,
        'Email (several: separate them with spaces): ',
        (answer) => {
          const { emails: found, invalid } = parseEmailList(answer)
          return found.length && !invalid.length ? found : null
        },
        (answer) => {
          const { invalid } = parseEmailList(answer)
          return invalid.length ? `  Not an email: ${invalid.join(' ')}; type them again.` : '  Type at least one email.'
        }
      )

  // say so now, before asking for the rest, when no one is left to invite
  const existing = emails.map((email) => findAccount(staff, email))
  if (existing.every(Boolean)) {
    const lines = emails.map((email, i) => `${email} ${accountText(existing[i])}`)
    throw new Error(`${lines.join('\n')}\nChange or delete ${emails.length > 1 ? 'those' : 'it'} in 帳號管理: ${SITE_URL}/admin/account`)
  }

  let role = args.role
  if (!role) {
    console.log(emails.length > 1 ? `Role, for all ${emails.length}:` : 'Role:')
    for (const r of STAFF_ROLES) console.log(`  ${r.rank}  ${r.value.padEnd(13)}${r.label}`)
    role = await askUntil(io, `Choose 1-${STAFF_ROLES.length}: `, parseRole, '  Not a role; type its number.')
  }

  const names = new Map()
  const toName = emailsToName(args, emails, staff, interactive)
  if (emails.length === 1 && toName.length) {
    names.set(toName[0], await io.ask('Name (shown on the site, optional): '))
  } else if (toName.length) {
    console.log('Names, shown on the site (Enter leaves one empty):')
    for (const email of toName) names.set(email, await io.ask(`  ${email}: `))
  }
  return emails.map((email) => ({ email, role, name: args.name || names.get(email) || '' }))
}

// One invite and its log, together. create(), not set(): an invite made
// meanwhile, here or in 帳號管理, fails it with ALREADY_EXISTS instead of
// being replaced
async function writeInvite(db, person, operator) {
  const record = inviteRecord(person)
  const batch = db.batch()
  batch.create(db.doc(`pendingUsers/${person.email}`), record)
  batch.create(db.collection('systemLogs').doc(), {
    type: 'staff.invite',
    source: 'cli',
    email: person.email,
    role: person.role,
    name: record.name,
    actorUid: operator.uid,
    actorName: operator.name || operator.displayName || operator.email,
    actorEmail: operator.email,
    occurredAt: FieldValue.serverTimestamp()
  })
  await batch.commit()
}

// Firestore's gRPC code when create() finds the document already there
const ALREADY_EXISTS = 6

async function addStaff(db, staff, operator, args, io, projectId) {
  const interactive = Boolean(process.stdin.isTTY)
  const people = await gatherPeople(staff, args, io, interactive)
  const { invite, skip } = planInvites(people, staff)

  if (skip.length) {
    console.log(`\nLeft as they are (${skip.length}):`)
    for (const person of skip) console.log(`  ${person.email} ${accountText(person.existing)}`)
    console.log(`  Change or delete those in 帳號管理: ${SITE_URL}/admin/account`)
  }
  if (!invite.length) throw new Error('No one to invite: everyone listed already has an account or an invite.')

  const one = invite.length === 1 ? invite[0] : null
  if (one) console.log(`\nInvite ${one.email} as ${roleLabel(one.role)} (${one.role})${one.name ? `, named ${one.name}` : ''}, in ${projectId}?`)
  else console.log(`\nInvite these ${invite.length}, in ${projectId}?\n${formatPeople(invite)}`)
  if (!args.yes) {
    if (!interactive) throw new UsageError('Add --yes to invite without being asked')
    const answer = await io.ask('Type y to invite: ')
    if (!/^y(es)?$/i.test(answer)) {
      console.log('Nothing was changed.')
      return
    }
  }

  // one at a time, so an invite made meanwhile only leaves that one out
  const invited = []
  const raced = []
  for (const person of invite) {
    try {
      await writeInvite(db, person, operator)
      invited.push(person)
    } catch (error) {
      if (error.code === ALREADY_EXISTS) {
        raced.push(person)
        continue
      }
      const done = invited.length ? `Invited ${invited.length} of ${invite.length} (${invited.map((p) => p.email).join(', ')}), then stopped` : 'Nothing was changed'
      throw new Error(`${done}: ${error.message}\nRunning the same command again invites the rest; those invited by then are left as they are.`)
    }
  }

  if (raced.length) {
    console.log(`\nInvited meanwhile by someone else, so left as they are: ${raced.map((p) => p.email).join(', ')}. See: yarn staff list`)
  }
  if (!invited.length) throw new Error('No one was invited.')

  if (one) {
    console.log(`\nInvited ${one.email} as ${roleLabel(one.role)} (${one.role}).`)
    console.log(`They sign in with Google as ${one.email} on ${SITE_URL}/login; that makes the account.`)
  } else {
    console.log(`\nInvited ${invited.length}.`)
    console.log(`Each signs in with Google, as the email invited, on ${SITE_URL}/login; that makes their account.`)
  }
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
