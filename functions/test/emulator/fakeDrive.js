// A fake Google Drive for the emulator tests of the functions that keep
// files there (drive.js): requests to Google's hosts are answered here, so
// nothing reaches Google. installFakeDrive() swaps it in for fetch.
import assert from 'node:assert/strict'

export const drive = { files: new Map(), nextId: 0, uploads: 0, failUpload: null, failShare: false, tokenError: null }
export const realFetch = globalThis.fetch

function parseUpload(body, contentType) {
  const boundary = contentType.match(/boundary=(.+)$/)[1]
  const buffer = Buffer.from(body)
  const separator = Buffer.from(`\r\n--${boundary}`)
  const metaStart = buffer.indexOf('\r\n\r\n') + 4
  const metaEnd = buffer.indexOf(separator, metaStart)
  const fileStart = buffer.indexOf('\r\n\r\n', metaEnd) + 4
  const fileEnd = buffer.indexOf(separator, fileStart)
  return { metadata: JSON.parse(buffer.subarray(metaStart, metaEnd).toString()), content: buffer.subarray(fileStart, fileEnd) }
}

async function fakeFetch(input, init = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url)
  if (url.hostname === 'oauth2.googleapis.com') {
    if (drive.tokenError) return Response.json({ error: drive.tokenError }, { status: 400 })
    // short-lived, so every call asks again and a revoked grant shows at once
    return Response.json({ access_token: 'fake-token', expires_in: 30 })
  }
  if (url.hostname !== 'www.googleapis.com') return realFetch(input, init)

  assert.equal(init.headers.Authorization, 'Bearer fake-token')
  const method = init.method || 'GET'
  const live = (id) => drive.files.has(id)

  if (method === 'GET' && url.pathname === '/drive/v3/files') {
    const name = url.searchParams.get('q').match(/^name = '(.*?)' and/)[1]
    const files = [...drive.files.entries()]
      .filter(([, file]) => file.folder && file.name === name && !file.trashed)
      .map(([id]) => ({ id }))
    return Response.json({ files })
  }
  if (method === 'POST' && url.pathname === '/drive/v3/files') {
    const id = `folder-${++drive.nextId}`
    drive.files.set(id, { ...JSON.parse(init.body), folder: true, trashed: false })
    return Response.json({ id })
  }
  if (method === 'POST' && url.pathname === '/upload/drive/v3/files') {
    const { metadata, content } = parseUpload(init.body, init.headers['Content-Type'])
    if (!live(metadata.parents[0])) return Response.json({ error: { message: 'File not found' } }, { status: 404 })
    if (drive.failUpload?.(++drive.uploads)) return Response.json({ error: { message: 'backend error' } }, { status: 500 })
    const id = `file-${++drive.nextId}`
    drive.files.set(id, { ...metadata, content, trashed: false })
    return Response.json({ id, webViewLink: `https://drive.google.com/file/d/${id}/view` })
  }
  if (method === 'POST' && /^\/drive\/v3\/files\/[^/]+\/permissions$/.test(url.pathname)) {
    const id = decodeURIComponent(url.pathname.split('/')[4])
    if (!live(id)) return Response.json({ error: { message: 'File not found' } }, { status: 404 })
    // as a Workspace that does not allow sharing outside it answers
    if (drive.failShare) return Response.json({ error: { message: 'publishOutNotPermitted' } }, { status: 403 })
    const file = drive.files.get(id)
    file.permissions = [...(file.permissions || []), JSON.parse(init.body)]
    return Response.json({ id: 'anyoneWithLink' })
  }
  if (method === 'PATCH' && url.pathname.startsWith('/drive/v3/files/')) {
    const id = decodeURIComponent(url.pathname.split('/').pop())
    if (!live(id)) return Response.json({ error: { message: 'File not found' } }, { status: 404 })
    Object.assign(drive.files.get(id), JSON.parse(init.body))
    return Response.json({ id })
  }
  throw new Error(`unexpected Drive call ${method} ${url}`)
}

export const folders = () => [...drive.files.values()].filter((file) => file.folder && !file.trashed)
export const filesIn = (folderId) => [...drive.files.values()].filter((file) => file.parents?.[0] === folderId && !file.trashed)

export function installFakeDrive() {
  globalThis.fetch = fakeFetch
}

export function restoreFetch() {
  globalThis.fetch = realFetch
}

// the Drive secrets set and every file gone, before each test
export function resetFakeDrive() {
  Object.assign(process.env, { DRIVE_CLIENT_ID: 'client', DRIVE_CLIENT_SECRET: 'secret', DRIVE_REFRESH_TOKEN: 'refresh' })
  Object.assign(drive, { files: new Map(), uploads: 0, failUpload: null, failShare: false, tokenError: null })
}
