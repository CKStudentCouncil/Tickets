// 標記無效 / 解除無效 for super admins (functions/lib/invalidOrders.js), on
// 違規、取消與退款 (同名同生日、姓名異常) and the order's own page. `patch(order, fields)` puts the
// result on the page's copy of the order (cleared fields come as undefined).
import { ref } from 'vue'
import { setInvalidOrder } from 'src/services/orderService'
import { useToastStore } from 'src/stores/toast'
import { INVALID_NOTICE_IN_FLIGHT } from 'src/utils/invalidOrders'

const NOTE_MAX = 200
// the order's latest 無效訂單通知, forgotten when the mark is cleared
const NOTICE_FIELDS = [
  'invalidNoticeJobId', 'invalidNoticeStatus', 'invalidNoticeUpdatedAt', 'invalidNoticeError',
  'invalidNoticeProviderMessageId', 'invalidNoticeRequestedAt', 'invalidNoticeByUid', 'invalidNoticeByName'
]
// the server's own words for what it refused
const REFUSED = ['functions/permission-denied', 'functions/not-found', 'functions/invalid-argument', 'functions/failed-precondition']

export function useInvalidOrder(patch) {
  const toast = useToastStore()
  // the ids of the orders being changed
  const busy = ref(new Set())

  async function run(order, invalid) {
    if (!order || busy.value.has(order.id)) return
    const who = [order.id, order.customerName].filter(Boolean).join('・')
    let note = ''
    if (invalid) {
      const answer = window.prompt(
        `把 ${who} 標記為無效訂單？\n標記後這筆訂單不能領票，QR Code 會停用；請確認已另外寄出無效訂單通知\n\n備註（選填，例如怎麼寄出通知）：`,
        ''
      )
      if (answer === null) return
      note = answer.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX)
    } else {
      const sending = INVALID_NOTICE_IN_FLIGHT.includes(order.invalidNoticeStatus)
        ? '；寄送中的無效訂單通知仍會寄出，但不會再讓訂單無效'
        : ''
      if (!window.confirm(`解除 ${who} 的無效標記？\n解除後這筆訂單可以正常領票${sending}`)) return
    }

    busy.value = new Set([...busy.value, order.id])
    try {
      const result = await setInvalidOrder(order.id, invalid, note)
      if (invalid) patch(order, { invalid: result.invalid || undefined })
      else patch(order, { invalid: undefined, ...Object.fromEntries(NOTICE_FIELDS.map((field) => [field, undefined])) })
      toast.show(invalid ? `${order.id} 已標記為無效訂單，不能領票` : `${order.id} 已解除無效，可以領票`)
    } catch (error) {
      console.error(error)
      toast.show(REFUSED.includes(error?.code) && error.message ? error.message : '更新失敗，請檢查網路後重試')
    } finally {
      busy.value = new Set([...busy.value].filter((id) => id !== order.id))
    }
  }

  return { busy, mark: (order) => run(order, true), clear: (order) => run(order, false) }
}
