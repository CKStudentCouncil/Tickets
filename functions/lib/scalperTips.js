import * as functions from 'firebase-functions/v1'
import { FieldValue } from 'firebase-admin/firestore'

import { ALREADY_EXISTS, db, HttpsError } from './common.js'
import { NO_SECRETS } from './credentials.js'
import { PARTY_YEAR, REGION } from './constants.js'
import { isValidRequestId } from './orderValidation.js'
import { FILE_TYPES, fileSafe, savedFolder, trashFiles, uploadSharedFiles } from './drive.js'
import { SERIAL_PATTERN } from './ticketSerials.js'
import { getTaiwanDateKey } from './time.js'

// 檢舉黃牛 (/report). Anyone signed in reports someone reselling tickets
// at a markup: where they saw it, what was said, and the evidence, links to
// the posts or screenshots of the messages (at least one of the two). An
// order number or paper ticket numbers help but are optional. The
// screenshots go to the council's Google Drive (drive.js), into a folder
// per party year, each viewable by anyone with its link, and only then is
// the tip saved.
// The year is the party's (PARTY_YEAR), whatever the page sends.
// Super admins and developers review the tips on /super_admin/scalper-tips
// (黃牛檢舉): the status and a reply the reporter sees, written by the client
// under firestore.rules. Deleting a tip moves its screenshots to the
// Drive's trash.
//
//   scalperTips/{requestId}   { platform, seller, price (or null), orderId,
//                             serials, description, links, photos: [{ fileId,
//                             name, contentType, size, url }], year,
//                             status: 'new', reply: '', reporterUid,
//                             reporterEmail, reporterName, createdAt }. A
//                             retried call returns it.
//   scalperTipFolders/{year}  { folderId, name }: that year's Drive folder.
//                             Written only here (denied by the rules).
//   scalperTipLimits/{uid}    { sent: [{ id (requestId), at (ms) }] }: the
//                             account's tips in the last 24 hours, counted
//                             before anything is uploaded. A withdrawn tip
//                             still counts. Written only here.
//
// The reporter reads the whole tip, so nothing on it is for staff alone.
// Who reported is not written into the Drive files, whose links may be
// passed on.

// Keep in sync with src/data/scalperTips.js
export const TIP_PLATFORMS = ['Instagram', 'Threads', 'Dcard', 'Facebook', 'LINE', 'Discord', '旋轉拍賣', '蝦皮', '當面', '其他']
export const TIP_LIMITS = {
  seller: 100,
  price: 100000,
  orderId: 40,
  serials: 20,
  description: 1000,
  links: 5,
  link: 500,
  photos: 6,
  reply: 300
}
// Callable payloads are capped at 10 MB and base64 adds ~33%
export const MAX_TIP_PHOTO_BYTES = 7 * 1024 * 1024
// per account, in any 24 hours
export const MAX_TIPS_PER_DAY = 10
export const TIP_FOLDER_NAME = 'CK Party Night 黃牛檢舉'
// CKS202611050001; nothing stricter, as other schools' prefixes differ
export const ORDER_ID_PATTERN = /^[A-Z0-9][A-Z0-9-]{3,39}$/

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const DAY_MS = 24 * 60 * 60 * 1000

const invalid = (message) => new HttpsError('invalid-argument', message)

// A web address as pasted, https:// added when it was left off; '' for
// anything else (another scheme, no domain, a login inside it, too long).
// Keep in sync with cleanLink in src/utils/scalperTips.js
export function cleanLink(value) {
  const text = String(value ?? '').trim()
  if (!text || text.length > TIP_LIMITS.link) return ''
  let url
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`)
  } catch {
    return ''
  }
  if (!['http:', 'https:'].includes(url.protocol)) return ''
  if (!url.hostname.includes('.') || url.username || url.password) return ''
  return url.href.length <= TIP_LIMITS.link ? url.href : ''
}

const text = (value) => (typeof value === 'string' ? value.trim() : '')

// { requestId, platform, seller, price, orderId, serials, description,
// links, photos: [{ name, contentType, data (base64) }], year }; returns the
// photos' content decoded
export function sanitizeScalperTipInput(data) {
  if (!isValidRequestId(data?.requestId)) throw invalid('檢舉請求無效，請重新整理後再試')

  const platform = data?.platform
  if (!TIP_PLATFORMS.includes(platform)) throw invalid('請選擇在哪裡看到')

  const seller = text(data?.seller)
  if (seller.length > TIP_LIMITS.seller) throw invalid(`賣家帳號或名稱最多 ${TIP_LIMITS.seller} 字`)

  const price = data?.price ?? null
  if (price !== null && (!Number.isInteger(price) || price < 1 || price > TIP_LIMITS.price)) {
    throw invalid(`開價必須是 1 到 ${TIP_LIMITS.price.toLocaleString()} 的整數`)
  }

  const orderId = text(data?.orderId).toUpperCase()
  if (orderId && !ORDER_ID_PATTERN.test(orderId)) throw invalid('訂單編號只會有英文字母和數字')

  const rawSerials = Array.isArray(data?.serials) ? data.serials : []
  if (rawSerials.length > TIP_LIMITS.serials) throw invalid(`票號最多 ${TIP_LIMITS.serials} 個`)
  if (!rawSerials.every((serial) => typeof serial === 'string' && SERIAL_PATTERN.test(serial))) {
    throw invalid('票號格式不正確')
  }
  const serials = [...new Set(rawSerials)]

  const description = text(data?.description)
  if (!description) throw invalid('請說明看到的情況')
  if (description.length > TIP_LIMITS.description) throw invalid(`說明最多 ${TIP_LIMITS.description} 字`)

  const rawLinks = Array.isArray(data?.links) ? data.links : []
  if (rawLinks.length > TIP_LIMITS.links) throw invalid(`連結最多 ${TIP_LIMITS.links} 個`)
  const cleaned = rawLinks.map(cleanLink)
  if (cleaned.includes('')) throw invalid('有連結不是網址，請貼上完整的網址')
  const links = [...new Set(cleaned)]

  const files = Array.isArray(data?.photos) ? data.photos : []
  if (files.length > TIP_LIMITS.photos) throw invalid(`截圖最多 ${TIP_LIMITS.photos} 張`)
  const photos = files.map((file) => {
    const contentType = String(file?.contentType || '')
    if (!PHOTO_TYPES.includes(contentType)) throw invalid('截圖只接受 JPG、PNG 或 WEBP 圖片')
    const type = FILE_TYPES[contentType]

    const content = Buffer.from(typeof file?.data === 'string' ? file.data : '', 'base64')
    if (content.length < 12 || !type.matches(content)) throw invalid('無法讀取截圖，請重新選擇')

    return { name: fileSafe(file?.name || '').slice(0, 100) || `screenshot.${type.ext}`, contentType, ext: type.ext, content }
  })
  if (photos.reduce((total, photo) => total + photo.content.length, 0) > MAX_TIP_PHOTO_BYTES) {
    throw invalid('截圖合計最多 7 MB')
  }

  if (!links.length && !photos.length) throw invalid('請附上連結或截圖，至少一項')

  // the party's year, not the page's: each year makes a Drive folder
  return { requestId: data.requestId, platform, seller, price, orderId, serials, description, links, photos, year: PARTY_YEAR }
}

// Sorts by date in the Drive folder: 20261112_Instagram_ticket.sell_a1b2c3_1.jpg
export function tipPhotoFileName(tip, photo, index, dateKey) {
  const id = tip.requestId.replace(/[^\w]/g, '').slice(0, 6)
  const seller = fileSafe(tip.seller.replace(/^@+/, '')).slice(0, 40)
  return [dateKey, fileSafe(tip.platform), seller, id, `${index + 1}.${photo.ext}`].filter(Boolean).join('_')
}

// Never who reported: a screenshot's link may be passed on
export function tipPhotoDescription(tip) {
  return [
    `黃牛檢舉：${tip.platform}${tip.seller ? ` ${tip.seller}` : ''}`,
    tip.price && `開價：每張 NT$ ${tip.price.toLocaleString()}`,
    `檢舉編號：${tip.requestId}`
  ].filter(Boolean).join('\n')
}

// MAX_TIPS_PER_DAY per account: a tip takes its place in the account's
// scalperTipLimits before its screenshots go up, in a transaction, so tips
// sent at the same time cannot all slip under it. A retry of the same tip
// (same requestId) holds the place it took.
const limitRef = (uid) => db.doc(`scalperTipLimits/${uid}`)

export async function reserveTipSlot(uid, requestId, now = Date.now()) {
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(limitRef(uid))
    const sent = (Array.isArray(snap.data()?.sent) ? snap.data().sent : [])
      .filter((item) => typeof item?.id === 'string' && Number(item.at) > now - DAY_MS)
    if (sent.some((item) => item.id === requestId)) return
    if (sent.length >= MAX_TIPS_PER_DAY) {
      throw new HttpsError('resource-exhausted', `一天最多檢舉 ${MAX_TIPS_PER_DAY} 次，請明天再試`)
    }
    tx.set(limitRef(uid), { sent: [...sent, { id: requestId, at: now }] })
  })
}

// A tip that was not saved gives its place back. Never throws: at worst the
// account waits a day for that one place.
async function releaseTipSlot(uid, requestId) {
  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(limitRef(uid))
      const sent = Array.isArray(snap.data()?.sent) ? snap.data().sent : []
      if (!sent.some((item) => item?.id === requestId)) return
      tx.set(limitRef(uid), { sent: sent.filter((item) => item?.id !== requestId) })
    })
  } catch (error) {
    console.error('[submitScalperTip] could not release a place:', error)
  }
}

const folderRef = (year) => db.doc(`scalperTipFolders/${year}`)

export const submitScalperTip = functions
  .region(REGION)
  .runWith({ secrets: NO_SECRETS, memory: '512MB', timeoutSeconds: 120 })
  .https.onCall(async (data, context) => {
    if (!context.auth?.uid) throw new HttpsError('unauthenticated', '請先登入')
    const uid = context.auth.uid
    const tip = sanitizeScalperTipInput(data)
    const tipRef = db.doc(`scalperTips/${tip.requestId}`)

    // the same tip was already saved (e.g. the response was lost)
    const tipSnap = await tipRef.get()
    if (tipSnap.exists) {
      if (tipSnap.data().reporterUid !== uid) throw invalid('檢舉請求無效，請重新整理後再試')
      return { id: tipRef.id }
    }

    await reserveTipSlot(uid, tip.requestId)

    let photos = []
    if (tip.photos.length) {
      const dateKey = getTaiwanDateKey()
      try {
        const folderId = await savedFolder(folderRef(tip.year), `${TIP_FOLDER_NAME} ${tip.year}`)
        photos = await uploadSharedFiles(folderId, tip.photos.map((photo, index) => ({
          ...photo,
          driveName: tipPhotoFileName(tip, photo, index, dateKey),
          description: tipPhotoDescription(tip)
        })), 'scalperTips')
      } catch (error) {
        console.error('[submitScalperTip] Drive upload failed:', error)
        await releaseTipSlot(uid, tip.requestId)
        // the owner deleted the folder: the next try makes a new one
        if (error.status === 404) await folderRef(tip.year).delete().catch(() => {})
        if (error.auth) {
          throw new HttpsError('failed-precondition', '截圖目前無法上傳；可以先只附連結，或稍後再試')
        }
        throw new HttpsError('unavailable', '截圖上傳失敗，請稍後再試')
      }
    }

    try {
      await tipRef.create({
        platform: tip.platform,
        seller: tip.seller,
        price: tip.price,
        orderId: tip.orderId,
        serials: tip.serials,
        description: tip.description,
        links: tip.links,
        photos,
        year: tip.year,
        status: 'new',
        reply: '',
        reporterUid: uid,
        reporterEmail: String(context.auth.token?.email || '').toLowerCase(),
        reporterName: String(context.auth.token?.name || '').trim().slice(0, 80),
        createdAt: FieldValue.serverTimestamp()
      })
    } catch (error) {
      await trashFiles(photos, 'scalperTips')
      // a retry of the same tip was saved first, with its own copies
      if (error.code === ALREADY_EXISTS) return { id: tipRef.id }
      console.error('[submitScalperTip] save failed:', error)
      await releaseTipSlot(uid, tip.requestId)
      throw new HttpsError('internal', '檢舉失敗，請稍後再試')
    }

    return { id: tipRef.id }
  })

// A withdrawn or deleted tip's screenshots go to the Drive's trash
export const trashScalperTipPhotos = functions
  .region(REGION)
  .runWith({ secrets: NO_SECRETS })
  .firestore.document('scalperTips/{tipId}')
  .onDelete(async (snapshot) => {
    const photos = snapshot.data()?.photos
    await trashFiles(Array.isArray(photos) ? photos.filter((photo) => photo?.fileId) : [], 'scalperTips')
  })
