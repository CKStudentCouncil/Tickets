import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  CODE_LENGTH,
  LOGIN_CODE_DOMAINS,
  MAX_ATTEMPTS,
  MAX_FAILURES_PER_DAY,
  RESEND_COOLDOWN_MS,
  SENDS_PER_EMAIL_PER_HOUR,
  checkEntry,
  cleanLoginEmail,
  codeMatches,
  failureLock,
  hashCode,
  isThrottled,
  loginCodeId,
  newCode,
  sendAllowance,
  sendThroughThrottle
} from '../../lib/loginCodes.js'
import { FRIEND_SCHOOL_DOMAINS, SCHOOL_ACCOUNT_DOMAIN } from '../../lib/constants.js'
import { generateLoginCodeHTML, generateLoginCodeText } from '../../templates/loginCode.js'

test('only 建中 and 友校 accounts may get a code, staff among them', () => {
  assert.deepEqual([...LOGIN_CODE_DOMAINS].sort(), [SCHOOL_ACCOUNT_DOMAIN, ...Object.values(FRIEND_SCHOOL_DOMAINS)].sort())
  assert.equal(cleanLoginEmail(' 11412345@GS.HS.NTNU.EDU.TW '), '11412345@gs.hs.ntnu.edu.tw')
  for (const email of [
    'd11312345@gapps.fg.tp.edu.tw',
    'ck11300123@gl.ck.tp.edu.tw',
    `teacher.wang@${SCHOOL_ACCOUNT_DOMAIN}`,
    ...Object.values(FRIEND_SCHOOL_DOMAINS).map((domain) => `a@${domain}`)
  ]) {
    assert.equal(cleanLoginEmail(email), email, email)
  }
  for (const email of [
    'someone@gmail.com',
    'a@other.edu.tw',
    'a@hs.ntnu.edu.tw', // a parent domain is not the student domain
    'a@x.gs.hs.ntnu.edu.tw', // nor a subdomain
    'a@gs.hs.ntnu.edu.tw.evil.com',
    '@gs.hs.ntnu.edu.tw',
    'a..b@gs.hs.ntnu.edu.tw',
    '.a@gs.hs.ntnu.edu.tw',
    'a b@gs.hs.ntnu.edu.tw',
    'a@b@gs.hs.ntnu.edu.tw',
    // a + alias reaches the same mailbox as the account without it
    'ck11300123+a@gl.ck.tp.edu.tw',
    '11412345+x@gs.hs.ntnu.edu.tw',
    `${'a'.repeat(65)}@gs.hs.ntnu.edu.tw`,
    '',
    null,
    { email: 'a@gs.hs.ntnu.edu.tw' }
  ]) {
    assert.equal(cleanLoginEmail(email), '', String(email))
  }
})

test('codes are 6 digits and stored only as a salted hash', () => {
  for (let i = 0; i < 200; i++) assert.match(newCode(), new RegExp(`^[0-9]{${CODE_LENGTH}}$`))
  const hash = hashCode('012345', 'salt')
  assert.notEqual(hash, hashCode('012345', 'other'))
  assert.equal(codeMatches('012345', 'salt', hash), true)
  assert.equal(codeMatches('012346', 'salt', hash), false)
  assert.equal(codeMatches('012345', 'salt', ''), false)
  assert.equal(codeMatches('012345', 'salt', undefined), false)
  assert.match(loginCodeId('a@gs.hs.ntnu.edu.tw'), /^[0-9a-f]{64}$/)
})

test('one code a minute and five an hour per address', () => {
  const now = 10 * 3_600_000
  assert.equal(sendAllowance(undefined, now).refusal, '')
  assert.match(sendAllowance([now - 10_000], now).refusal, /請等 50 秒/)
  assert.equal(sendAllowance([now - RESEND_COOLDOWN_MS], now).refusal, '')

  const fullHour = Array.from({ length: SENDS_PER_EMAIL_PER_HOUR }, (_, i) => now - 3_000_000 + i * 120_000)
  assert.match(sendAllowance(fullHour, now).refusal, /一小時後/)
  // sends older than an hour are dropped and no longer count
  const { recent, refusal } = sendAllowance([now - 3_600_001, ...fullHour.slice(1)], now)
  assert.equal(refusal, '')
  assert.equal(recent.length, SENDS_PER_EMAIL_PER_HOUR - 1)
  assert.deepEqual(sendAllowance(['x', null, now - 120_000], now).recent, [now - 120_000])
})

test('a code is accepted once, before it expires and within five tries', () => {
  const now = 1_000_000
  const entry = { codeHash: hashCode('123456', 's'), salt: 's', attempts: 0, expiresAt: now + 60_000 }

  assert.deepEqual(checkEntry(entry, '123456', now), { ok: true, drop: true, ended: true, error: '' })
  // a wrong code may be tried again, and is kept among the address's wrong codes
  assert.deepEqual(checkEntry(entry, '654321', now), {
    ok: false, drop: false, ended: false, failedAt: [now], error: `驗證碼錯誤，還可以再試 ${MAX_ATTEMPTS - 1} 次`
  })
  // the last wrong try ends the code
  assert.deepEqual(checkEntry({ ...entry, attempts: MAX_ATTEMPTS - 1 }, '654321', now), {
    ok: false, drop: true, ended: true, failedAt: [now], error: '錯誤次數過多，請重新寄送驗證碼'
  })
  // even the right code is refused after too many tries, or once expired
  for (const spent of [{ ...entry, attempts: MAX_ATTEMPTS }, { ...entry, expiresAt: now }]) {
    const checked = checkEntry(spent, '123456', now)
    assert.deepEqual([checked.ok, checked.drop, checked.ended, checked.failedAt], [false, true, true, undefined])
  }
  // a used (or never delivered) code has no hash left
  assert.deepEqual(checkEntry({ ...entry, codeHash: undefined }, '123456', now), { ok: false, drop: false, ended: true, error: '驗證碼已失效，請重新寄送' })
  assert.deepEqual(checkEntry(undefined, '123456', now), { ok: false, drop: false, ended: true, error: '請先寄送驗證碼' })
  // Firestore Timestamps work as well as numbers
  assert.equal(checkEntry({ ...entry, expiresAt: { toMillis: () => now + 1 } }, '123456', now).ok, true)
})

test('ten wrong codes in a day lock the address, whatever codes they were tried on', () => {
  const now = 100 * 3_600_000
  const DAY = 24 * 3_600_000
  const entry = { codeHash: hashCode('123456', 's'), salt: 's', attempts: 0, expiresAt: now + 60_000 }
  const earlier = (count) => Array.from({ length: count }, (_, i) => now - 20 * 3_600_000 + i * 60_000)

  assert.deepEqual(failureLock(undefined, now), { recent: [], lockedUntil: 0 })
  assert.equal(failureLock(earlier(MAX_FAILURES_PER_DAY - 1), now).lockedUntil, 0)
  // locked until the oldest of the ten is a day old
  assert.equal(failureLock(earlier(MAX_FAILURES_PER_DAY), now).lockedUntil, earlier(1)[0] + DAY)
  // wrong codes older than a day no longer count
  assert.deepEqual(failureLock([now - DAY, 'x', ...earlier(MAX_FAILURES_PER_DAY - 1)], now), {
    recent: earlier(MAX_FAILURES_PER_DAY - 1), lockedUntil: 0
  })

  // a fresh code (attempts: 0) does not reset the count: the tenth wrong
  // code of the day ends it and locks the address
  const tenth = checkEntry({ ...entry, failedAt: earlier(MAX_FAILURES_PER_DAY - 1) }, '654321', now)
  assert.deepEqual([tenth.ok, tenth.drop, tenth.ended], [false, true, true])
  assert.equal(tenth.failedAt.length, MAX_FAILURES_PER_DAY)
  assert.match(tenth.error, /錯誤次數過多，請 4 小時後再試/)

  // while locked even the right code is refused, and dropped
  const locked = checkEntry({ ...entry, failedAt: earlier(MAX_FAILURES_PER_DAY) }, '123456', now)
  assert.deepEqual([locked.ok, locked.drop, locked.ended, locked.failedAt], [false, true, true, undefined])
  assert.match(locked.error, /請 4 小時後再試/)
  assert.match(
    checkEntry({ ...entry, failedAt: earlier(MAX_FAILURES_PER_DAY) }, '123456', earlier(1)[0] + DAY - 90_000).error,
    /請 2 分鐘後再試/
  )
  // and accepted again once the lock is over
  assert.equal(checkEntry({ ...entry, failedAt: earlier(MAX_FAILURES_PER_DAY), expiresAt: now + DAY }, '123456', earlier(1)[0] + DAY).ok, true)
})

test('a send that SES throttles is tried again, other failures are not', async () => {
  const throttled = Object.assign(new Error('Maximum sending rate exceeded.'), {
    name: 'TooManyRequestsException', $metadata: { httpStatusCode: 429 }
  })
  const rejected = Object.assign(new Error('Email address is not verified.'), {
    name: 'MessageRejected', $metadata: { httpStatusCode: 400 }
  })
  assert.equal(isThrottled(throttled), true)
  assert.equal(isThrottled({ name: 'ThrottlingException' }), true)
  assert.equal(isThrottled(rejected), false)
  assert.equal(isThrottled(new Error('socket hang up')), false)
  assert.equal(isThrottled(undefined), false)

  const waits = []
  const run = (failures) => {
    let calls = 0
    const send = async () => {
      calls++
      if (failures.length) throw failures.shift()
      return 'sent'
    }
    return sendThroughThrottle(send, { delays: [10, 20], sleep: async (ms) => { waits.push(ms) } }).then(
      (value) => ({ value, calls }),
      (error) => ({ error, calls })
    )
  }

  assert.deepEqual(await run([]), { value: 'sent', calls: 1 })
  assert.deepEqual(await run([throttled, throttled]), { value: 'sent', calls: 3 })
  assert.equal(waits.length, 2)
  assert.ok(waits[0] >= 10 && waits[0] < 260 && waits[1] >= 20 && waits[1] < 270, String(waits))
  // still throttled after both retries: the failure is passed on
  assert.deepEqual(await run([throttled, throttled, throttled]), { error: throttled, calls: 3 })
  // a rejection, or a failure that may follow acceptance, is never retried
  assert.deepEqual(await run([rejected]), { error: rejected, calls: 1 })
})

test('the email shows the code and how long it lasts', () => {
  const html = generateLoginCodeHTML('042917', 10)
  assert.match(html, /042917/)
  assert.match(html, /10 分鐘內有效/)
  assert.match(html, /cid:hero/)
  assert.match(generateLoginCodeText('042917', 10), /042917/)
})
