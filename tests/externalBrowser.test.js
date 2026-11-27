// The inline scripts in index.html's <head>, run against a stand-in for the
// browser's location and history that resolves addresses as browsers do
// (WHATWG URL): LINE's in-app browser is sent to the same page with
// openExternalBrowser=1, other browsers drop that param, and no address can
// send the page to another site (a path starting with // once did, in LINE).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const head = html.slice(0, html.indexOf('</head>'))
const scripts = [...head.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*json)[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1])

const SITE = 'https://tickets.cksc.tw'
const LINE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.0.0'
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

// Opens `href` and returns { replacedWith } when a script called
// location.replace (the page the browser goes to next), else { href }, the
// address after any history.replaceState
function open(href, userAgent) {
  let current = new URL(href)
  let replacedWith = null
  const location = {
    get href() { return current.href },
    get origin() { return current.origin },
    get pathname() { return current.pathname },
    get search() { return current.search },
    get hash() { return current.hash },
    replace(url) { replacedWith ??= new URL(url, current).href }
  }
  const history = {
    replaceState(_state, _title, url) {
      const next = new URL(url, current)
      // as browsers do, with a SecurityError
      if (next.origin !== current.origin) throw new Error(`replaceState to another origin: ${next.href}`)
      current = next
    }
  }
  for (const script of scripts) runInNewContext(script, { window: { location, history }, navigator: { userAgent } })
  return replacedWith ? { replacedWith } : { href: current.href }
}

test('the head has the LINE script', () => {
  assert.ok(scripts.some((script) => script.includes('openExternalBrowser')))
})

test('LINE is sent to the same page with openExternalBrowser=1', () => {
  assert.deepEqual(open(`${SITE}/orders/CKS20261105K7Q2MX?a=1#top`, LINE), {
    replacedWith: `${SITE}/orders/CKS20261105K7Q2MX?a=1&openExternalBrowser=1#top`
  })
  assert.deepEqual(open(`${SITE}/`, LINE), { replacedWith: `${SITE}/?openExternalBrowser=1` })
})

test('LINE is not sent again once the param is there', () => {
  assert.deepEqual(open(`${SITE}/login?openExternalBrowser=1`, LINE), { href: `${SITE}/login?openExternalBrowser=1` })
})

test('other browsers drop the param and keep the rest', () => {
  assert.deepEqual(open(`${SITE}/login?redirect=%2Forders&openExternalBrowser=1#x`, SAFARI), {
    href: `${SITE}/login?redirect=%2Forders#x`
  })
})

test('no address sends the page to another site', () => {
  const addresses = [
    `${SITE}/?/.//evil.example/login`,
    `${SITE}//evil.example/login`,
    `${SITE}/.//evil.example/login`,
    `${SITE}/\\evil.example/login`,
    `${SITE}//evil.example/login?openExternalBrowser=1`,
    `${SITE}/?/.//evil.example/login&openExternalBrowser=1`
  ]
  for (const address of addresses) {
    for (const userAgent of [LINE, SAFARI]) {
      const result = open(address, userAgent)
      const landed = new URL(result.replacedWith ?? result.href)
      assert.equal(landed.origin, SITE, `${address} (${userAgent === LINE ? 'LINE' : 'Safari'}) went to ${landed.href}`)
    }
  }
})
