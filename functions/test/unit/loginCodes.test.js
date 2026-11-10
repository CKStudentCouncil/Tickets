import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  CODE_LENGTH,
  LOGIN_CODE_DOMAINS,
  MAX_ATTEMPTS,
  RESEND_COOLDOWN_MS,
  SENDS_PER_EMAIL_PER_HOUR,
  checkEntry,
  cleanLoginEmail,
  codeMatches,
  hashCode,
  loginCodeId,
  newCode,
  sendAllowance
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

  assert.deepEqual(checkEntry(entry, '123456', now), { ok: true, drop: true, error: '' })
  assert.deepEqual(checkEntry(entry, '654321', now), { ok: false, drop: false, error: `驗證碼錯誤，還可以再試 ${MAX_ATTEMPTS - 1} 次` })
  // the last wrong try ends the code
  assert.equal(checkEntry({ ...entry, attempts: MAX_ATTEMPTS - 1 }, '654321', now).drop, true)
  // even the right code is refused after too many tries, or once expired
  assert.equal(checkEntry({ ...entry, attempts: MAX_ATTEMPTS }, '123456', now).ok, false)
  assert.equal(checkEntry({ ...entry, expiresAt: now }, '123456', now).ok, false)
  // a used (or never delivered) code has no hash left
  assert.deepEqual(checkEntry({ ...entry, codeHash: undefined }, '123456', now), { ok: false, drop: false, error: '驗證碼已失效，請重新寄送' })
  assert.equal(checkEntry(undefined, '123456', now).ok, false)
  // Firestore Timestamps work as well as numbers
  assert.equal(checkEntry({ ...entry, expiresAt: { toMillis: () => now + 1 } }, '123456', now).ok, true)
})

test('the email shows the code and how long it lasts', () => {
  const html = generateLoginCodeHTML('042917', 10)
  assert.match(html, /042917/)
  assert.match(html, /10 分鐘內有效/)
  assert.match(html, /cid:hero/)
  assert.match(generateLoginCodeText('042917', 10), /042917/)
})
