import { httpsCallable } from 'firebase/functions'
import { functions } from 'src/boot/firebase'
import { RETRYABLE } from 'src/services/orderService'

// 領票確認 as buyers use it (functions/lib/receiptChecks.js); what super
// admins call is in receiptCheckAdminService.js.
//   receiptChecks/{orderId}  what was sent to an order's buyer and what they
//                            answered; super admins read them and mark one
//                            as dealt with (firestore.rules)

const getCallable = httpsCallable(functions, 'getReceiptCheck')
const submitCallable = httpsCallable(functions, 'submitReceiptCheck', { timeout: 120_000 })

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function withRetry(call) {
  for (let attempt = 1; ; attempt++) {
    try {
      return (await call()).data
    } catch (error) {
      if (!RETRYABLE.includes(error?.code) || attempt >= 3) throw error
      await wait(500 * attempt + Math.random() * 1000)
    }
  }
}

/* ---------- buyers, without signing in ---------- */

// what /receipt/:key shows; throws functions/not-found for a link that is
// not (or no longer) one
export const fetchReceiptCheck = (key) => withRetry(() => getCallable({ key }))

// { key, requestId, answer, serials, note, photos, source }; retried with the
// same requestId, so an answer and its photos are saved once
export const submitReceiptCheck = (input) => withRetry(() => submitCallable(input))
