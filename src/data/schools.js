// Keep in sync with functions/lib/constants.js
export const SCHOOL_CODES = {
  建國中學: 'CKS',
  北一女中: 'TFG',
  中山女高: 'ZS',
  景美女中: 'JM',
  成功高中: 'CG',
  師大附中: 'HSNU',
  建中家長會: 'CKP',
  建中老師: 'CKT',
  其他學校或社會人士: 'O'
}

export const SCHOOLS = Object.keys(SCHOOL_CODES)

// 路宣登記: the school of every street sale (not chosen at checkout), its own
// identity in the admin lists and the sales report. Keep in sync with
// functions/lib/constants.js
export const STREET_SCHOOL = '路宣'

// 本校: tickets marked 本校學生 (campus_students) are for its students only,
// bought while signed in with a school Google account
export const HOME_SCHOOL = '建國中學'
export const SCHOOL_ACCOUNT_DOMAIN = 'gl.ck.tp.edu.tw'

// A 建中 student's school account is ck{學號}@gl.ck.tp.edu.tw: scanning a
// student card at the door finds that account's orders (the 友校 accounts:
// STUDENT_ACCOUNT_PREFIXES). Keep in sync with functions/lib/constants.js
export const STUDENT_ACCOUNT_PREFIX = 'ck'
export const STUDENT_ID_LENGTH = [6, 8]
export const STUDENT_ID_PATTERN = /^[0-9]{6,8}$/
// what is printed on a student card: 11 and six digits, 11x00xxx at 建中
// and e.g. 11312345 at a 友校. The card reader only takes numbers like
// this; other numbers on the card are left out
export const CARD_ID_PATTERN = /^11[0-9]{6}$/
const HOME_CARD_ID_PATTERN = /^11[0-9]00[0-9]{3}$/

// where a 建中 card prints the 學號: small, at the bottom right under the
// photo, as [x0, y0, x1, y1] of the upright card (with room for a card
// found a little off)
export const CARD_ID_CORNER = [0.55, 0.72, 1, 1]

// The 學號 a card read stands for: the leading 11 of a 建中 11x00xxx is
// often read as 41, 71 or a single 1, so digits ending in x00xxx are taken
// as 11x00xxx. '' when they can't be one
export function repairCardId(digits) {
  const text = String(digits ?? '')
  if (CARD_ID_PATTERN.test(text)) return text
  if (!/^\d{7,9}$/.test(text) || !/\d00\d{3}$/.test(text)) return ''
  const fixed = `11${text.slice(-6)}`
  return HOME_CARD_ID_PATTERN.test(fixed) ? fixed : ''
}

// The 學號 typed or read off a card, or '' when it is not one
export function cleanStudentId(value) {
  const id = String(value ?? '').normalize('NFKC').replace(/\s+/g, '')
  return STUDENT_ID_PATTERN.test(id) ? id : ''
}

// A student's school account at 建中 and each 友校 is {prefix}{學號}@{domain}:
// ck11300123@gl.ck.tp.edu.tw, d11312345@gapps.fg.tp.edu.tw, and the 學號
// alone at the other 友校 (11412345@m2.csghs.tp.edu.tw). Keep in sync with
// functions/lib/constants.js
export const STUDENT_ACCOUNT_PREFIXES = {
  建國中學: STUDENT_ACCOUNT_PREFIX,
  北一女中: 'd',
  中山女高: '',
  景美女中: '',
  成功高中: '',
  師大附中: ''
}

const accountDomainOf = (school) =>
  school === HOME_SCHOOL ? SCHOOL_ACCOUNT_DOMAIN : Object.hasOwn(FRIEND_SCHOOL_DOMAINS, school) ? FRIEND_SCHOOL_DOMAINS[school] : ''

// the school account of a 學號 at 建中 (the default) or a 友校, or ''
export function studentAccountEmail(studentId, school = HOME_SCHOOL) {
  const id = cleanStudentId(studentId)
  const domain = accountDomainOf(school)
  return id && domain ? `${STUDENT_ACCOUNT_PREFIXES[school]}${id}@${domain}` : ''
}

// { school, studentId } of a 建中 or 友校 student account, or null
export function accountStudent(email) {
  const school = accountSchoolOf(email)
  if (!school) return null
  const address = String(email).trim().toLowerCase()
  const name = address.slice(0, address.lastIndexOf('@'))
  const prefix = STUDENT_ACCOUNT_PREFIXES[school]
  const studentId = name.startsWith(prefix) ? cleanStudentId(name.slice(prefix.length)) : ''
  return studentId ? { school, studentId } : null
}

// the 學號 of a 建中 or 友校 student account, or ''
export function accountStudentId(email) {
  return accountStudent(email)?.studentId || ''
}

// 友校: their students' school Google account domains, for the 友校帳號
// sign-in and tickets sold to 建中及友校 only (friendSchoolsOnly). Keep in
// sync with functions/lib/constants.js
export const TFG_DOMAIN = 'gapps.fg.tp.edu.tw'
export const ZS_DOMAIN = 'm2.csghs.tp.edu.tw'
export const JM_DOMAIN = 'cmgsh.tp.edu.tw'
export const CG_DOMAIN = 'gafe.cksh.tp.edu.tw'
export const HSNU_DOMAIN = 'gs.hs.ntnu.edu.tw'

export const FRIEND_SCHOOL_DOMAINS = {
  北一女中: TFG_DOMAIN,
  中山女高: ZS_DOMAIN,
  景美女中: JM_DOMAIN,
  成功高中: CG_DOMAIN,
  師大附中: HSNU_DOMAIN
}

export const FRIEND_SCHOOLS = Object.keys(FRIEND_SCHOOL_DOMAINS)

// 學校信箱驗證碼登入: 友校 whose Google Workspace blocks Google sign-in for
// outside sites (400 admin_policy_enforced); picking one on the login page
// goes straight to a code mailed to the school mailbox
export const CODE_LOGIN_SCHOOLS = ['師大附中']

// The domains that may sign in with a code: 建中 and the 友校 (staff among
// them). Keep in sync with functions/lib/loginCodes.js
export const LOGIN_CODE_DOMAINS = [SCHOOL_ACCOUNT_DOMAIN, ...Object.values(FRIEND_SCHOOL_DOMAINS)]

// the part before the @: no `+` aliases, which the school's mail would
// deliver to the same mailbox as another account. Keep in sync with
// LOCAL_PART in functions/lib/loginCodes.js
const LOGIN_CODE_LOCAL_PART = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/

// whether the address ends in one of LOGIN_CODE_DOMAINS
export function isLoginCodeDomain(email) {
  const address = String(email || '').trim().toLowerCase()
  const at = address.lastIndexOf('@')
  return at > 0 && LOGIN_CODE_DOMAINS.includes(address.slice(at + 1))
}

// Whether sendLoginCode takes the address. Keep in sync with cleanLoginEmail
// in functions/lib/loginCodes.js
export function isLoginCodeEmail(email) {
  const address = String(email || '').trim().toLowerCase()
  if (address.length > 254 || !isLoginCodeDomain(address)) return false
  const local = address.slice(0, address.lastIndexOf('@'))
  return LOGIN_CODE_LOCAL_PART.test(local) && !local.includes('..')
}

// 建中 and the 友校: their students' accounts carry the 學號, so a student
// card read at the door finds and matches them. Keep in sync with
// functions/lib/studentCards.js
export const STUDENT_ACCOUNT_SCHOOLS = [HOME_SCHOOL, ...FRIEND_SCHOOLS]

// Students of these schools give their class and seat number
export const CAMPUS_SCHOOLS = [
  '建國中學',
  '北一女中',
  '中山女高',
  '景美女中',
  '成功高中',
  '師大附中'
]

export function isCampusSchool(school) {
  return CAMPUS_SCHOOLS.includes(school)
}

export function isSchoolAccount(email) {
  return String(email || '').trim().toLowerCase().endsWith(`@${SCHOOL_ACCOUNT_DOMAIN}`)
}

// The school (建國中學 or a 友校) whose student account this is, or '' for
// any other account. The whole domain must match. Keep in sync with
// functions/lib/orderValidation.js
export function accountSchoolOf(email) {
  const address = String(email || '').trim().toLowerCase()
  const at = address.lastIndexOf('@')
  if (at < 1) return ''
  const domain = address.slice(at + 1)
  if (domain === SCHOOL_ACCOUNT_DOMAIN) return HOME_SCHOOL
  return FRIEND_SCHOOLS.find((school) => FRIEND_SCHOOL_DOMAINS[school] === domain) || ''
}

// Any school's account (學生優先購買, and orders' 學生 / 社會人士): the domain
// is edu.tw or ends in .edu.tw (anyone may register a name like fakeedu.tw,
// so the label must be whole). Keep in sync with functions/lib/orderValidation.js
const EDU_ACCOUNT_PATTERN = /@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*edu\.tw$/

export function isEduAccount(email) {
  return EDU_ACCOUNT_PATTERN.test(String(email || '').trim().toLowerCase())
}

