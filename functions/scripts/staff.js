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
//   yarn staff                                      asks for the emails, names and role
//   yarn staff add someone@gmail.com 王小明 super_admin
//   yarn staff add a@gmail.com 王小明 b@gmail.com 陳大文 admin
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

  yarn staff                                  asks for the emails, names and role
  yarn staff add <email> [name] <role>        invites one person
  yarn staff add <email> [name] <email> [name]... <role>
                                              invites several, all with that role
  yarn staff add --file <list> [role]         invites everyone in a list file
  yarn staff list                             lists the accounts and invites

Each name goes right after its email, and the role anywhere on the line:
  yarn staff add a@gmail.com 王小明 b@gmail.com Lin Amy c@gmail.com admin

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

// 'super_admin', 'super-admin', 'SuperAdmin', '舞會總副召' or 3 all name a
// role; '' for anything else. No shorter names: on a line with names, a
// person called Dev must not be taken for a role.
export function parseRole(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  const key = text.toLowerCase().replace(/[\s_-]/g, '')
  const role = STAFF_ROLES.find((r) => String(r.rank) === text || r.label === text || r.value.replace(/_/g, '') === key)
  return role?.value || ''
}

// Commas, semicolons and 、 part words as spaces do
const SEPARATORS = /[\s,;，；、]+/

// Emails, each followed by its name if any, and the role anywhere among
// them: 'a@b.com 王小明 c@d.com Lin Amy admin'. A name keeps its spaces.
// { people: [{ email, name }], role }. A word before the first email that
// is not a role, a second role, or one email with two names is a
// UsageError; the same email twice otherwise counts once.
export function parsePeopleWords(words) {
  const people = []
  let role = ''
  let roleWord = ''
  for (const word of words.flatMap((w) => String(w).split(SEPARATORS)).filter(Boolean)) {
    if (word.includes('@')) {
      const email = cleanEmail(word)
      if (!email) throw new UsageError(`Not an email: ${word}`)
      people.push({ email, words: [] })
    } else if (parseRole(word)) {
      if (role && parseRole(word) !== role) throw new UsageError(`Two roles: ${roleWord} and ${word}; give one`)
      role = parseRole(word)
      roleWord = word
    } else if (people.length) {
      people.at(-1).words.push(word)
    } else {
      throw new UsageError(`Not an email or a role: ${word} (a name goes right after its email)`)
    }
  }

  const merged = []
  for (const { email, words: nameWords } of people) {
    const name = nameWords.join(' ')
    const earlier = merged.find((p) => p.email === email)
    if (!earlier) merged.push({ email, name })
    else if (name && earlier.name && name !== earlier.name) throw new UsageError(`${email} is given twice, with two names`)
    else earlier.name ||= name
  }
  return { people: merged, role }
}

// The names typed on one line for several people: between commas (or 、 ;),
// else between spaces
export function splitNames(text) {
  const line = String(text ?? '').trim()
  if (!line) return []
  return /[,;，；、]/.test(line) ? line.split(/[,;，；、]/).map((name) => name.trim()) : line.split(/\s+/)
}

// The answer to the names question, for `count` people in order: their
// names, all empty for Enter, null when the count does not match
export function parseNameList(text, count) {
  const line = String(text ?? '').trim()
  if (!line) return Array(count).fill('')
  if (count === 1) return [line]
  const names = splitNames(line)
  return names.length === count ? names : null
}

// The command line: { command: 'add' | 'list' | 'help', people, role, file,
// project, yes, as }. For add, each email is followed by its name, and the
// role is anywhere (parsePeopleWords); what is missing is empty (asked for
// when the terminal can answer), and what is not valid is a UsageError.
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

  const none = { people: [], role: '' }
  if (help || words[0] === 'help') return { command: 'help', ...none, ...options }

  // `yarn staff someone@gmail.com admin` is an add without the word
  let command = 'add'
  if (words.length && (ADD_COMMANDS.has(words[0]) || LIST_COMMANDS.has(words[0]))) {
    command = LIST_COMMANDS.has(words[0]) ? 'list' : 'add'
    words.shift()
  } else if (words.length && !words[0].includes('@') && !parseRole(words[0])) {
    throw new UsageError(`Unknown command ${words[0]}`)
  }

  if (command === 'list') {
    if (words.length || options.file) throw new UsageError('list takes no arguments')
    return { command, ...none, ...options }
  }

  const { people, role } = parsePeopleWords(words)
  if (options.file && people.length) throw new UsageError('Give the emails on the command line or in --file, not both')
  return { command, people, role, ...options }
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

// Whose names to ask for, all on one line: everyone about to be invited,
// when their emails were typed at the prompt (or came without a role) and
// none came with a name. Nobody when the terminal cannot answer.
export function peopleToName(fromPrompt, people, staff, interactive) {
  if (!interactive || !fromPrompt) return []
  const fresh = people.filter((p) => !findAccount(staff, p.email))
  return fresh.some((p) => p.name) ? [] : fresh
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

  if ((!args.people.length || !args.role) && !interactive) {
    throw new UsageError('Give the emails and role: yarn staff add <email> [name]... <role>, or --file <list>')
  }

  let { people, role } = args
  const fromPrompt = !people.length || !role
  if (!people.length) {
    // the line may carry the names and the role too
    const parseLine = (answer) => parsePeopleWords(role ? [answer, role] : [answer])
    const typed = await askUntil(
      io,
      'Emails, each with its name after it if you like: ',
      (answer) => {
        try {
          const parsed = parseLine(answer)
          return parsed.people.length ? parsed : null
        } catch {
          return null
        }
      },
      (answer) => {
        try {
          parseLine(answer)
          return '  Type at least one email.'
        } catch (error) {
          return `  ${error.message}; type the line again.`
        }
      }
    )
    people = typed.people
    role = typed.role
  }

  // say so now, before asking for the rest, when no one is left to invite
  const existing = people.map((p) => findAccount(staff, p.email))
  if (existing.every(Boolean)) {
    const lines = people.map((p, i) => `${p.email} ${accountText(existing[i])}`)
    throw new Error(`${lines.join('\n')}\nChange or delete ${people.length > 1 ? 'those' : 'it'} in 帳號管理: ${SITE_URL}/admin/account`)
  }

  if (!role) {
    console.log(people.length > 1 ? `Role, for all ${people.length}:` : 'Role:')
    for (const r of STAFF_ROLES) console.log(`  ${r.rank}  ${r.value.padEnd(13)}${r.label}`)
    role = await askUntil(io, `Choose 1-${STAFF_ROLES.length}: `, parseRole, '  Not a role; type its number.')
  }

  // the names, all on one line, when none came with the emails
  const toName = peopleToName(fromPrompt, people, staff, interactive)
  if (toName.length === 1) {
    toName[0].name = await io.ask(`Name for ${toName[0].email} (shown on the site, optional): `)
  } else if (toName.length) {
    const names = await askUntil(
      io,
      `Names for ${toName.map((p) => p.email).join(', ')}, in that order (commas between; Enter skips): `,
      (answer) => parseNameList(answer, toName.length),
      (answer) => `  ${toName.length} emails but ${splitNames(answer).length} names; put a comma between the names.`
    )
    toName.forEach((person, i) => {
      person.name = names[i]
    })
  }
  return people.map((p) => ({ email: p.email, role, name: p.name || '' }))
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
