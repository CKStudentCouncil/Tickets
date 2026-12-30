// The passwords and API keys the functions use. They are plain environment
// variables from functions/.env.cksc-ticket, a file that is never committed
// (this repository is public), and not Secret Manager secrets, which are
// billed for every stored version. See README.md, Credentials.
import { defineString } from 'firebase-functions/params'

export const CREDENTIALS = [
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_REGION',
  'TURNSTILE_SECRET',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
  'GATE_PASS_SECRET',
  'DRIVE_CLIENT_ID',
  'DRIVE_CLIENT_SECRET',
  'DRIVE_REFRESH_TOKEN',
  'MCP_SIGNING_KEY'
]

// Declared without a default, so a deploy asks for a missing one (or fails,
// when it cannot ask) instead of shipping functions that cannot send mail.
// The code reads them from process.env.
CREDENTIALS.forEach((name) => defineString(name, { description: 'See functions/README.md, Credentials.' }))

// `secrets` of the functions that used Secret Manager before. The empty list
// has to be there: without the option a deploy leaves the function's old
// secrets bound, and they clash with the variables of the same name.
export const NO_SECRETS = []
