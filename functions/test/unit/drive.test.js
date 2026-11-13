import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { DRIVE_SECRETS, LINK_VIEWER, shareByLink, uploadSharedFiles } from '../../lib/drive.js'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
  DRIVE_SECRETS.forEach((name) => delete process.env[name])
})

test('shareByLink lets anyone with the link view the file, unlisted', async () => {
  DRIVE_SECRETS.forEach((name) => { process.env[name] = `test-${name}` })
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init })
    const body = String(url).startsWith('https://oauth2.googleapis.com/')
      ? { access_token: 'access', expires_in: 3600 }
      : { id: 'anyoneWithLink' }
    return { ok: true, status: 200, json: async () => body }
  }

  await shareByLink('file/1')

  const share = calls.at(-1)
  assert.equal(share.url, 'https://www.googleapis.com/drive/v3/files/file%2F1/permissions?fields=id')
  assert.equal(share.init.method, 'POST')
  assert.equal(share.init.headers.Authorization, 'Bearer access')
  assert.deepEqual(JSON.parse(share.init.body), { type: 'anyone', role: 'reader', allowFileDiscovery: false })
  assert.deepEqual(LINK_VIEWER, JSON.parse(share.init.body))
})

test('a file given as copyOf is copied into the folder, shared, and kept with its size', async () => {
  DRIVE_SECRETS.forEach((name) => { process.env[name] = `test-${name}` })
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init })
    const body = String(url).startsWith('https://oauth2.googleapis.com/')
      ? { access_token: 'access', expires_in: 3600 }
      : { id: 'copy1', webViewLink: 'https://drive.google.com/file/d/copy1/view' }
    return { ok: true, status: 200, json: async () => body }
  }

  const saved = await uploadSharedFiles('folder1', [
    { copyOf: 'tip/1', size: 1234, driveName: 'a_1.jpg', name: 'IMG_1.jpg', contentType: 'image/jpeg', description: 'd' }
  ], 'test')

  const copy = calls.find((call) => call.url.includes('/copy'))
  assert.equal(copy.url, 'https://www.googleapis.com/drive/v3/files/tip%2F1/copy?fields=id,webViewLink')
  assert.deepEqual(JSON.parse(copy.init.body), { name: 'a_1.jpg', parents: ['folder1'], description: 'd' })
  assert.ok(calls.some((call) => call.url.includes('/files/copy1/permissions')))
  assert.deepEqual(saved, [{ fileId: 'copy1', name: 'IMG_1.jpg', contentType: 'image/jpeg', size: 1234, url: 'https://drive.google.com/file/d/copy1/view' }])
})

test('a copy of a file already gone is marked copySource', async () => {
  DRIVE_SECRETS.forEach((name) => { process.env[name] = `test-${name}` })
  globalThis.fetch = async (url) => String(url).startsWith('https://oauth2.googleapis.com/')
    ? { ok: true, status: 200, json: async () => ({ access_token: 'access', expires_in: 3600 }) }
    : { ok: false, status: 404, text: async () => 'not found' }
  await assert.rejects(
    uploadSharedFiles('folder1', [{ copyOf: 'gone', size: 1, driveName: 'x.jpg', name: 'x.jpg', contentType: 'image/jpeg' }], 'test'),
    (error) => error.copySource === true && error.status === 404
  )
})
