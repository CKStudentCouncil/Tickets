// sendLoginCode / verifyLoginCode against the Firestore and Auth emulators.
// With FUNCTIONS_EMULATOR set the code is logged instead of mailed, so the
// tests read it off console.log.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { getAuth } from 'firebase-admin/auth'

import { db, fft, functions } from './setup.js'
import { CODE_ALPHABET, MAX_ATTEMPTS, SENDS_PER_EMAIL_PER_HOUR, loginCodeId } from '../../lib/loginCodes.js'

process.env.FUNCTIONS_EMULATOR = 'true'

const send = fft.wrap(functions.sendLoginCode)
const verify = fft.wrap(functions.verifyLoginCode)
const HOUR = 3_600_000
const entryOf = async (email) => (await db.doc(`loginCodes/${loginCodeId(email)}`).get()).data()

// Sends a code to `email` and returns it; `deliver: false` makes the send fail
async function sendCode(email, { deliver = true } = {}) {
  const log = console.log
  let code = ''
  console.log = (line) => {
    if (!deliver) throw new Error('SES is down')
    code = String(line).match(/code for .*: ([0-9A-Z]{8})$/)?.[1] || code
  }
  try {
    await send({ email }, {})
  } finally {
    console.log = log
  }
  return code
}

// the same code with its last character changed
const wrongCode = (code) =>
  code.slice(0, -1) + CODE_ALPHABET[(CODE_ALPHABET.indexOf(code.at(-1)) + 1) % CODE_ALPHABET.length]

let email
beforeEach(async () => {
  email = `11${Math.random().toString().slice(2, 8)}@gs.hs.ntnu.edu.tw`
  delete process.env.LOGIN_CODES_PER_HOUR
  await db.recursiveDelete(db.collection('loginCodeCounters'))
})

test('a code signs in to the account of its address, once', async () => {
  const code = await sendCode(email)
  assert.match(code, /^[0-9A-Z]{8}$/)

  await assert.rejects(verify({ email, code: wrongCode(code) }, {}), (error) => {
    assert.equal(error.code, 'permission-denied')
    assert.match(error.message, new RegExp(`還可以再試 ${MAX_ATTEMPTS - 1} 次`))
    assert.deepEqual(error.details, { codeEnded: false })
    return true
  })
  assert.equal((await entryOf(email)).attempts, 1)

  // typed in small letters, with a space: still the code
  const { token } = await verify({ email, code: `${code.slice(0, 4)} ${code.slice(4)}`.toLowerCase() }, {})
  assert.ok(token)
  const user = await getAuth().getUserByEmail(email)
  assert.equal(user.emailVerified, true)

  // used: the same code is refused, and the page is told it has ended
  await assert.rejects(verify({ email, code }, {}), (error) => {
    assert.deepEqual(error.details, { codeEnded: true })
    return true
  })
  await assert.rejects(verify({ email: `1${email}`, code }, {}), (error) => {
    assert.match(error.message, /請先寄送驗證碼/)
    assert.deepEqual(error.details, { codeEnded: true })
    return true
  })
})

test('a + alias of a school address gets no code', async () => {
  await assert.rejects(send({ email: email.replace('@', '+a@') }, {}), { code: 'invalid-argument' })
  await assert.rejects(verify({ email: email.replace('@', '+a@'), code: 'AB23CD45' }, {}), { code: 'invalid-argument' })
})

test('three wrong tries end a code, and a sign-in starts the hourly sends over', async () => {
  const code = await sendCode(email)
  for (let i = 1; i < MAX_ATTEMPTS; i++) {
    await assert.rejects(verify({ email, code: wrongCode(code) }, {}), { message: /還可以再試/ })
  }
  await assert.rejects(verify({ email, code: wrongCode(code) }, {}), (error) => {
    assert.match(error.message, /錯誤次數過多，請重新寄送驗證碼/)
    assert.deepEqual(error.details, { codeEnded: true })
    return true
  })
  // the right code no longer works
  await assert.rejects(verify({ email, code }, {}), { details: { codeEnded: true } })

  // ten codes an hour, then no more...
  const now = Date.now()
  const full = Array.from({ length: SENDS_PER_EMAIL_PER_HOUR }, (_, i) => now - 50 * 60_000 + i * 60_000)
  const ref = db.doc(`loginCodes/${loginCodeId(email)}`)
  await ref.set({ email, sentAt: full.slice(0, -1) })
  const last = await sendCode(email)
  // the tenth, sent over half a minute ago
  await ref.update({ sentAt: full })
  await assert.rejects(send({ email }, {}), { code: 'resource-exhausted', message: /一小時後/ })

  // ...until the address signs in: the next code may go out at once
  assert.ok((await verify({ email, code: last }, {})).token)
  assert.deepEqual((await entryOf(email)).sentAt, [])
  assert.match(await sendCode(email), /^[0-9A-Z]{8}$/)
})

test('over the hourly total no code is stored and the address keeps its allowance', async () => {
  process.env.LOGIN_CODES_PER_HOUR = '2'
  await sendCode(`1${email}`)
  await sendCode(`2${email}`)
  await assert.rejects(send({ email }, {}), { code: 'resource-exhausted', message: /寄送量過大/ })
  assert.equal(await entryOf(email), undefined)

  // with room under the limit it goes out at once: no cooldown was started
  process.env.LOGIN_CODES_PER_HOUR = '3'
  assert.match(await sendCode(email), /^[0-9A-Z]{8}$/)
})

test('a send that fails leaves no code and does not count as a send', async () => {
  await assert.rejects(sendCode(email, { deliver: false }), { code: 'unavailable' })
  const failed = await entryOf(email)
  assert.equal(failed.codeHash, undefined)
  assert.deepEqual(failed.sentAt, [])

  // sent again at once, then the 30 seconds between codes apply
  const code = await sendCode(email)
  assert.equal((await entryOf(email)).sentAt.length, 1)
  await assert.rejects(send({ email }, {}), { code: 'resource-exhausted', message: /秒後再重新寄送/ })
  assert.ok((await verify({ email, code }, {})).token)
})
