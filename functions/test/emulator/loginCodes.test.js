// sendLoginCode / verifyLoginCode against the Firestore and Auth emulators.
// With FUNCTIONS_EMULATOR set the code is logged instead of mailed, so the
// tests read it off console.log.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { getAuth } from 'firebase-admin/auth'

import { db, fft, functions } from './setup.js'
import { MAX_ATTEMPTS, MAX_FAILURES_PER_DAY, loginCodeId } from '../../lib/loginCodes.js'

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
    code = String(line).match(/code for .*: (\d{6})$/)?.[1] || code
  }
  try {
    await send({ email }, {})
  } finally {
    console.log = log
  }
  return code
}

const wrongCode = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0')

let email
beforeEach(async () => {
  email = `11${Math.random().toString().slice(2, 8)}@gs.hs.ntnu.edu.tw`
  delete process.env.LOGIN_CODES_PER_HOUR
  await db.recursiveDelete(db.collection('loginCodeCounters'))
})

test('a code signs in to the account of its address, once', async () => {
  const code = await sendCode(email)
  assert.match(code, /^\d{6}$/)

  await assert.rejects(verify({ email, code: wrongCode(code) }, {}), (error) => {
    assert.equal(error.code, 'permission-denied')
    assert.match(error.message, new RegExp(`還可以再試 ${MAX_ATTEMPTS - 1} 次`))
    assert.deepEqual(error.details, { codeEnded: false })
    return true
  })
  assert.equal((await entryOf(email)).attempts, 1)
  assert.equal((await entryOf(email)).failedAt.length, 1)

  const { token } = await verify({ email, code }, {})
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
  await assert.rejects(verify({ email: email.replace('@', '+a@'), code: '123456' }, {}), { code: 'invalid-argument' })
})

test('wrong codes add up over the codes of a day and lock the address', async () => {
  const now = Date.now()
  const earlier = Array.from({ length: MAX_FAILURES_PER_DAY - 1 }, (_, i) => now - 5 * HOUR + i * 1000)
  await db.doc(`loginCodes/${loginCodeId(email)}`).set({ email, failedAt: earlier, sentAt: [now - 5 * HOUR] })

  // a new code keeps the count
  const code = await sendCode(email)
  const fresh = await entryOf(email)
  assert.deepEqual(fresh.failedAt, earlier)
  assert.equal(fresh.attempts, 0)
  assert.ok(fresh.expireAt.toMillis() > now + 18 * HOUR, 'kept while the wrong codes count')

  await assert.rejects(verify({ email, code: wrongCode(code) }, {}), (error) => {
    assert.match(error.message, /錯誤次數過多，請 19 小時後再試/)
    assert.deepEqual(error.details, { codeEnded: true })
    return true
  })
  const locked = await entryOf(email)
  assert.equal(locked.failedAt.length, MAX_FAILURES_PER_DAY)
  assert.equal(locked.codeHash, undefined)

  // neither the right code nor a new one gets through
  await assert.rejects(verify({ email, code }, {}), { code: 'permission-denied', message: /請 19 小時後再試/ })
  await assert.rejects(send({ email }, {}), { code: 'resource-exhausted', message: /請 19 小時後再試/ })
  await assert.rejects(getAuth().getUserByEmail(email), { code: 'auth/user-not-found' })
})

test('over the hourly total no code is stored and the address keeps its allowance', async () => {
  process.env.LOGIN_CODES_PER_HOUR = '2'
  await sendCode(`1${email}`)
  await sendCode(`2${email}`)
  await assert.rejects(send({ email }, {}), { code: 'resource-exhausted', message: /寄送量過大/ })
  assert.equal(await entryOf(email), undefined)

  // with room under the limit it goes out at once: no cooldown was started
  process.env.LOGIN_CODES_PER_HOUR = '3'
  assert.match(await sendCode(email), /^\d{6}$/)
})

test('a send that fails leaves no code and does not count as a send', async () => {
  await assert.rejects(sendCode(email, { deliver: false }), { code: 'unavailable' })
  const failed = await entryOf(email)
  assert.equal(failed.codeHash, undefined)
  assert.deepEqual(failed.sentAt, [])

  // sent again at once, then the minute between codes applies
  const code = await sendCode(email)
  assert.equal((await entryOf(email)).sentAt.length, 1)
  await assert.rejects(send({ email }, {}), { code: 'resource-exhausted', message: /秒後再重新寄送/ })
  assert.ok((await verify({ email, code }, {})).token)
})
