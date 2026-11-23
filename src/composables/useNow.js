import { onBeforeUnmount, onMounted, ref } from 'vue'
import { onServerClockChange, serverNow } from 'src/utils/serverClock'

// A reactive "now" that ticks, so time-based computeds (sale status,
// countdowns) update without a page reload. It is the server's time, not the
// device's (src/utils/serverClock.js), and moves at once when that is learnt.
export function useNow(intervalMs = 1000) {
  const now = ref(serverNow())
  let timer = null
  let stopListening = null

  onMounted(() => {
    timer = setInterval(() => {
      now.value = serverNow()
    }, intervalMs)
    stopListening = onServerClockChange(() => {
      now.value = serverNow()
    })
  })

  onBeforeUnmount(() => {
    clearInterval(timer)
    stopListening?.()
  })

  return now
}
