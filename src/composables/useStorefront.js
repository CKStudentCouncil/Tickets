import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAuthStore } from 'src/stores/auth'
import { fetchSoldOut, fetchTicketTypes, watchStorefront } from 'src/services/ticketTypeService'

// The ticket types of the home and product pages, with the sold-out marks
// getTicketStatus takes. Staff (友校幹部 and above) read the whole ticket
// configuration once, 測試票 included. Everyone else watches the public
// settings/storefront (functions/lib/storefront.js), so a page left open
// gets a type whose sale is about to open, and sold-out labels, without a
// reload. The sign-in state may arrive after the page shows, so a change of
// role loads again.
export function useStorefront() {
  const auth = useAuthStore()
  const ticketTypes = ref([])
  const soldOut = ref({})
  const loading = ref(true)
  const error = ref(false)

  let stopWatching = null
  let run = 0

  function fail(cause) {
    console.error('Load ticket types error:', cause)
    error.value = true
    ticketTypes.value = []
    soldOut.value = {}
    loading.value = false
  }

  async function load() {
    stopWatching?.()
    stopWatching = null
    const current = ++run
    error.value = false
    // what is shown stays until the other source answers
    if (ticketTypes.value.length === 0) loading.value = true

    if (auth.isManager) {
      try {
        const [types, marks] = await Promise.all([fetchTicketTypes(), fetchSoldOut()])
        if (current !== run) return
        ticketTypes.value = types
        soldOut.value = marks
        loading.value = false
      } catch (cause) {
        if (current === run) fail(cause)
      }
      return
    }

    stopWatching = watchStorefront(
      (types) => {
        if (current !== run) return
        ticketTypes.value = types
        soldOut.value = {}
        error.value = false
        loading.value = false
      },
      (cause) => {
        if (current === run) fail(cause)
      }
    )
  }

  watch(() => auth.isManager, load)
  onMounted(load)
  onBeforeUnmount(() => {
    run++
    stopWatching?.()
  })

  return { ticketTypes, soldOut, loading, error, reload: load }
}
