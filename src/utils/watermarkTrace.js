// 截圖追查: which code a screenshot carries, confirmed against the codes
// handed out. Reads the present pattern (src/utils/screenWatermark.js) and,
// for screenshots from before November 2026, the old one
// (src/utils/screenWatermarkLegacy.js).
import { decodeWatermark } from './screenWatermark.js'
import { decodeLegacyWatermark } from './screenWatermarkLegacy.js'

// image: { width, height, data } as from getImageData; lookup(code) gives
// the record of a code, or null when it was never handed out.
// Gives back { code, owner, weak?, legacy? }, owner null when the code read
// is not on record, or null when the screenshot carries no code.
//
// Every way of reading is tried until one gives a code on record:
//   1. the present pattern, read for sure
//   2. codes the present pattern nearly gave (weak): a wrong code is as
//      good as random, and one random code in ten million is on record
//   3. the old pattern (legacy). Tried last because it takes a few seconds
//      more; also after a sure read not on record, since an old screenshot
//      gives the present reader something to read now and then
export async function traceScreenshot(image, lookup) {
  const present = decodeWatermark(image)
  if (present.ok) {
    const owner = await lookup(present.token)
    if (owner) return { code: present.token, owner }
  }
  for (const code of present.maybe || []) {
    const owner = await lookup(code)
    if (owner) return { code, owner, weak: true }
  }
  const old = decodeLegacyWatermark(image)
  if (old.ok) {
    const owner = await lookup(old.token)
    if (owner || !present.ok) return { code: old.token, owner, legacy: true }
  }
  return present.ok ? { code: present.token, owner: null } : null
}
