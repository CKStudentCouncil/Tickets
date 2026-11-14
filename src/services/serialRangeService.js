import { doc, getDocFromServer, serverTimestamp, setDoc } from 'firebase/firestore'
import { db } from 'src/boot/firebase'
import { RANGE_TEXT_MAX } from 'src/utils/serialStock'

// 票號清點 (/super_admin/serialstock): the paper tickets' number ranges, kept as
// typed (src/utils/serialStock.js reads them), so every super admin sees the
// same list.
//   settings/serialRanges  { text, updatedAt, updatedByUid }
// Super admins only (firestore.rules: match /settings/serialRanges).

const rangesRef = () => doc(db, 'settings', 'serialRanges')

export { DEFAULT_RANGES_TEXT } from 'src/utils/serialStock'

// { text, updatedAt } as saved, or null when nothing is
export async function fetchSerialRanges() {
  const snapshot = await getDocFromServer(rangesRef())
  if (!snapshot.exists()) return null
  const data = snapshot.data()
  return typeof data.text === 'string' ? { text: data.text, updatedAt: data.updatedAt || null } : null
}

// A plain set replaces the document, as the rules take only these fields
export function saveSerialRanges(text, updatedByUid) {
  return setDoc(rangesRef(), {
    text: String(text ?? '').slice(0, RANGE_TEXT_MAX),
    updatedAt: serverTimestamp(),
    updatedByUid
  })
}
