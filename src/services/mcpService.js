import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from 'src/boot/firebase'

// MCP 唯讀連線 (functions/lib/mcp):
//   mcpAuthorization   the callable /mcp/authorize answers an AI tool's
//                      sign-in with (super admins and developers only)
//   mcpAccess/{uid}    { revokedBefore, revokedByUid }: grants the account
//                      approved before then no longer work (firestore.rules)

const authorizationCallable = httpsCallable(functions, 'mcpAuthorization')

// { clientName, redirectTo } of the sign-in request in the page's link
export async function describeMcpRequest(request) {
  const { data } = await authorizationCallable({ request, action: 'describe' })
  return data
}

// Where to send the browser: back to the AI tool, with a code or a refusal
export async function answerMcpRequest(request, approve) {
  const { data } = await authorizationCallable({ request, action: approve ? 'approve' : 'deny' })
  return data.redirectUri
}

// When the account last revoked its grants, or null
export async function fetchMcpRevokedAt(uid) {
  const snap = await getDoc(doc(db, 'mcpAccess', uid))
  return snap.exists() ? snap.data().revokedBefore?.toDate() || null : null
}

export async function revokeMcpGrants(uid, byUid) {
  await setDoc(doc(db, 'mcpAccess', uid), { revokedBefore: serverTimestamp(), revokedByUid: byUid })
}
