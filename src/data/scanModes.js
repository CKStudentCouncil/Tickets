// What the check-in camera reads (/admin/scan's 掃描方式). Each reader left
// off is work a slow phone no longer does: the student card reader and the
// ID card reader are each a round of OCR on every frame.
// Listed in the switch's order: three columns, the combined modes on top
export const SCAN_MODES = {
  auto: { label: '自動辨識', qr: true, student: true, idCard: true },
  'qr-student': { label: 'QR Code＋學生證', qr: true, student: true, idCard: false },
  'qr-idcard': { label: 'QR Code＋身分證／健保卡', qr: true, student: false, idCard: true },
  qr: { label: '只掃 QR Code', qr: true, student: false, idCard: false },
  student: { label: '只掃學生證', qr: false, student: true, idCard: false },
  idcard: { label: '只掃身分證／健保卡', qr: false, student: false, idCard: true }
}

export function scanReads(mode) {
  return SCAN_MODES[mode] || SCAN_MODES.auto
}

// A phone paired with a computer sends QR codes and student cards, never ID
// cards: its modes are these, and the others read what the phone can of them
export const PHONE_SCAN_MODES = ['auto', 'qr', 'student']

export function phoneScanMode(mode) {
  const { qr, student } = scanReads(mode)
  if (qr && !student) return 'qr'
  if (student && !qr) return 'student'
  // both, or neither (只掃身分證／健保卡): both
  return 'auto'
}
