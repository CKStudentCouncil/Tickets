import { defineStore } from 'pinia'
import { ref } from 'vue'

// One question at a time, answered in ConfirmDialog.vue (mounted in App.vue).
// ask() resolves true / false, or, with `input`, the text typed / null.
export const useConfirmStore = defineStore('confirm', () => {
  const request = ref(null)
  let settle = null

  function ask(options) {
    // a question still open counts as cancelled
    if (settle) answer(options.input ? null : false)
    return new Promise((resolve) => {
      settle = resolve
      request.value = { ...options }
    })
  }

  function answer(value) {
    const resolve = settle
    settle = null
    request.value = null
    resolve?.(value)
  }

  return { request, ask, answer }
})

/**
 * Ask before doing something that can't be taken back.
 * @param {object} options
 * @param {string} options.message  the question; its first line is the title
 *   unless `title` is given, the rest is shown below it
 * @param {string} options.confirmLabel  what the button does: 刪除, 寄出, 撤銷…
 * @param {boolean} [options.destructive]  red button, and 取消 takes the focus
 * @param {string} [options.title]
 * @returns {Promise<boolean>}
 */
export function askConfirm(options) {
  return useConfirmStore().ask(options)
}

/**
 * Ask for a short text along with the confirmation (a note to keep).
 * @param {object} options  as askConfirm, plus input: { label, maxlength }
 * @returns {Promise<string|null>}  the text, or null when cancelled
 */
export function askText(options) {
  return useConfirmStore().ask({ input: { label: '', maxlength: 200 }, ...options })
}
