import { signInWithCustomToken } from 'firebase/auth'
import { httpsCallable } from 'firebase/functions'
import { auth, functions } from 'src/boot/firebase'

// 學校信箱驗證碼登入 (functions/lib/loginCodes.js): for students whose school
// blocks Google sign-in. The code proves the school mailbox is theirs; the
// account it signs in to is the one a Google sign-in with that email reaches.
const sendCallable = httpsCallable(functions, 'sendLoginCode')
const verifyCallable = httpsCallable(functions, 'verifyLoginCode')

// Mails the 6-digit code; resolves { expiresInMinutes }
export async function sendLoginCode(email, turnstileToken) {
  const { data } = await sendCallable({ email, turnstileToken })
  return data
}

// Checks the code and signs in; resolves the signed-in Firebase user
export async function signInWithLoginCode(email, code) {
  const { data } = await verifyCallable({ email, code })
  const { user } = await signInWithCustomToken(auth, data.token)
  return user
}
