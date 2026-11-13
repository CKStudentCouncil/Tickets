// The council's Google Drive (DRIVE_OWNER), where 報帳 invoices
// (reimbursements.js) and 檢舉黃牛 screenshots (scalperTips.js) are kept.
// The functions act as that account through an OAuth
// refresh token it granted once with scripts/driveAuth.js, limited to the
// drive.file scope: they see only the folders and files they made
// themselves, nothing else in that Drive. Plain fetch against the REST API,
// so no Google API client is loaded.
//   DRIVE_CLIENT_ID, DRIVE_CLIENT_SECRET  the OAuth client (Desktop app) of
//                                         the Firebase project
//   DRIVE_REFRESH_TOKEN                   the account's grant
import { randomUUID } from 'node:crypto'
import { FieldValue } from 'firebase-admin/firestore'
import { ALREADY_EXISTS } from './common.js'

export const DRIVE_OWNER = 'ckhssc@gl.ck.tp.edu.tw'
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
export const DRIVE_SECRETS = ['DRIVE_CLIENT_ID', 'DRIVE_CLIENT_SECRET', 'DRIVE_REFRESH_TOKEN']

export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const API = 'https://www.googleapis.com/drive/v3'
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3'
export const FOLDER_TYPE = 'application/vnd.google-apps.folder'
const TIMEOUT_MS = 30_000

// `status` is the HTTP status; `auth` marks a grant that no longer works
// (revoked, or the secrets are wrong), which retrying does not fix
export class DriveError extends Error {
  constructor(message, { status = 0, auth = false } = {}) {
    super(message)
    this.name = 'DriveError'
    this.status = status
    this.auth = auth
  }
}

// An access token lasts an hour; one is kept per instance until shortly before
let cachedToken = null

async function accessToken() {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token

  const [clientId, clientSecret, refreshToken] = DRIVE_SECRETS.map((name) => process.env[name] || '')
  if (!clientId || !clientSecret || !refreshToken) {
    throw new DriveError('the DRIVE_* secrets are not set', { auth: true })
  }

  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok || !body.access_token) {
    // invalid_grant: revoked or expired; run scripts/driveAuth.js again
    throw new DriveError(`token refresh failed: ${body.error || response.status}`, {
      status: response.status,
      auth: response.status === 400 || response.status === 401
    })
  }

  cachedToken = {
    token: body.access_token,
    expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000
  }
  return cachedToken.token
}

async function call(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${await accessToken()}` },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  if (!response.ok) {
    if (response.status === 401) cachedToken = null
    const detail = await response.text().catch(() => '')
    throw new DriveError(
      `Drive ${init.method || 'GET'} ${new URL(url).pathname} ${response.status}: ${detail.slice(0, 300)}`,
      { status: response.status }
    )
  }
  return response.json()
}

/* ---------- reading (MCP 唯讀連線, lib/mcp/tools.js) ---------- */

export const FILE_FIELDS = 'id,name,mimeType,size,createdTime,modifiedTime,parents,description,trashed,webViewLink'

// files.list with Drive's own query language (q); drive.file shows only
// what the functions made: the 報帳 and 檢舉黃牛 folders and their files
export async function listFiles({ q = '', pageSize = 100, pageToken = '', orderBy = 'modifiedTime desc' } = {}) {
  const params = new URLSearchParams({
    fields: `nextPageToken,files(${FILE_FIELDS})`,
    pageSize: String(pageSize),
    spaces: 'drive',
    orderBy
  })
  if (q) params.set('q', q)
  if (pageToken) params.set('pageToken', pageToken)
  return call(`${API}/files?${params}`)
}

export async function fileMetadata(fileId) {
  return call(`${API}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(FILE_FIELDS)}`)
}

// The file's bytes; refuses one over maxBytes before downloading it
export async function downloadFile(fileId, maxBytes) {
  const response = await fetch(`${API}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${await accessToken()}` },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  if (!response.ok) {
    if (response.status === 401) cachedToken = null
    throw new DriveError(`Drive download ${response.status}`, { status: response.status })
  }
  const length = Number(response.headers.get('content-length'))
  if (maxBytes && length > maxBytes) {
    await response.body?.cancel().catch(() => {})
    throw new DriveError(`file is ${length} bytes, more than ${maxBytes}`, { status: 413 })
  }
  return Buffer.from(await response.arrayBuffer())
}

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=UTF-8' }
const quote = (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

// A folder this app made with that name, wherever the owner moved it; null if none
export async function findFolder(name) {
  const q = `name = ${quote(name)} and mimeType = '${FOLDER_TYPE}' and trashed = false`
  const params = new URLSearchParams({ q, fields: 'files(id)', pageSize: '1', spaces: 'drive' })
  const { files = [] } = await call(`${API}/files?${params}`)
  return files[0]?.id || null
}

// In the root of the owner's My Drive
export async function createFolder(name) {
  const { id } = await call(`${API}/files?fields=id`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ name, mimeType: FOLDER_TYPE })
  })
  return id
}

// A multipart/related upload: the file's metadata, then its content
export function multipartBody(metadata, contentType, content, boundary) {
  return Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`
    ),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ])
}

// Returns { id, webViewLink }
export async function uploadFile({ name, contentType, content, folderId, description = '' }) {
  const boundary = `cksc-${randomUUID()}`
  return call(`${UPLOAD_API}/files?uploadType=multipart&fields=id,webViewLink`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body: multipartBody({ name, parents: [folderId], description }, contentType, content, boundary)
  })
}

// A copy of a file this app made, into the folder; returns { id, webViewLink }.
// One already gone fails with status 404.
export async function copyFile(fileId, { name, folderId, description = '' }) {
  return call(`${API}/files/${encodeURIComponent(fileId)}/copy?fields=id,webViewLink`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ name, parents: [folderId], description })
  })
}

// Anyone with the file's link can view it, signed in or not; it does not
// show up in anyone's Drive search
export const LINK_VIEWER = { type: 'anyone', role: 'reader', allowFileDiscovery: false }

export async function shareByLink(fileId) {
  await call(`${API}/files/${encodeURIComponent(fileId)}/permissions?fields=id`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(LINK_VIEWER)
  })
}

// To the Drive's trash, where the owner can still restore it for 30 days.
// One already gone counts as done.
export async function trashFile(fileId) {
  try {
    await call(`${API}/files/${encodeURIComponent(fileId)}?fields=id`, {
      method: 'PATCH',
      headers: JSON_HEADERS,
      body: JSON.stringify({ trashed: true })
    })
  } catch (error) {
    if (error.status !== 404) throw error
  }
}

/* ---------- shared by the features that keep files here ---------- */

// What each accepted type's content starts with, so a file is what it claims
export const FILE_TYPES = {
  'image/jpeg': { ext: 'jpg', matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/png': { ext: 'png', matches: (b) => b.toString('latin1', 1, 4) === 'PNG' && b[0] === 0x89 },
  'image/webp': { ext: 'webp', matches: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
  'application/pdf': { ext: 'pdf', matches: (b) => b.toString('latin1', 0, 5) === '%PDF-' }
}

// Characters Drive takes but a downloaded copy's file system may not
export const fileSafe = (value) => String(value).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()

// The folder `ref` (a Firestore document only the functions write) keeps
// the id of, made with the first file put in it. Found again by name if
// the document was lost; a folder the owner deleted fails the next upload
// with a 404, and the caller then deletes `ref` so the try after makes a
// new one.
export async function savedFolder(ref, name) {
  const saved = (await ref.get()).data()?.folderId
  if (saved) return saved

  const found = await findFolder(name)
  const folderId = found || (await createFolder(name))
  try {
    await ref.create({ folderId, name, createdAt: FieldValue.serverTimestamp() })
    return folderId
  } catch (error) {
    if (error.code !== ALREADY_EXISTS) throw error
    // another call made one at the same time: theirs is kept
    if (!found) await trashFile(folderId).catch(() => {})
    return (await ref.get()).data().folderId
  }
}

// Never throws: a file left behind in the Drive is only untidy
export async function trashFiles(files, label) {
  const results = await Promise.allSettled(files.map((file) => trashFile(file.fileId)))
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.error(`[${label}] could not trash ${files[index].fileId}:`, result.reason)
    }
  })
}

// Uploads [{ driveName, name, contentType, content, description }] into the
// folder, each viewable by anyone with its link; returns what is saved of
// them: [{ fileId, name, contentType, size, url }]. A file given as
// { copyOf (a fileId this app made), size } instead of content is copied
// (one gone fails with `copySource` set). If one fails, those already up
// are trashed and the error is thrown.
export async function uploadSharedFiles(folderId, files, label) {
  const uploaded = []
  try {
    for (const file of files) {
      const { id, webViewLink } = file.copyOf
        ? await copyFile(file.copyOf, { name: file.driveName, folderId, description: file.description }).catch((error) => {
          if (error.status === 404) error.copySource = true
          throw error
        })
        : await uploadFile({
          name: file.driveName,
          contentType: file.contentType,
          content: file.content,
          folderId,
          description: file.description
        })
      uploaded.push({
        fileId: id,
        name: file.name,
        contentType: file.contentType,
        size: file.copyOf ? Number(file.size) || 0 : file.content.length,
        url: webViewLink || `https://drive.google.com/file/d/${id}/view`
      })
      // after the push, so a failure here trashes this file with the rest
      await shareByLink(id)
    }
    return uploaded
  } catch (error) {
    await trashFiles(uploaded, label)
    throw error
  }
}
