import { defineStore } from 'pinia'
import { ref } from 'vue'

// show(): a confirmation that fades after a few seconds.
// error(): what went wrong; it stays until it's closed, another message
// replaces it, or the page changes (MainLayout), so it can be read at any pace.
// leavePage(): closes an error of the page being left; one raised as the
// app was sending you on (a sign-in with the wrong account) stays.
export const useToastStore = defineStore('toast', () => {
  const message = ref('')
  const visible = ref(false)
  const count = ref(1)
  const sticky = ref(false)
  let shownAt = 0
  let timeoutId = null
  let lastMessage = ''

  function present(msg, isError) {
    if (timeoutId) clearTimeout(timeoutId)
    timeoutId = null

    if (lastMessage === msg && visible.value && sticky.value === isError) {
      count.value += 1
    } else {
      message.value = msg
      count.value = 1
      lastMessage = msg
      visible.value = true
    }
    sticky.value = isError
    shownAt = Date.now()
  }

  function show(msg, duration = 3000) {
    present(msg, false)
    timeoutId = setTimeout(dismiss, duration)
  }

  function error(msg) {
    present(msg, true)
  }

  function dismiss() {
    if (timeoutId) clearTimeout(timeoutId)
    timeoutId = null
    visible.value = false
    sticky.value = false
    count.value = 1
    lastMessage = ''
  }

  function leavePage() {
    if (sticky.value && Date.now() - shownAt > 1500) dismiss()
  }

  return { message, visible, count, sticky, show, error, dismiss, leavePage }
})
