import test from 'node:test'
import assert from 'node:assert/strict'
import { nameIssueOf, strangeNameOrders } from '../src/utils/strangeNames.js'

test('2 to 4 Chinese characters pass, with spaces or a middle dot', () => {
  for (const name of ['王明', '王小明', '歐陽小明', ' 王 小明 ', '王小明　']) assert.equal(nameIssueOf(name), '', name)
})

test('a name that is not 2 to 4 Chinese characters says why', () => {
  assert.equal(nameIssueOf(''), '沒有姓名')
  assert.equal(nameIssueOf('   '), '沒有姓名')
  assert.equal(nameIssueOf(null), '沒有姓名')
  assert.equal(nameIssueOf('John Wang'), '不是中文')
  assert.equal(nameIssueOf('0912345678'), '不是中文')
  assert.equal(nameIssueOf('ＡＢＣ'), '不是中文')
  assert.equal(nameIssueOf('王小明A'), '夾雜非中文字')
  assert.equal(nameIssueOf('王小明2'), '夾雜非中文字')
  assert.equal(nameIssueOf('小明😀'), '夾雜非中文字')
  assert.equal(nameIssueOf('王'), '1 個字')
  assert.equal(nameIssueOf('王小明小明'), '5 個字')
  // a long name joined by a middle dot is listed for a person to check
  assert.equal(nameIssueOf('瓦歷斯·諾幹'), '5 個字')
})

test('公關票 and 路宣 are left out; the rest are listed newest first', () => {
  const orders = [
    { id: 'A', customerName: 'Amy', createdAt: '2026-11-01T00:00:00Z' },
    { id: 'B', customerName: '王小明', createdAt: '2026-11-02T00:00:00Z' },
    { id: 'C', customerName: '王', createdAt: '2026-11-03T00:00:00Z' },
    { id: 'D', customerName: 'Guest', complimentary: true },
    { id: 'E', customerName: '', streetSale: true }
  ]
  assert.deepEqual(strangeNameOrders(orders).map((order) => order.id), ['C', 'A'])
  assert.deepEqual(strangeNameOrders(undefined), [])
})
