// Paper ticket numbers as typed: what counts as one, and a typed list of
// them. Its own module so the public 黃牛檢舉 page (src/pages/ScalperTipPage.vue)
// doesn't load the desk's ticket number logic (src/utils/ticketSerials.js),
// which re-exports these.

// SERIAL_PATTERN in functions/lib/ticketSerials.js
export const SERIAL_PATTERN = /^[A-Z0-9](?:[A-Z0-9-]{0,10}[A-Z0-9])?$/
export const SERIAL_MAX = 12

// what staff typed, as it is kept: '' when it is not a ticket number
export function cleanSerial(value) {
  const serial = String(value ?? '').normalize('NFKC').toUpperCase().replace(/\s+/g, '').replace(/^(?:NO\.?|#|№)/, '')
  return SERIAL_PATTERN.test(serial) ? serial : ''
}

// Ticket numbers as typed, with spaces, commas or 、 between them: the
// numbers, each once, and the pieces that are not one
export function parseSerialList(text) {
  const serials = []
  const invalid = []
  for (const piece of String(text ?? '').split(/[\s,，、;；]+/).filter(Boolean)) {
    const serial = cleanSerial(piece)
    if (!serial) invalid.push(piece)
    else if (!serials.includes(serial)) serials.push(serial)
  }
  return { serials, invalid }
}
