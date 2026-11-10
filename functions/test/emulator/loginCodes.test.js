// sendLoginCode / verifyLoginCode against the Firestore and Auth emulators.
// With FUNCTIONS_EMULATOR set the code is logged instead of mailed, so the
// tests read it off console.log.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { getAuth } from 'firebase-admin/auth'

import { db, fft, functions } from './setup.js'
import {
  CODE_ALPHABET,
  MAX_ATTEMPTS,
  SENDS_PER_EMAIL_PER_HOUR,
  loginCodeId,
  newRequestId,
  requestKey
} from '../../lib/loginCodes.js'

process.env.FUNCTIONS_EMULATOR = 'true'

// 2nd gen callables take the request ({ data, ... })
const wrappedSend = fft.wrap(functions.sendLoginCode)
const wrappedVerify = fft.wrap(functions.verifyLoginCode)
const send = (data, request = {}) => wrappedSend({ data, ...request })
const verify = (data, request = {}) => wrappedVerify({ data, ...request })
const HOUR = 3_600_000
const entryOf = async (email) => (await db.doc(`loginCodes/${loginCodeId(email)}`).get()).data()

// Sends a code to `email` and returns { code, requestId }, as the mail and
// the page get them; `deliver: false` makes the send fail
async function sendCode(email, { deliver = true } = {}) {
  const log = console.log
  let code = ''
  let requestId = ''
  console.log = (line) => {
    if (!deliver) throw new Error('SES is down')
    code = String(line).match(/code for .*: ([0-9A-Z]{8})$/)?.[1] || code
  }
  try {
    ;({ requestId } = await send({ email }, {}))
  } finally {
    console.log = log
  }
  return { code, requestId }
}

// the stored code of a request
const codeOf = async (email, requestId) => (await entryOf(email)).codes?.[requestKey(requestId)]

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
  const { code, requestId } = await sendCode(email)
  assert.match(code, /^[0-9A-Z]{8}$/)
  assert.match(requestId, /^[0-9a-f]{32}$/)

  await assert.rejects(verify({ email, code: wrongCode(code), requestId }, {}), (error) => {
    assert.equal(error.code, 'permission-denied')
    assert.match(error.message, new RegExp(`還可以再試 ${MAX_ATTEMPTS - 1} 次`))
    assert.deepEqual(error.details, { codeEnded: false })
    return true
  })
  assert.equal((await codeOf(email, requestId)).attempts, 1)

  // typed in small letters, with a space: still the code
  const { token } = await verify({ email, code: `${code.slice(0, 4)} ${code.slice(4)}`.toLowerCase(), requestId }, {})
  assert.ok(token)
  const user = await getAuth().getUserByEmail(email)
  assert.equal(user.emailVerified, true)

  // used: the same code is refused, and the page is told it has ended
  await assert.rejects(verify({ email, code, requestId }, {}), (error) => {
    assert.match(error.message, /驗證碼已失效/)
    assert.deepEqual(error.details, { codeEnded: true })
    return true
  })
  await assert.rejects(verify({ email: `1${email}`, code, requestId }, {}), (error) => {
    assert.match(error.message, /請先寄送驗證碼/)
    assert.deepEqual(error.details, { codeEnded: true })
    return true
  })
})

test('a + alias of a school address gets no code', async () => {
  await assert.rejects(send({ email: email.replace('@', '+a@') }, {}), { code: 'invalid-argument' })
  await assert.rejects(verify({ email: email.replace('@', '+a@'), code: 'AB23CD45' }, {}), { code: 'invalid-argument' })
})

test('a code works only with the requestId of the browser that asked for it', async () => {
  const { code, requestId } = await sendCode(email)
  const stored = await codeOf(email, requestId)

  // the right code without the requestId, or with another: no code to try
  for (const other of [undefined, '', newRequestId(), requestId.toUpperCase(), 'codes', { requestId }]) {
    await assert.rejects(verify({ email, code, requestId: other }, {}), (error) => {
      assert.equal(error.code, 'permission-denied')
      assert.match(error.message, /請先寄送驗證碼/)
      assert.deepEqual(error.details, { codeEnded: true })
      return true
    })
  }
  // wrong codes sent that way, however many, take none of the code's tries
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
    await assert.rejects(verify({ email, code: wrongCode(code) }, {}), { message: /請先寄送驗證碼/ })
    await assert.rejects(verify({ email, code: wrongCode(code), requestId: newRequestId() }, {}), { message: /請先寄送驗證碼/ })
  }
  assert.deepEqual(await codeOf(email, requestId), stored)
  assert.ok((await verify({ email, code, requestId }, {})).token)
})

test('a code someone else has sent to the address neither replaces the first nor shares its tries', async () => {
  const mine = await sendCode(email)
  // 31 seconds later someone else asks for a code to the same address
  const ref = db.doc(`loginCodes/${loginCodeId(email)}`)
  await ref.update({ sentAt: [Date.now() - 31_000] })
  const theirs = await sendCode(email)
  assert.notEqual(theirs.requestId, mine.requestId)
  assert.equal(Object.keys((await entryOf(email)).codes).length, 2)

  // each code goes with its own request, not the other's
  await assert.rejects(verify({ email, code: theirs.code, requestId: mine.requestId }, {}), { message: /還可以再試/ })
  // they use up the tries of their own code: mine is as it was
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    await assert.rejects(verify({ email, code: wrongCode(theirs.code), requestId: theirs.requestId }, {}), { code: 'permission-denied' })
  }
  assert.equal((await codeOf(email, theirs.requestId)).codeHash, undefined)
  assert.equal((await codeOf(email, mine.requestId)).attempts, 1)

  // I sign in with mine: every other code of the address ends with it
  assert.ok((await verify({ email, code: mine.code, requestId: mine.requestId }, {})).token)
  assert.deepEqual(Object.keys((await entryOf(email)).codes), [requestKey(mine.requestId)])
  await assert.rejects(verify({ email, code: theirs.code, requestId: theirs.requestId }, {}), { message: /請先寄送驗證碼/ })
})

test('three wrong tries end a code, and a sign-in starts the hourly sends over', async () => {
  const { code, requestId } = await sendCode(email)
  for (let i = 1; i < MAX_ATTEMPTS; i++) {
    await assert.rejects(verify({ email, code: wrongCode(code), requestId }, {}), { message: /還可以再試/ })
  }
  await assert.rejects(verify({ email, code: wrongCode(code), requestId }, {}), (error) => {
    assert.match(error.message, /錯誤次數過多，請重新寄送驗證碼/)
    assert.deepEqual(error.details, { codeEnded: true })
    return true
  })
  // the right code no longer works
  await assert.rejects(verify({ email, code, requestId }, {}), { details: { codeEnded: true } })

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
  assert.ok((await verify({ email, code: last.code, requestId: last.requestId }, {})).token)
  assert.deepEqual((await entryOf(email)).sentAt, [])
  assert.match((await sendCode(email)).code, /^[0-9A-Z]{8}$/)
})

test('over the hourly total no code is stored and the address keeps its allowance', async () => {
  process.env.LOGIN_CODES_PER_HOUR = '2'
  await sendCode(`1${email}`)
  await sendCode(`2${email}`)
  await assert.rejects(send({ email }, {}), { code: 'resource-exhausted', message: /寄送量過大/ })
  assert.equal(await entryOf(email), undefined)

  // with room under the limit it goes out at once: no cooldown was started
  process.env.LOGIN_CODES_PER_HOUR = '3'
  assert.match((await sendCode(email)).code, /^[0-9A-Z]{8}$/)
})

test('a send that fails leaves no code and does not count as a send', async () => {
  await assert.rejects(sendCode(email, { deliver: false }), { code: 'unavailable' })
  const failed = await entryOf(email)
  assert.deepEqual(failed.codes, {})
  assert.deepEqual(failed.sentAt, [])

  // sent again at once, then the 30 seconds between codes apply
  const { code, requestId } = await sendCode(email)
  assert.equal((await entryOf(email)).sentAt.length, 1)
  await assert.rejects(send({ email }, {}), { code: 'resource-exhausted', message: /秒後再重新寄送/ })
  assert.ok((await verify({ email, code, requestId }, {})).token)
})
