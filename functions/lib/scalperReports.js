import * as functions from 'firebase-functions/v1'

import { assertRole, db, HttpsError } from './common.js'
import { NO_SECRETS } from './credentials.js'
import { PARTY_YEAR, REGION } from './constants.js'
import { isValidRequestId } from './orderValidation.js'
import { FILE_TYPES, fileSafe, savedFolder, trashFiles, uploadSharedFiles } from './drive.js'
import { getTaiwanDateKey } from './time.js'

// 黃牛紀錄 (/super_admin/scalpers): the screenshots kept with a record.
// The record itself is written by the page under firestore.rules
// (scalperReports); its screenshots only here, as 檢舉黃牛's are
// (scalperTips.js): put in the council's Google Drive (drive.js), into a
// folder per party year, each viewable by anyone with its link, then added
// to the record. The page may only take screenshots off a record; those
// taken off, and all of a deleted record's, go to the Drive's trash.
// A record started from a tip (記入黃牛紀錄 on 黃牛檢舉) takes the tip's
// screenshots too: they are copied in the Drive, so the tip and the record
// each keep and trash their own.
//
//   scalperReports/{id}.photos  [{ fileId, name, contentType, size, url,
//                               requestId }]: requestId is the call that
//                               uploaded it, so a retried call adds nothing
//   scalperReportFolders/{year} { folderId, name }: that year's Drive folder.
//                               Written only here (denied by the rules).

// Keep in sync with src/data/scalperTips.js
export const MAX_REPORT_PHOTOS = 10
// Callable payloads are capped at 10 MB and base64 adds ~33%
export const MAX_REPORT_PHOTO_BYTES = 7 * 1024 * 1024
export const REPORT_FOLDER_NAME = 'CK Party Night 黃牛紀錄'

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']
// Firestore's own ids (20 characters) and the rules tests' ones; tips are
// saved under their requestId
const REPORT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const DRIVE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

const invalid = (message) => new HttpsError('invalid-argument', message)

// { requestId, reportId, photos: [{ name, contentType, data (base64) }],
// tipId, tipFileIds: the fileIds of that tip's screenshots to copy in };
// returns the photos' content decoded
export function sanitizeReportPhotosInput(data) {
  if (!isValidRequestId(data?.requestId)) throw invalid('上傳請求無效，請重新整理後再試')
  const reportId = data?.reportId
  if (typeof reportId !== 'string' || !REPORT_ID_PATTERN.test(reportId)) throw invalid('找不到這筆紀錄')

  const rawTipFileIds = Array.isArray(data?.tipFileIds) ? data.tipFileIds : []
  if (!rawTipFileIds.every((id) => typeof id === 'string' && DRIVE_ID_PATTERN.test(id))) throw invalid('檢舉的截圖無效')
  const tipFileIds = [...new Set(rawTipFileIds)]
  const tipId = tipFileIds.length ? data?.tipId : ''
  if (tipFileIds.length && (typeof tipId !== 'string' || !REPORT_ID_PATTERN.test(tipId))) throw invalid('找不到這筆檢舉')

  const files = Array.isArray(data?.photos) ? data.photos : []
  if (!files.length && !tipFileIds.length) throw invalid('請選擇截圖')
  if (files.length + tipFileIds.length > MAX_REPORT_PHOTOS) throw invalid(`一筆紀錄最多 ${MAX_REPORT_PHOTOS} 張截圖`)
  const photos = files.map((file) => {
    const contentType = String(file?.contentType || '')
    if (!PHOTO_TYPES.includes(contentType)) throw invalid('截圖只接受 JPG、PNG 或 WEBP 圖片')
    const type = FILE_TYPES[contentType]

    const content = Buffer.from(typeof file?.data === 'string' ? file.data : '', 'base64')
    if (content.length < 12 || !type.matches(content)) throw invalid('無法讀取截圖，請重新選擇')

    return { name: fileSafe(file?.name || '').slice(0, 100) || `screenshot.${type.ext}`, contentType, ext: type.ext, content }
  })
  if (photos.reduce((total, photo) => total + photo.content.length, 0) > MAX_REPORT_PHOTO_BYTES) {
    throw invalid('截圖一次合計最多 7 MB，請分次上傳')
  }

  return { requestId: data.requestId, reportId, photos, tipId, tipFileIds }
}

// The tip's screenshots named in tipFileIds, ready to be copied, in the
// order given; throws if the tip is gone or does not have one of them
export function tipPhotosToCopy(tip, tipFileIds) {
  if (!tipFileIds.length) return []
  if (!tip) throw new HttpsError('not-found', '這筆檢舉已被刪除，它的截圖無法帶入；請移除後再儲存')
  const byId = new Map((Array.isArray(tip.photos) ? tip.photos : []).map((photo) => [photo?.fileId, photo]))
  return tipFileIds.map((fileId) => {
    const photo = byId.get(fileId)
    const type = FILE_TYPES[photo?.contentType]
    if (!photo || !type) throw invalid('檢舉沒有這張截圖，請重新整理後再試')
    return { copyOf: fileId, name: String(photo.name || '').slice(0, 100) || `screenshot.${type.ext}`, contentType: photo.contentType, ext: type.ext, size: photo.size }
  })
}

// What the record is about, for the names in the Drive folder
const subjectOf = (report) => report.orderId || (report.serials?.length ? `No.${report.serials.slice(0, 3).join('-')}` : '')

// Sorts by date in the Drive folder: 20261112_CKS202611050001_a1b2c3_1.jpg
export function reportPhotoFileName(report, reportId, photo, index, dateKey) {
  const id = reportId.replace(/[^\w]/g, '').slice(0, 6)
  return [dateKey, fileSafe(subjectOf(report)).slice(0, 40), id, `${index + 1}.${photo.ext}`].filter(Boolean).join('_')
}

// Never who is suspected by name: a screenshot's link may be passed on
export function reportPhotoDescription(report, reportId) {
  return [`黃牛紀錄：${subjectOf(report) || '未連結訂單'}`, `紀錄編號：${reportId}`].join('\n')
}

const reportPhotos = (data) => (Array.isArray(data?.photos) ? data.photos : [])

// The photos of `before` that `after` no longer has; all of them once deleted
export function removedPhotos(before, after) {
  const kept = new Set(reportPhotos(after).map((photo) => photo?.fileId))
  return reportPhotos(before).filter((photo) => photo?.fileId && !kept.has(photo.fileId))
}

const folderRef = (year) => db.doc(`scalperReportFolders/${year}`)

// Returns { photos }: all of the record's screenshots, these added
export const addScalperReportPhotos = functions
  .region(REGION)
  .runWith({ secrets: NO_SECRETS, memory: '512MB', timeoutSeconds: 120 })
  .https.onCall(async (data, context) => {
    await assertRole(context, 'super_admin')
    const input = sanitizeReportPhotosInput(data)
    const reportRef = db.doc(`scalperReports/${input.reportId}`)

    const reportSnap = await reportRef.get()
    if (!reportSnap.exists) throw new HttpsError('not-found', '找不到這筆紀錄，可能已被刪除')
    const report = reportSnap.data()
    const current = reportPhotos(report)
    // the same call already added them (e.g. the response was lost)
    if (current.some((photo) => photo?.requestId === input.requestId)) return { photos: current }
    if (current.length + input.photos.length + input.tipFileIds.length > MAX_REPORT_PHOTOS) {
      throw invalid(`一筆紀錄最多 ${MAX_REPORT_PHOTOS} 張截圖，已有 ${current.length} 張`)
    }
    const tipSnap = input.tipFileIds.length ? await db.doc(`scalperTips/${input.tipId}`).get() : null
    // the tip's first, as the page shows them
    const files = [...tipPhotosToCopy(tipSnap?.exists ? tipSnap.data() : null, input.tipFileIds), ...input.photos]

    let uploaded
    try {
      const dateKey = getTaiwanDateKey()
      const folderId = await savedFolder(folderRef(PARTY_YEAR), `${REPORT_FOLDER_NAME} ${PARTY_YEAR}`)
      uploaded = await uploadSharedFiles(folderId, files.map((photo, index) => ({
        ...photo,
        driveName: reportPhotoFileName(report, input.reportId, photo, current.length + index, dateKey),
        description: reportPhotoDescription(report, input.reportId)
      })), 'scalperReports')
    } catch (error) {
      console.error('[addScalperReportPhotos] Drive upload failed:', error)
      if (error.copySource) {
        throw new HttpsError('failed-precondition', '檢舉的截圖已不在雲端硬碟，請移除後再儲存')
      }
      // the owner deleted the folder: the next try makes a new one
      if (error.status === 404) await folderRef(PARTY_YEAR).delete().catch(() => {})
      if (error.auth) throw new HttpsError('failed-precondition', '截圖目前無法上傳，請稍後再試')
      throw new HttpsError('unavailable', '截圖上傳失敗，請稍後再試')
    }
    const added = uploaded.map((photo) => ({ ...photo, requestId: input.requestId }))

    // the record as it is now: it may have changed or gone during the upload
    let outcome
    try {
      outcome = await db.runTransaction(async (tx) => {
        const snap = await tx.get(reportRef)
        if (!snap.exists) return { status: 'gone' }
        const photos = reportPhotos(snap.data())
        if (photos.some((photo) => photo?.requestId === input.requestId)) return { status: 'already', photos }
        if (photos.length + added.length > MAX_REPORT_PHOTOS) return { status: 'full', count: photos.length }
        const next = [...photos, ...added]
        tx.update(reportRef, { photos: next })
        return { status: 'added', photos: next }
      })
    } catch (error) {
      console.error('[addScalperReportPhotos] save failed:', error)
      await trashFiles(uploaded, 'scalperReports')
      throw new HttpsError('internal', '截圖儲存失敗，請稍後再試')
    }

    if (outcome.status === 'added') return { photos: outcome.photos }
    await trashFiles(uploaded, 'scalperReports')
    if (outcome.status === 'already') return { photos: outcome.photos }
    if (outcome.status === 'gone') throw new HttpsError('not-found', '找不到這筆紀錄，可能已被刪除')
    throw invalid(`一筆紀錄最多 ${MAX_REPORT_PHOTOS} 張截圖，已有 ${outcome.count} 張`)
  })

// Screenshots taken off a record, and all of a deleted one's, go to the
// Drive's trash
export const trashScalperReportPhotos = functions
  .region(REGION)
  .runWith({ secrets: NO_SECRETS })
  .firestore.document('scalperReports/{reportId}')
  .onWrite(async (change) => {
    const removed = removedPhotos(change.before.data(), change.after.exists ? change.after.data() : null)
    if (removed.length) await trashFiles(removed, 'scalperReports')
  })
