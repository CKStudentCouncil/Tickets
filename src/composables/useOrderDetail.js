// The order of /orders/:id or /admin/orders/:id: from `orders`, or from
// cancelledOrders once it was cancelled. Staff can read any order, a buyer
// only their own (firestore.rules); the same holds for cancelled ones.
// The page watches orderId itself (with reset() and loadOrder()), after
// setting up whatever it clears for a new order.
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { fetchCancelledOrder, fetchOrder } from 'src/services/orderService'
import { withTimeout } from 'src/utils/withTimeout'

// past this, the page offers 重新載入 instead of 載入訂單中… for good
const LOAD_TIMEOUT_MS = 15000

// `onLoaded` runs after each load that found the order
export function useOrderDetail({ onLoaded } = {}) {
  const route = useRoute()
  const orderId = computed(() => String(route.params.id || ''))

  const loading = ref(true)
  const loadError = ref(false)
  const order = ref(null)
  // the order when it is no longer in `orders` but in cancelledOrders
  const cancelledOrder = ref(null)
  let loadSequence = 0

  async function loadOrder() {
    const sequence = ++loadSequence
    const id = orderId.value
    loading.value = true
    loadError.value = false

    try {
      const result = await withTimeout(fetchOrder(id), LOAD_TIMEOUT_MS)
      const cancelled = result ? null : await withTimeout(fetchCancelledOrder(id), LOAD_TIMEOUT_MS)
      if (sequence !== loadSequence) return

      order.value = result ? { ...result, delivered: Boolean(result.delivered) } : null
      cancelledOrder.value = cancelled
    } catch (error) {
      console.error('Failed to load order:', error)
      if (sequence !== loadSequence) return
      loadError.value = true
    } finally {
      if (sequence === loadSequence) loading.value = false
    }

    if (sequence === loadSequence && order.value) await onLoaded?.()
  }

  function reset() {
    order.value = null
    cancelledOrder.value = null
  }

  return { orderId, order, cancelledOrder, loading, loadError, loadOrder, reset }
}
