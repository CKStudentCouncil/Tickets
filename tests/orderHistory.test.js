import test from 'node:test'
import assert from 'node:assert/strict'
import { historyLine, historyLines, serialGroupsText } from '../src/utils/orderHistory.js'

const at = (iso) => ({ toDate: () => new Date(iso) })

test('the desk\'s steps say who scanned what, and how a student card was checked otherwise', () => {
  const line = (event) => {
    const { title, detail, tone, actor } = historyLine({ action: 'pickup_step', actorName: '王幹部', occurredAt: at('2026-11-20T10:00:00Z'), ...event })
    return { title, detail, tone, actor }
  }
  assert.deepEqual(line({ step: 'qr', codeMatches: true, via: 'phone' }), { title: '用手機掃描了 QR Code', detail: '驗證碼相符', tone: 'step', actor: '王幹部' })
  assert.equal(line({ step: 'qr', codeMatches: false }).tone, 'bad')
  assert.deepEqual(line({ step: 'student_card', studentId: '1130524', cardMatches: true }), { title: '掃描了學生證', detail: '學號 1130524 與訂單相符', tone: 'step', actor: '王幹部' })
  assert.equal(line({ step: 'student_card', studentId: '1130524', cardMatches: true, carried: true }).title, '沿用剛才掃過的學生證')
  assert.deepEqual(line({ step: 'id_check', method: 'kuclass', note: '手機沒電' }), {
    title: '使用替代方式驗證學生證', detail: '方式：酷課雲・說明：手機沒電', tone: 'warn', actor: '王幹部'
  })
  assert.equal(line({ step: 'id_check', method: 'card_seen' }).title, '看過學生證，確認是本人')
  assert.equal(line({ step: 'qr_skipped', byCard: true }).detail, '以學生證代替 QR Code')
  assert.equal(line({ step: 'qr_skipped', reason: '手機沒電' }).detail, '原因：手機沒電')
  assert.equal(line({ step: 'id_card', read: 'checked' }).detail, '目視核對了身分證／健保卡')
  assert.equal(line({ step: 'serials', ticketSerials: [{ stack: 'open', name: '一階票', serials: ['0124', '0125'] }] }).detail, '一階票 No. 0124–0125')
  assert.equal(line({ step: 'auto_stopped' }).title, '取消了自動領票')
  assert.equal(line({ step: 'undo', key: 'id' }).title, '撤銷了檢查')
  assert.match(line({ step: 'qr', codeMatches: true, afterDelivered: true }).detail, /已領票之後/)
})

test('collecting, paying and the other records read as one line each', () => {
  const pickup = historyLine({
    action: 'delivery', value: true, codeVerification: 'verified', idVerification: 'kuclass', idNote: '學生證遺失',
    ticketSerials: [{ stack: 'open', name: '一階票', serials: ['0124'] }], actorName: 'A', occurredAt: at('2026-11-20T10:00:00Z')
  })
  assert.equal(pickup.title, '領票')
  assert.equal(pickup.detail, 'QR Code 相符・身分：酷課雲（學生證遺失）・一階票 No. 0124')
  assert.equal(pickup.tone, 'status')
  assert.equal(historyLine({ action: 'delivery', value: true, codeVerification: 'admin_override', overrideReason: '核對身分證' }).tone, 'warn')
  assert.equal(historyLine({ action: 'delivery', value: false, overrideReason: '按錯' }).title, '改回未領票')
  assert.equal(historyLine({ action: 'payment', value: true, paymentVerification: 'pickup_scan' }).detail, '領票時現場收款')
  assert.equal(historyLine({ action: 'serials', previousSerials: [], ticketSerials: [{ stack: 'a', name: '一階票', serials: ['1'] }] }).detail, '（未記錄） → 一階票 No. 1')
  assert.equal(historyLine({ action: 'details', previousDetails: { customerName: '王' }, details: { customerName: '王小明' } }).detail, '姓名：王 → 王小明')
  assert.equal(historyLine({ action: 'entry', value: true, ticketSerial: '0124' }).title, '入場')
  assert.equal(historyLine({ action: 'something_new' }).title, 'something_new')
})

test('lines come oldest first, the ones without a time last', () => {
  const lines = historyLines([
    { id: 'b', action: 'delivery', value: true, occurredAt: at('2026-11-20T10:05:00Z') },
    { id: 'none', action: 'payment', value: true },
    { id: 'a', action: 'pickup_step', step: 'qr', codeMatches: true, occurredAt: at('2026-11-20T10:00:00Z') }
  ])
  assert.deepEqual(lines.map((line) => line.id), ['a', 'b', 'none'])
  assert.equal(serialGroupsText([]), '')
  assert.equal(serialGroupsText([{ stack: 'a', name: '一售票', serials: ['1'] }, { stack: 'b', name: '二售票', serials: ['5', '6'] }]), '一售票 No. 1、二售票 No. 5–6')
})
