import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import test from 'node:test'

import { declaredParams } from 'firebase-functions/params'
import { CREDENTIALS } from '../../lib/credentials.js'
import { envLine, namesIn } from '../../scripts/secretsToEnv.js'

const root = fileURLToPath(new URL('../../..', import.meta.url))

test('every credential is asked for on deploy and none has a default', () => {
  const specs = new Map(declaredParams.map((param) => [param.name, param.toSpec()]))
  for (const name of CREDENTIALS) {
    assert.equal(specs.get(name)?.type, 'string', name)
    assert.equal(specs.get(name).default, undefined, name)
  }
})

test('the credentials file is neither committed nor uploaded with the functions', () => {
  const { projects } = JSON.parse(readFileSync(`${root}/.firebaserc`, 'utf8'))
  execFileSync('git', ['check-ignore', '-q', `functions/.env.${projects.default}`], { cwd: root })
  const { functions } = JSON.parse(readFileSync(`${root}/firebase.json`, 'utf8'))
  for (const { ignore } of [functions].flat()) assert.ok(ignore.includes('.env*'))
})

test('exported values read back as they were', () => {
  for (const value of ['AKIA123', 'a/b+c==', '1//0g-x_y', 'has space', 'has#hash', "it's"]) {
    assert.equal(parseEnv(envLine('NAME', value)).NAME, value)
  }
  assert.throws(() => envLine('NAME', 'two\nlines'))
  assert.deepEqual([...namesIn('# A=1\nB=2\nexport C="3"\n')], ['B', 'C'])
})
