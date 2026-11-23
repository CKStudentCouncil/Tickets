// Cloudflare Turnstile check for checkouts, the surveys and login codes. The browser
// solves the widget and sends its token as `turnstileToken` with the call;
// the token is checked here against Cloudflare's siteverify, never in the
// browser. Keep the actions in sync with the pages' <TurnstileWidget action>.
import { HttpsError } from './common.js'
import { ENFORCE_TURNSTILE, TURNSTILE_HOSTNAMES } from './params.js'

export const TURNSTILE_SECRET = 'TURNSTILE_SECRET'
export const CHECKOUT_ACTION = 'checkout' // the product page (createOrder)
export const SURVEY_ACTION = 'survey' // the system survey (submitSurvey)
export const PARTY_SURVEY_ACTION = 'party_survey' // the party survey (submitPartySurvey)
export const LOGIN_CODE_ACTION = 'login_code' // the login page's email code (sendLoginCode)

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const SITEVERIFY_TIMEOUT_MS = 10_000
const MAX_TOKEN_LENGTH = 2048

const failedError = () => new HttpsError('permission-denied', '人機驗證失敗，請重新驗證後再送出')
// a token solved before the sale opened (a page left open on a device whose
// clock runs ahead); the page resets its widget, so a new one is solved
const tooEarlyError = () => new HttpsError('permission-denied', '人機驗證需在開賣後完成，請等驗證重新完成後再送出一次')

export function parseHostnames(value) {
  return new Set(
    String(value || '')
      .split(',')
      .map((hostname) => hostname.trim())
      .filter(Boolean)
  )
}

// Resolves when Cloudflare accepts the token for `action` on one of
// `hostnames`, otherwise throws. Returns false instead of throwing when the
// token was already redeemed, so a retried checkout can be let through (see
// createOrder). Fails closed when siteverify cannot be reached.
// `issuedAfter` (optional) is called once the token is accepted and resolves
// to the earliest time it may have been solved (a Date, or null for any
// time); a token solved before that throws tooEarlyError.
export async function verifyTurnstile({ token, action, hostnames, secret, remoteip, issuedAfter, fetchImpl = fetch }) {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    throw failedError()
  }
  if (!secret || hostnames.size === 0) {
    console.error('[turnstile] TURNSTILE_SECRET or TURNSTILE_HOSTNAMES is not set')
    throw new HttpsError('failed-precondition', '人機驗證尚未設定完成，請聯絡班聯會')
  }

  let result
  try {
    const response = await fetchImpl(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
      body: new URLSearchParams({ secret, response: token, ...(remoteip ? { remoteip } : {}) })
    })
    if (!response.ok) throw new Error(`siteverify ${response.status}`)
    result = await response.json()
  } catch (error) {
    console.error('[turnstile] siteverify failed:', error)
    throw new HttpsError('unavailable', '人機驗證暫時無法使用，請稍後再試')
  }

  if (result?.success === true && result.action === action && hostnames.has(result.hostname)) {
    const floor = issuedAfter ? await issuedAfter() : null
    if (floor) {
      const solvedAt = Date.parse(result.challenge_ts)
      // without a readable challenge_ts the token is let through: a format
      // change at Cloudflare must not stop every checkout
      if (!Number.isFinite(solvedAt)) {
        console.error('[turnstile] siteverify gave no readable challenge_ts:', result.challenge_ts)
      } else if (solvedAt < floor.getTime()) {
        throw tooEarlyError()
      }
    }
    return true
  }
  if (result?.success !== true && result?.['error-codes']?.includes('timeout-or-duplicate')) return false
  if (result?.['error-codes']?.includes('invalid-input-secret')) {
    console.error('[turnstile] siteverify rejected TURNSTILE_SECRET')
  }
  throw failedError()
}

// The call's token checked for `action` while ENFORCE_TURNSTILE is on:
// resolves undefined when the check is off, otherwise as verifyTurnstile.
export function checkTurnstile(data, context, action, { issuedAfter } = {}) {
  if (!ENFORCE_TURNSTILE.value()) return Promise.resolve(undefined)
  return verifyTurnstile({
    issuedAfter,
    token: data?.turnstileToken,
    action,
    hostnames: parseHostnames(TURNSTILE_HOSTNAMES.value()),
    secret: process.env[TURNSTILE_SECRET]?.trim(),
    remoteip: context.rawRequest?.ip
  })
}

// For a one-off submission, which is never retried with the same token: an
// already redeemed token is refused like any other failed check.
export async function requireTurnstile(data, context, action) {
  if ((await checkTurnstile(data, context, action)) === false) throw failedError()
}
