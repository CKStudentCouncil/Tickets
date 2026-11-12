// 學校信箱驗證碼登入: some 友校 block Google sign-in for third-party apps
// (400 admin_policy_enforced), so their students prove they own their
// school mailbox with an 8-character code instead. sendLoginCode mails the code;
// verifyLoginCode checks it and returns a custom token for the Firebase user
// with that email (the same one a Google sign-in would reach, created with
// emailVerified: true if there is none yet). Everything downstream (rules,
// createOrder, accountSchoolOf / isEduAccount) only reads the token's email
// and email_verified, so the account counts as that school's.
//
// Only accounts of 建中 and the 友校 may use it (staff among them): the list
// keeps the sender from being used to mail just anyone. Guessing is held
// back by the code itself (31^8), 3 tries a code and 10 codes an hour.
//
// A code belongs to the browser that asked for it: sendLoginCode returns a
// random requestId, and verifyLoginCode checks the code of that request only.
// Someone else asking for a code to the same address gets a code of their
// own, which neither replaces the student's nor shares its 3 tries, and wrong
// codes sent without the student's requestId touch nothing.
import { onCall } from 'firebase-functions/v2/https'
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { getAuth } from 'firebase-admin/auth'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'

import { db, HttpsError } from './common.js'
import { FRIEND_SCHOOL_DOMAINS, REGION, SCHOOL_ACCOUNT_DOMAIN } from './constants.js'
import { MAIL_SECRETS, SENDER } from './mailSender.js'
import { LOGIN_CODE_MIN_INSTANCES, LOGIN_CODES_PER_HOUR } from './params.js'
import { LOGIN_CODE_ACTION, TURNSTILE_SECRET, requireTurnstile } from './turnstile.js'
import { generateLoginCodeHTML, generateLoginCodeText } from '../templates/loginCode.js'
import { heroAttachment } from '../templates/shared.js'

// 8 characters of 31: digits and capital letters without the look-alikes
// 0 O 1 I L, so a code read off a phone is typed right. 31^8 ≈ 8.5e11: with
// 3 tries a code and 10 codes an hour, guessing one address's code takes
// about 3e10 hours. Keep in sync with src/data/loginCode.js
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const CODE_LENGTH = 8
export const CODE_TTL_MINUTES = 10
export const RESEND_COOLDOWN_MS = 30_000
export const SENDS_PER_EMAIL_PER_HOUR = 10
export const MAX_ATTEMPTS = 3
const HOUR_MS = 3_600_000

// Keep in sync with LOGIN_CODE_DOMAINS in src/data/schools.js
export const LOGIN_CODE_DOMAINS = new Set([SCHOOL_ACCOUNT_DOMAIN, ...Object.values(FRIEND_SCHOOL_DOMAINS)])

// No `+`: Google Workspace delivers ck123+a@… to ck123@…, and each such alias
// would be an account of its own, with its own 每人限購 and no 學號 for a
// student card to find. Keep in sync with LOGIN_CODE_LOCAL_PART in
// src/data/schools.js
const LOCAL_PART = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/

// The address in lower case when it is one of LOGIN_CODE_DOMAINS, else ''.
// Keep in sync with isLoginCodeEmail in src/data/schools.js
export function cleanLoginEmail(value) {
  const email = String(value || '').trim().toLowerCase()
  if (email.length > 254) return ''
  const at = email.lastIndexOf('@')
  if (at < 1) return ''
  const local = email.slice(0, at)
  const domain = email.slice(at + 1)
  return LOCAL_PART.test(local) && !local.includes('..') && LOGIN_CODE_DOMAINS.has(domain) ? email : ''
}

export const newCode = () =>
  Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')

// The code as typed, in capitals without spaces or dashes; '' when it cannot
// be a code
export function cleanCode(value) {
  const code = String(value ?? '').replace(/[\s-]/g, '').toUpperCase()
  return code.length === CODE_LENGTH && [...code].every((char) => CODE_ALPHABET.includes(char)) ? code : ''
}

export const hashCode = (code, salt) => createHash('sha256').update(`${salt}:${code}`).digest('hex')

export function codeMatches(code, salt, expectedHash) {
  const actual = Buffer.from(hashCode(code, salt), 'hex')
  const expected = Buffer.from(String(expectedHash || ''), 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

// loginCodes/{id}: not the address itself, so ids in logs carry no email
export const loginCodeId = (email) => createHash('sha256').update(email).digest('hex')

// The requestId handed to the browser that asked for a code, and the key its
// code is kept under in loginCodes/{id}.codes: a hash, so that the stored
// entry does not give the requestId away. '' when it cannot be a requestId.
const REQUEST_ID = /^[0-9a-f]{32}$/
export const newRequestId = () => randomBytes(16).toString('hex')
export const requestKey = (requestId) =>
  typeof requestId === 'string' && REQUEST_ID.test(requestId)
    ? createHash('sha256').update(requestId).digest('hex')
    : ''

// The codes of an address that can still be tried, kept when another one is
// sent: the others (expired, used or ended) are cleared
export function liveCodes(codes, now) {
  return Object.fromEntries(
    Object.entries(codes && typeof codes === 'object' ? codes : {}).filter(
      ([, entry]) => entry?.codeHash && millis(entry.expiresAt) > now && (entry.attempts || 0) < MAX_ATTEMPTS
    )
  )
}

// The send times (ms) of the last hour kept, and why a new code cannot be
// sent now ('' when it can)
export function sendAllowance(sentAt, now) {
  const recent = (Array.isArray(sentAt) ? sentAt : []).filter((at) => Number.isFinite(at) && now - at < HOUR_MS)
  const last = recent.length ? Math.max(...recent) : 0
  if (last && now - last < RESEND_COOLDOWN_MS) {
    return { recent, refusal: `請等 ${Math.ceil((RESEND_COOLDOWN_MS - (now - last)) / 1000)} 秒後再重新寄送` }
  }
  if (recent.length >= SENDS_PER_EMAIL_PER_HOUR) return { recent, refusal: '寄送次數過多，請一小時後再試' }
  return { recent, refusal: '' }
}

// A code that has been checked: what verifyLoginCode does with the stored
// entry of its request. `ok` lets the sign-in through, `drop` removes the code, `ended`
// tells the page that this code cannot be tried again, and `wrong` counts a
// wrong try against the code.
export function checkEntry(entry, code, now) {
  const ended = (error, drop = true) => ({ ok: false, drop, ended: true, error })
  if (!entry) return ended('請先寄送驗證碼', false)
  // used, ended or never delivered: the hash is gone
  if (!entry.codeHash) return ended('驗證碼已失效，請重新寄送', false)
  if (millis(entry.expiresAt) <= now) return ended('驗證碼已過期，請重新寄送')
  if ((entry.attempts || 0) >= MAX_ATTEMPTS) return ended('錯誤次數過多，請重新寄送驗證碼')
  if (codeMatches(code, entry.salt, entry.codeHash)) return { ok: true, drop: true, ended: true, error: '' }

  const left = MAX_ATTEMPTS - (entry.attempts || 0) - 1
  return left > 0
    ? { ok: false, drop: false, ended: false, wrong: true, error: `驗證碼錯誤，還可以再試 ${left} 次` }
    : { ...ended('錯誤次數過多，請重新寄送驗證碼'), wrong: true }
}

const millis = (value) => value?.toMillis?.() ?? (Number.isFinite(value) ? value : 0)

async function findUser(email) {
  try {
    return await getAuth().getUserByEmail(email)
  } catch (error) {
    if (error?.code === 'auth/user-not-found') return null
    throw error
  }
}

// The Firebase user of `email`, created (or marked verified) now that the
// address was proven
async function userForEmail(email) {
  const existing = await findUser(email)
  if (existing) {
    if (!existing.emailVerified) await getAuth().updateUser(existing.uid, { emailVerified: true })
    return existing
  }
  try {
    return await getAuth().createUser({ email, emailVerified: true })
  } catch (error) {
    // created meanwhile by another sign-in
    if (error?.code === 'auth/email-already-exists') return getAuth().getUserByEmail(email)
    throw error
  }
}

// Every login code counts towards one hourly total (LOGIN_CODES_PER_HOUR),
// so a flood of addresses cannot run the SES account's reputation down.
// Checked before a code is stored (a refusal leaves no code behind and takes
// nothing from the address's own allowance) and counted once one is, without
// a transaction: a slight overshoot is fine.
const hourlyCounter = (now) => db.doc(`loginCodeCounters/${Math.floor(now / HOUR_MS)}`)

async function requireHourlySlot(now) {
  const limit = LOGIN_CODES_PER_HOUR.value()
  if (!limit) return
  const snap = await hourlyCounter(now).get()
  if ((snap.data()?.count || 0) >= limit) {
    throw new HttpsError('resource-exhausted', '目前登入驗證碼寄送量過大，請稍後再試，或改用 Google 登入')
  }
}

async function countHourlySlot(now) {
  if (!LOGIN_CODES_PER_HOUR.value()) return
  await hourlyCounter(now).set(
    { count: FieldValue.increment(1), expireAt: Timestamp.fromMillis(now + 2 * HOUR_MS) },
    { merge: true }
  )
}

// SES turned the mail down for its sending rate: nothing was accepted, so
// sending again cannot deliver two codes
export function isThrottled(error) {
  return Number(error?.$metadata?.httpStatusCode) === 429 ||
    /Throttl|TooManyRequests/i.test(String(error?.name || error?.Code || error?.code || ''))
}

// Login codes go straight to SES, outside the mail queue's pacing
// (SES_RECIPIENTS_PER_SECOND), so that they arrive at once. While the queue
// sends at full rate SES may throttle them: such a send is tried again
// shortly, twice.
const THROTTLE_RETRY_MS = [500, 1500]

export async function sendThroughThrottle(send, {
  delays = THROTTLE_RETRY_MS,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
} = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send()
    } catch (error) {
      if (!isThrottled(error) || attempt >= delays.length) throw error
      await sleep(delays[attempt] + Math.floor(Math.random() * 250))
    }
  }
}

async function sendCodeMail(email, code) {
  // emulators never mail anyone: the code goes to the functions log
  if (process.env.FUNCTIONS_EMULATOR === 'true') {
    console.log(`[loginCodes] code for ${email}: ${code}`)
    return
  }
  const { createTransporter } = await import('./mailer.js')
  const transporter = createTransporter()
  await sendThroughThrottle(() => transporter.sendMail({
    from: SENDER,
    to: email,
    subject: `建中舞會購票系統登入驗證碼：${code}`,
    html: generateLoginCodeHTML(code, CODE_TTL_MINUTES),
    text: generateLoginCodeText(code, CODE_TTL_MINUTES),
    attachments: [heroAttachment()]
  }))
}

// 2nd gen, like createOrder: one instance serves many students at once when a
// sale opens. They run as the default compute service account, which signs
// the custom tokens (functions/README.md, Secrets).
const CALLABLE_OPTIONS = { region: REGION, cpu: 1, concurrency: 80, minInstances: LOGIN_CODE_MIN_INSTANCES }

export const sendLoginCode = onCall(
  { ...CALLABLE_OPTIONS, secrets: [...MAIL_SECRETS, TURNSTILE_SECRET] },
  async (request) => {
    const { data } = request
    const email = cleanLoginEmail(data?.email)
    if (!email) throw new HttpsError('invalid-argument', '只有建中及友校的學校信箱可以用驗證碼登入')

    // the request carries rawRequest as the 1st gen context did
    await requireTurnstile(data, request, LOGIN_CODE_ACTION)

    const existing = await findUser(email)
    if (existing?.disabled) throw new HttpsError('permission-denied', '此帳號已停用')

    const now = Date.now()
    await requireHourlySlot(now)

    const ref = db.doc(`loginCodes/${loginCodeId(email)}`)
    const code = newCode()
    const salt = randomBytes(16).toString('hex')
    const requestId = newRequestId()
    const key = requestKey(requestId)

    await db.runTransaction(async (tx) => {
      const entry = (await tx.get(ref)).data()
      const { recent, refusal } = sendAllowance(entry?.sentAt, now)
      if (refusal) throw new HttpsError('resource-exhausted', refusal)
      tx.set(ref, {
        email,
        // one code per request: the codes sent before stay as they are
        codes: {
          ...liveCodes(entry?.codes, now),
          [key]: {
            codeHash: hashCode(code, salt),
            salt,
            attempts: 0,
            expiresAt: Timestamp.fromMillis(now + CODE_TTL_MINUTES * 60_000)
          }
        },
        sentAt: [...recent, now],
        // a TTL policy on loginCodes.expireAt clears old entries, once the
        // send times kept here no longer count
        expireAt: Timestamp.fromMillis(now + HOUR_MS)
      })
    })

    try {
      await countHourlySlot(now).catch((error) => console.error('[loginCodes] hourly count failed:', error))
      await sendCodeMail(email, code)
    } catch (error) {
      console.error('[loginCodes] send failed:', error)
      // the code was never delivered: it must not be guessable meanwhile, nor
      // count as one of the address's sends (the student may try again at once)
      await ref.update({
        [`codes.${key}`]: FieldValue.delete(),
        sentAt: FieldValue.arrayRemove(now)
      }).catch(() => {})
      throw new HttpsError('unavailable', '驗證碼寄送失敗，請稍後再試')
    }

    // requestId: the page sends it back with the code (verifyLoginCode)
    return { sent: true, expiresInMinutes: CODE_TTL_MINUTES, requestId }
  }
)

export const verifyLoginCode = onCall(
  CALLABLE_OPTIONS,
  async ({ data }) => {
    const email = cleanLoginEmail(data?.email)
    const code = cleanCode(data?.code)
    if (!email) throw new HttpsError('invalid-argument', '只有建中及友校的學校信箱可以用驗證碼登入')
    if (!code) throw new HttpsError('invalid-argument', `請輸入信中的 ${CODE_LENGTH} 碼驗證碼`)

    // the code of the request this browser made: without its requestId (or
    // with someone else's guess at one) there is no code to try, and nothing
    // is counted against the codes of the address
    const key = requestKey(data?.requestId)
    const ref = db.doc(`loginCodes/${loginCodeId(email)}`)
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const now = Date.now()
      const entry = key ? snap.data()?.codes?.[key] : undefined
      const checked = checkEntry(entry, code, now)
      const at = `codes.${key}`
      const patch = checked.ok
        ? {
            // signed in: the address is its owner's. Every other code sent to
            // it ends, this one stays as a used code, and the owner's 10
            // codes an hour start over (the next code may go out at once)
            codes: { [key]: { expiresAt: entry.expiresAt } },
            sentAt: []
          }
        : {
            // keep the send times for the hourly limit, drop the code itself
            ...(checked.drop ? { [`${at}.codeHash`]: FieldValue.delete(), [`${at}.salt`]: FieldValue.delete() } : {}),
            ...(checked.wrong ? { [`${at}.attempts`]: FieldValue.increment(1) } : {})
          }
      if (entry && Object.keys(patch).length) tx.update(ref, patch)
      return checked
    })
    if (!result.ok) {
      // codeEnded: this code cannot be tried again (the page offers a new one)
      throw new HttpsError('permission-denied', result.error, { codeEnded: result.ended })
    }

    const user = await userForEmail(email)
    if (user.disabled) throw new HttpsError('permission-denied', '此帳號已停用')

    return { token: await getAuth().createCustomToken(user.uid) }
  }
)
