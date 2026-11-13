import { accountStudent, accountStudentId, studentAccountEmail } from '../src/data/schools.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { choices, classifySearch, notFoundText, pickOrder } from '../src/utils/pickupSearch.js'

test('what was typed is an order number, a 學號, an email or a name', () => {
  assert.deepEqual(classifySearch(' cks20261027abcdef '), { kind: 'order', orderId: 'CKS20261027ABCDEF' })
  assert.deepEqual(classifySearch('１１３０５２４'), { kind: 'studentId', studentId: '1130524' })
  assert.deepEqual(classifySearch(' Lee@Example.com '), { kind: 'email', email: 'Lee@Example.com' })
  assert.deepEqual(classifySearch(' 王小明 '), { kind: 'name', name: '王小明' })
  assert.deepEqual(classifySearch('Amy   Chen'), { kind: 'name', name: 'Amy Chen' })
  assert.equal(classifySearch('lee@'), null)
  assert.equal(classifySearch('   '), null)
  assert.equal(classifySearch('名'.repeat(51)), null)
})

test('one order not yet collected opens at once; otherwise staff pick', () => {
  const a = { id: 'a', delivered: true }
  const b = { id: 'b', delivered: false }
  const c = { id: 'c', delivered: false }
  assert.equal(pickOrder([a, b]), b)
  assert.equal(pickOrder([a]), a)
  assert.equal(pickOrder([b, c]), null)
  assert.deepEqual(choices([a, b, c]), [b, c])
  assert.deepEqual(choices([a]), [a])
  assert.match(notFoundText({ kind: 'name', name: '王小明' }), /完全相同/)
})

test('the 學號 of a school account', () => {
  assert.equal(accountStudentId(' CK1130524@gl.ck.tp.edu.tw '), '1130524')
  assert.equal(accountStudentId('ck11305@gl.ck.tp.edu.tw'), '')
  assert.equal(accountStudentId('ck1130524@gmail.com'), '')
  assert.equal(accountStudentId('1130524@gl.ck.tp.edu.tw'), '')
  assert.equal(accountStudentId(''), '')
  assert.equal(accountStudentId('d11312345@gapps.fg.tp.edu.tw'), '11312345')
})

test('the 學號 of a 友校 student account', () => {
  const accounts = {
    'ck11300123@gl.ck.tp.edu.tw': { school: '建國中學', studentId: '11300123' },
    ' D11312345@gapps.fg.tp.edu.tw ': { school: '北一女中', studentId: '11312345' },
    '11412345@m2.csghs.tp.edu.tw': { school: '中山女高', studentId: '11412345' },
    '11300123@cmgsh.tp.edu.tw': { school: '景美女中', studentId: '11300123' },
    '11512345@gafe.cksh.tp.edu.tw': { school: '成功高中', studentId: '11512345' },
    '11454321@gs.hs.ntnu.edu.tw': { school: '師大附中', studentId: '11454321' }
  }
  for (const [email, student] of Object.entries(accounts)) {
    assert.deepEqual(accountStudent(email), student, email)
    assert.equal(studentAccountEmail(student.studentId, student.school), email.trim().toLowerCase())
  }
  // 北一女中's accounts are d{學號}; teachers' and other accounts carry no 學號
  for (const email of ['11312345@gapps.fg.tp.edu.tw', 'dteacher@gapps.fg.tp.edu.tw', 'wang@cmgsh.tp.edu.tw', '11300123@gmail.com', '11300123@sub.cmgsh.tp.edu.tw', '']) {
    assert.equal(accountStudent(email), null, email)
  }
  assert.equal(studentAccountEmail('11300123', '其他學校或社會人士'), '')
  assert.equal(studentAccountEmail('11300123', 'constructor'), '')
})
