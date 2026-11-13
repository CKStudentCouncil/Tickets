import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  CODE_ALPHABET,
  CODE_LENGTH,
  LOGIN_CODE_DOMAINS,
  MAX_ATTEMPTS,
  RESEND_COOLDOWN_MS,
  SENDS_PER_EMAIL_PER_HOUR,
  checkEntry,
  cleanCode,
  cleanLoginEmail,
  codeMatches,
  hashCode,
  isThrottled,
  liveCodes,
  loginCodeId,
  newCode,
  newRequestId,
  requestKey,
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

test('codes are 8 characters without look-alikes, stored only as a salted hash', () => {
  assert.equal(CODE_LENGTH, 8)
  assert.equal(CODE_ALPHABET.length, 31)
  for (const char of '01OIL') assert.ok(!CODE_ALPHABET.includes(char), char)
  const seen = new Set()
  for (let i = 0; i < 500; i++) {
    const code = newCode()
    assert.match(code, /^[2-9A-HJKMNP-Z]{8}$/)
    for (const char of code) seen.add(char)
  }
  assert.equal(seen.size, CODE_ALPHABET.length, 'every character turns up')

  const hash = hashCode('AB23CD45', 'salt')
  assert.notEqual(hash, hashCode('AB23CD45', 'other'))
  assert.equal(codeMatches('AB23CD45', 'salt', hash), true)
  assert.equal(codeMatches('AB23CD46', 'salt', hash), false)
  assert.equal(codeMatches('AB23CD45', 'salt', ''), false)
  assert.equal(codeMatches('AB23CD45', 'salt', undefined), false)
  assert.match(loginCodeId('a@gs.hs.ntnu.edu.tw'), /^[0-9a-f]{64}$/)
})

test('a typed code is read in any case, with spaces or dashes', () => {
  assert.equal(cleanCode('ab23cd45'), 'AB23CD45')
  assert.equal(cleanCode(' AB23 CD45 '), 'AB23CD45')
  assert.equal(cleanCode('ab23-cd45'), 'AB23CD45')
  for (const code of ['AB23CD4', 'AB23CD456', 'AB23CD4O', 'AB23CD41', 'AB23CD4!', '12345678'.replace(/1/g, '2') + 'X', '', null, undefined, 12345678]) {
    assert.equal(cleanCode(code), '', String(code))
  }
})

test('one code every 30 seconds and ten an hour per address', () => {
  const now = 10 * 3_600_000
  assert.equal(sendAllowance(undefined, now).refusal, '')
  assert.match(sendAllowance([now - 10_000], now).refusal, /請等 20 秒/)
  assert.equal(sendAllowance([now - RESEND_COOLDOWN_MS], now).refusal, '')

  const fullHour = Array.from({ length: SENDS_PER_EMAIL_PER_HOUR }, (_, i) => now - 3_000_000 + i * 120_000)
  assert.match(sendAllowance(fullHour, now).refusal, /一小時後/)
  // sends older than an hour are dropped and no longer count
  const { recent, refusal } = sendAllowance([now - 3_600_001, ...fullHour.slice(1)], now)
  assert.equal(refusal, '')
  assert.equal(recent.length, SENDS_PER_EMAIL_PER_HOUR - 1)
  assert.deepEqual(sendAllowance(['x', null, now - 120_000], now).recent, [now - 120_000])
})

test('a code is accepted once, before it expires and within three tries', () => {
  const now = 1_000_000
  const entry = { codeHash: hashCode('AB23CD45', 's'), salt: 's', attempts: 0, expiresAt: now + 60_000 }

  assert.equal(MAX_ATTEMPTS, 3)
  assert.deepEqual(checkEntry(entry, 'AB23CD45', now), { ok: true, drop: true, ended: true, error: '' })
  // a wrong code may be tried again, and counts against the code
  assert.deepEqual(checkEntry(entry, 'AB23CD46', now), {
    ok: false, drop: false, ended: false, wrong: true, error: `驗證碼錯誤，還可以再試 ${MAX_ATTEMPTS - 1} 次`
  })
  // the last wrong try ends the code
  assert.deepEqual(checkEntry({ ...entry, attempts: MAX_ATTEMPTS - 1 }, 'AB23CD46', now), {
    ok: false, drop: true, ended: true, wrong: true, error: '錯誤次數過多，請重新寄送驗證碼'
  })
  // even the right code is refused after too many tries, or once expired
  for (const spent of [{ ...entry, attempts: MAX_ATTEMPTS }, { ...entry, expiresAt: now }]) {
    const checked = checkEntry(spent, 'AB23CD45', now)
    assert.deepEqual([checked.ok, checked.drop, checked.ended, checked.wrong], [false, true, true, undefined])
  }
  // a used (or never delivered) code has no hash left
  assert.deepEqual(checkEntry({ ...entry, codeHash: undefined }, 'AB23CD45', now), { ok: false, drop: false, ended: true, error: '驗證碼已失效，請重新寄送' })
  assert.deepEqual(checkEntry(undefined, 'AB23CD45', now), { ok: false, drop: false, ended: true, error: '請先寄送驗證碼' })
  // Firestore Timestamps work as well as numbers
  assert.equal(checkEntry({ ...entry, expiresAt: { toMillis: () => now + 1 } }, 'AB23CD45', now).ok, true)
})

test('a code is kept under the request it was sent for', () => {
  const requestId = newRequestId()
  assert.match(requestId, /^[0-9a-f]{32}$/)
  assert.notEqual(newRequestId(), requestId)
  // stored as a hash: the entry does not give the requestId away
  assert.match(requestKey(requestId), /^[0-9a-f]{64}$/)
  assert.notEqual(requestKey(requestId), requestId)
  assert.equal(requestKey(requestId), requestKey(requestId))
  assert.notEqual(requestKey(requestId), requestKey(newRequestId()))
  // anything else is no request: nothing a caller sends becomes a field path
  for (const value of ['', 'abc', requestId.toUpperCase(), `${requestId}0`, `${requestId.slice(1)}.`, null, undefined, 1, {}, [requestId]]) {
    assert.equal(requestKey(value), '', String(value))
  }
})

test('another send keeps the codes that can still be tried, and clears the rest', () => {
  const now = 1_000_000
  const live = { codeHash: 'h', salt: 's', attempts: 0, expiresAt: now + 1 }
  const codes = {
    live,
    tried: { ...live, attempts: MAX_ATTEMPTS - 1 },
    timestamp: { ...live, expiresAt: { toMillis: () => now + 60_000 } },
    expired: { ...live, expiresAt: now },
    ended: { ...live, attempts: MAX_ATTEMPTS },
    used: { expiresAt: now + 60_000 }
  }
  assert.deepEqual(Object.keys(liveCodes(codes, now)).sort(), ['live', 'timestamp', 'tried'])
  assert.equal(liveCodes(codes, now).live, live)
  for (const none of [undefined, null, 'x', 1]) assert.deepEqual(liveCodes(none, now), {})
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
  const html = generateLoginCodeHTML('AB23CD45', 10)
  assert.match(html, /AB23CD45/)
  assert.match(html, /10 分鐘內有效/)
  assert.match(html, /cid:hero/)
  assert.match(generateLoginCodeText('AB23CD45', 10), /AB23CD45/)
})
