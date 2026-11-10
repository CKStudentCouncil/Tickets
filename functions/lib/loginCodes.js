// 學校信箱驗證碼登入: some 友校 block Google sign-in for third-party apps
// (400 admin_policy_enforced), so their students prove they own their
// school mailbox with a 6-digit code instead. sendLoginCode mails the code;
// verifyLoginCode checks it and returns a custom token for the Firebase user
// with that email (the same one a Google sign-in would reach, created with
// emailVerified: true if there is none yet). Everything downstream (rules,
// createOrder, accountSchoolOf / isEduAccount) only reads the token's email
// and email_verified, so the account counts as that school's.
//
// Only student accounts of 建中 and the 友校 may use it: staff accounts and
// pending staff invites keep signing in with Google (and its 2-step
// verification), and the domain list keeps the sender from being used to
// mail anyone else.
import * as functions from 'firebase-functions/v1'
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { getAuth } from 'firebase-admin/auth'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'

import { db, HttpsError } from './common.js'
import { FRIEND_SCHOOL_DOMAINS, REGION, ROLE_RANK, SCHOOL_ACCOUNT_DOMAIN } from './constants.js'
import { MAIL_SECRETS, SENDER } from './mailSender.js'
import { LOGIN_CODES_PER_HOUR } from './params.js'
import { LOGIN_CODE_ACTION, TURNSTILE_SECRET, requireTurnstile } from './turnstile.js'
import { generateLoginCodeHTML, generateLoginCodeText } from '../templates/loginCode.js'
import { heroAttachment } from '../templates/shared.js'

// Keep in sync with src/services/loginCodeService.js
export const LOGIN_CODE_DOMAINS = new Set([SCHOOL_ACCOUNT_DOMAIN, ...Object.values(FRIEND_SCHOOL_DOMAINS)])
export const CODE_LENGTH = 6
export const CODE_TTL_MINUTES = 10
export const RESEND_COOLDOWN_MS = 60_000
export const SENDS_PER_EMAIL_PER_HOUR = 5
export const MAX_ATTEMPTS = 5
const HOUR_MS = 3_600_000

const LOCAL_PART = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/

// The address in lower case when it is one of LOGIN_CODE_DOMAINS, else ''
export function cleanLoginEmail(value) {
  const email = String(value || '').trim().toLowerCase()
  if (email.length > 254) return ''
  const at = email.lastIndexOf('@')
  if (at < 1) return ''
  const local = email.slice(0, at)
  const domain = email.slice(at + 1)
  return LOCAL_PART.test(local) && !local.includes('..') && LOGIN_CODE_DOMAINS.has(domain) ? email : ''
}

export const newCode = () => String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0')

export const hashCode = (code, salt) => createHash('sha256').update(`${salt}:${code}`).digest('hex')

export function codeMatches(code, salt, expectedHash) {
  const actual = Buffer.from(hashCode(code, salt), 'hex')
  const expected = Buffer.from(String(expectedHash || ''), 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

// loginCodes/{id}: not the address itself, so ids in logs carry no email
export const loginCodeId = (email) => createHash('sha256').update(email).digest('hex')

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
// entry. `ok` lets the sign-in through.
export function checkEntry(entry, code, now) {
  if (!entry) return { ok: false, drop: false, error: '請先寄送驗證碼' }
  // used, ended or never delivered: the hash is gone
  if (!entry.codeHash) return { ok: false, drop: false, error: '驗證碼已失效，請重新寄送' }
  if (millis(entry.expiresAt) <= now) return { ok: false, drop: true, error: '驗證碼已過期，請重新寄送' }
  if ((entry.attempts || 0) >= MAX_ATTEMPTS) return { ok: false, drop: true, error: '錯誤次數過多，請重新寄送驗證碼' }
  if (codeMatches(code, entry.salt, entry.codeHash)) return { ok: true, drop: true, error: '' }
  const left = MAX_ATTEMPTS - (entry.attempts || 0) - 1
  return left > 0
    ? { ok: false, drop: false, error: `驗證碼錯誤，還可以再試 ${left} 次` }
    : { ok: false, drop: true, error: '錯誤次數過多，請重新寄送驗證碼' }
}

const millis = (value) => value?.toMillis?.() ?? (Number.isFinite(value) ? value : 0)

const staffError = () =>
  new HttpsError('failed-precondition', '幹部帳號請使用 Google 登入')

// Staff, and anyone invited to be staff, keep signing in with Google
async function assertNotStaff(email, uid) {
  const [userSnap, inviteSnap] = await Promise.all([
    uid ? db.doc(`users/${uid}`).get() : Promise.resolve(null),
    db.doc(`pendingUsers/${email}`).get()
  ])
  const isStaff = (role) => Object.hasOwn(ROLE_RANK, role) && ROLE_RANK[role] > 0
  if (isStaff(userSnap?.data()?.role) || isStaff(inviteSnap.data()?.role)) throw staffError()
}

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
// so a flood of addresses cannot run the SES account's reputation down. Read
// then incremented without a transaction: a slight overshoot is fine.
async function takeHourlySlot(now) {
  const limit = LOGIN_CODES_PER_HOUR.value()
  if (!limit) return
  const ref = db.doc(`loginCodeCounters/${Math.floor(now / HOUR_MS)}`)
  const snap = await ref.get()
  if ((snap.data()?.count || 0) >= limit) {
    throw new HttpsError('resource-exhausted', '目前登入驗證碼寄送量過大，請稍後再試，或改用 Google 登入')
  }
  await ref.set({ count: FieldValue.increment(1), expireAt: Timestamp.fromMillis(now + 2 * HOUR_MS) }, { merge: true })
}

async function sendCodeMail(email, code) {
  // emulators never mail anyone: the code goes to the functions log
  if (process.env.FUNCTIONS_EMULATOR === 'true') {
    console.log(`[loginCodes] code for ${email}: ${code}`)
    return
  }
  const { createTransporter } = await import('./mailer.js')
  await createTransporter().sendMail({
    from: SENDER,
    to: email,
    subject: `建中舞會購票系統登入驗證碼：${code}`,
    html: generateLoginCodeHTML(code, CODE_TTL_MINUTES),
    text: generateLoginCodeText(code, CODE_TTL_MINUTES),
    attachments: [heroAttachment()]
  })
}

export const sendLoginCode = functions
  .region(REGION)
  .runWith({ secrets: [...MAIL_SECRETS, TURNSTILE_SECRET] })
  .https.onCall(async (data, context) => {
    const email = cleanLoginEmail(data?.email)
    if (!email) throw new HttpsError('invalid-argument', '只有建中及友校的學校信箱可以用驗證碼登入')

    await requireTurnstile(data, context, LOGIN_CODE_ACTION)

    const existing = await findUser(email)
    if (existing?.disabled) throw new HttpsError('permission-denied', '此帳號已停用')
    await assertNotStaff(email, existing?.uid)

    const now = Date.now()
    const ref = db.doc(`loginCodes/${loginCodeId(email)}`)
    const code = newCode()
    const salt = randomBytes(16).toString('hex')

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const { recent, refusal } = sendAllowance(snap.data()?.sentAt, now)
      if (refusal) throw new HttpsError('resource-exhausted', refusal)
      tx.set(ref, {
        email,
        codeHash: hashCode(code, salt),
        salt,
        attempts: 0,
        sentAt: [...recent, now],
        expiresAt: Timestamp.fromMillis(now + CODE_TTL_MINUTES * 60_000),
        // a TTL policy on loginCodes.expireAt clears old entries
        expireAt: Timestamp.fromMillis(now + HOUR_MS)
      })
    })

    await takeHourlySlot(now)

    try {
      await sendCodeMail(email, code)
    } catch (error) {
      console.error('[loginCodes] send failed:', error)
      // the code was never delivered: it must not be guessable meanwhile
      await ref.update({ codeHash: FieldValue.delete(), salt: FieldValue.delete() }).catch(() => {})
      throw new HttpsError('unavailable', '驗證碼寄送失敗，請稍後再試')
    }

    return { sent: true, expiresInMinutes: CODE_TTL_MINUTES }
  })

export const verifyLoginCode = functions
  .region(REGION)
  .https.onCall(async (data) => {
    const email = cleanLoginEmail(data?.email)
    const code = String(data?.code ?? '').replace(/\s/g, '')
    if (!email) throw new HttpsError('invalid-argument', '只有建中及友校的學校信箱可以用驗證碼登入')
    if (!new RegExp(`^[0-9]{${CODE_LENGTH}}$`).test(code)) {
      throw new HttpsError('invalid-argument', `請輸入 ${CODE_LENGTH} 位數驗證碼`)
    }

    const ref = db.doc(`loginCodes/${loginCodeId(email)}`)
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const entry = snap.data()
      const checked = checkEntry(entry, code, Date.now())
      if (checked.ok || checked.drop) {
        // keep the send times for the hourly limit, drop the code itself
        if (snap.exists) tx.update(ref, { codeHash: FieldValue.delete(), salt: FieldValue.delete() })
      } else if (entry?.codeHash) {
        tx.update(ref, { attempts: FieldValue.increment(1) })
      }
      return checked
    })
    if (!result.ok) throw new HttpsError('permission-denied', result.error)

    const user = await userForEmail(email)
    if (user.disabled) throw new HttpsError('permission-denied', '此帳號已停用')
    await assertNotStaff(email, user.uid)

    return { token: await getAuth().createCustomToken(user.uid) }
  })
