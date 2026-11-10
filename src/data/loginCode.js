// 學校信箱驗證碼登入: the code mailed by functions/lib/loginCodes.js, 8
// characters of digits and capital letters without the look-alikes 0 O 1 I L.
// Keep in sync with functions/lib/loginCodes.js
export const LOGIN_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const LOGIN_CODE_LENGTH = 8

// The code as typed, in capitals without spaces or dashes; '' when it cannot
// be a code
export function cleanLoginCode(value) {
  const code = String(value ?? '').replace(/[\s-]/g, '').toUpperCase()
  return code.length === LOGIN_CODE_LENGTH && [...code].every((char) => LOGIN_CODE_ALPHABET.includes(char)) ? code : ''
}
