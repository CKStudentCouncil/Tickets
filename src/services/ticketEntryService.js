import { collection, getCountFromServer, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from 'src/boot/firebase'

// 入場驗票 (/admin/entry, functions/lib/ticketEntries.js): staff look a paper
// ticket up by its number, let it in, or undo an entry made by mistake.
// Entries are written only by the functions; staff read them for the
// count and the list of recent entries (firestore.rules).
//   ticketEntries/{stack#number}  { stack, name, serial, orderId,
//        customerName, unregistered, active, enteredAt / ByUid / ByName,
//        undoneAt / ByUid / ByName, updatedAt }

const lookupCallable = httpsCallable(functions, 'lookupTicketEntry')
const markCallable = httpsCallable(functions, 'markTicketEntry')
const undoCallable = httpsCallable(functions, 'undoTicketEntry')

// [{ serial, tickets }] for each number asked, in that order
export async function lookupTickets(serials) {
  const { data } = await lookupCallable({ serials })
  return data.results
}

// a ticket the lookup found ({ serial, stack, order }), or a number on no
// order staff let in anyway ({ serial, unregistered: true }). Resolves the
// entry; an entry already made rejects with code already-exists and the
// entry in details
export async function enterTicket({ serial, stack, orderId, unregistered = false }) {
  const { data } = await markCallable(orderId ? { serial, stack, orderId } : { serial, unregistered })
  return data.entry
}

export async function undoTicketEntry(id, reason = '') {
  const { data } = await undoCallable({ id, reason })
  return data.entry
}

const iso = (value) => (typeof value?.toDate === 'function' ? value.toDate().toISOString() : null)

const entryOf = (snap) => {
  const data = snap.data()
  return {
    id: snap.id,
    stack: data.stack,
    name: data.name || '',
    serial: data.serial || '',
    orderId: data.orderId || null,
    customerName: data.customerName || '',
    unregistered: data.unregistered === true,
    active: data.active === true,
    enteredAt: iso(data.enteredAt),
    enteredByName: data.enteredByName || '',
    enteredByUid: data.enteredByUid || '',
    undoneAt: iso(data.undoneAt),
    undoneByName: data.undoneByName || ''
  }
}

// the entries made or undone last, newest first; returns the unsubscribe
export function watchRecentEntries(onChange, onError, count = 20) {
  return onSnapshot(
    query(collection(db, 'ticketEntries'), orderBy('updatedAt', 'desc'), limit(count)),
    (snapshot) => onChange(snapshot.docs.map(entryOf)),
    onError
  )
}

// how many tickets are in now
export async function countEntered() {
  const snapshot = await getCountFromServer(query(collection(db, 'ticketEntries'), where('active', '==', true)))
  return snapshot.data().count
}
