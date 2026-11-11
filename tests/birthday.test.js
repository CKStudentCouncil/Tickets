import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanBirthday, formatBirthdayInput, nameKeyOf } from '../src/utils/birthday.js'

const NOW = new Date('2026-11-11T12:00:00+08:00')
const clean = (value) => cleanBirthday(value, NOW)

test('a 民國 birthday comes back as yyy/mm/dd', () => {
  assert.equal(clean('095/08/17'), '095/08/17')
  assert.equal(clean('95/8/17'), '095/08/17')
  assert.equal(clean(' 100/1/1 '), '100/01/01')
  assert.equal(clean('0950817'), '095/08/17')
  assert.equal(clean('95-8-17'), '095/08/17')
  assert.equal(clean('95.8.17'), '095/08/17')
  assert.equal(clean('０９５／０８／１７'), '095/08/17')
})

test('dates that do not exist, or have not come yet, are refused', () => {
  for (const value of ['', undefined, null, '095/13/01', '095/00/10', '095/02/30', '095/04/31', '000/01/01', '95817', '2006/08/17', '095/08', 'abc', '095/08/17/1']) {
    assert.equal(clean(value), '', String(value))
  }
  // 民國 97 (2008) is a leap year, 98 is not
  assert.equal(clean('097/02/29'), '097/02/29')
  assert.equal(clean('098/02/29'), '')
  // today in Taiwan is the last day taken
  assert.equal(clean('115/11/11'), '115/11/11')
  assert.equal(clean('115/11/12'), '')
  assert.equal(cleanBirthday('115/11/12', new Date('2026-11-11T16:30:00Z')), '115/11/12')
})

test('names are compared by their letters and digits', () => {
  assert.equal(nameKeyOf(' 王 小明 '), '王小明')
  assert.equal(nameKeyOf('王小明.'), nameKeyOf('王小明'))
  assert.equal(nameKeyOf('Ｊｏｈｎ　Ｓｍｉｔｈ'), 'johnsmith')
  assert.equal(nameKeyOf('John-Smith'), nameKeyOf('john smith'))
  assert.notEqual(nameKeyOf('王小明'), nameKeyOf('王大明'))
  assert.equal(nameKeyOf('．．'), '')
})

test('digits typed alone get their slashes', () => {
  const typed = ['0', '09', '095', '0950', '095/08', '095/081', '095/08/17']
  assert.deepEqual(typed.map(formatBirthdayInput), ['0', '09', '095', '095/0', '095/08', '095/08/1', '095/08/17'])
  assert.equal(formatBirthdayInput('0950817'), '095/08/17')
  assert.equal(formatBirthdayInput('09508179'), '095/08/17')
})

test('parts the buyer ends with a slash are padded', () => {
  assert.equal(formatBirthdayInput('95/'), '095/')
  assert.equal(formatBirthdayInput('95/8/'), '095/08/')
  assert.equal(formatBirthdayInput('95/8/17'), '095/08/17')
  assert.equal(formatBirthdayInput('95-8-17'), '095/08/17')
  assert.equal(formatBirthdayInput('民國95年'), '95')
})

test('deleting backwards does not put a slash back', () => {
  assert.equal(formatBirthdayInput('095/08/'), '095/08/')
  assert.equal(formatBirthdayInput('095/08'), '095/08')
  assert.equal(formatBirthdayInput('095/'), '095/')
  assert.equal(formatBirthdayInput('095'), '095')
  assert.equal(formatBirthdayInput(''), '')
  assert.equal(formatBirthdayInput('/'), '')
})

test('whatever the field shows when complete is a birthday createOrder takes', () => {
  for (const raw of ['0950817', '95/8/17', '1000101']) {
    const shown = formatBirthdayInput(raw)
    assert.equal(clean(shown), shown, raw)
  }
})
