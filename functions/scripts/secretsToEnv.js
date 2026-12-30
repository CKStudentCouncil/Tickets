// Copies the functions' credentials out of Secret Manager into
// functions/.env.<project>, for the move away from it (README.md,
// Credentials). Run once, on your own computer, after `firebase login`:
//
//   yarn secrets:export
//
// Names already in the file are left alone, values are never printed, and
// nothing in Secret Manager is changed or deleted.
import { execFileSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { CREDENTIALS } from '../lib/credentials.js'

const FUNCTIONS_DIR = fileURLToPath(new URL('..', import.meta.url))

// One line of the file; quoted when the value would not survive bare
export function envLine(name, value) {
  if (/^[\w./:@+=~,-]+$/.test(value)) return `${name}=${value}`
  if (/[\r\n]/.test(value)) throw new Error(`${name} has more than one line`)
  return `${name}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

export const namesIn = (text) => new Set([...text.matchAll(/^\s*(?:export\s+)?(\w+)\s*=/gm)].map((match) => match[1]))

function main() {
  const { projects } = JSON.parse(readFileSync(new URL('../../.firebaserc', import.meta.url), 'utf8'))
  const project = projects.default
  const fileName = `.env.${project}`
  const file = `${FUNCTIONS_DIR}${fileName}`

  // this repository is public: never write them to a file git would pick up
  try {
    execFileSync('git', ['check-ignore', '-q', fileName], { cwd: FUNCTIONS_DIR })
  } catch {
    console.error(`git does not ignore functions/${fileName}; nothing was written.`)
    process.exit(1)
  }

  const have = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const present = namesIn(have)
  const lines = []
  const failed = []
  for (const name of CREDENTIALS) {
    if (present.has(name)) {
      console.log(`${name}: already in the file`)
      continue
    }
    try {
      // `shell` for Windows, where the CLI is firebase.cmd; the arguments are
      // the fixed names above and .firebaserc's project
      const value = execFileSync('firebase', ['functions:secrets:access', name, '--project', project], {
        cwd: FUNCTIONS_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32'
      }).trim()
      if (!value) throw new Error('it is empty')
      lines.push(envLine(name, value))
      console.log(`${name}: copied`)
    } catch (error) {
      failed.push(name)
      console.error(`${name}: not copied (${String(error.stderr || error.message).trim()})`)
    }
  }

  if (lines.length) {
    appendFileSync(file, `${have && !have.endsWith('\n') ? '\n' : ''}${lines.join('\n')}\n`, { mode: 0o600 })
    chmodSync(file, 0o600)
  }
  if (failed.length) {
    console.error(`\nMissing: ${failed.join(', ')}. Add them to functions/${fileName} by hand before you deploy.`)
    process.exit(1)
  }
  console.log(`\nfunctions/${fileName} has every credential. Keep a copy somewhere safe, and never commit it.`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
