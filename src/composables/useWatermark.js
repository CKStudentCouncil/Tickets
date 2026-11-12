import { watch } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from 'src/stores/auth'
import { WATERMARK_ENABLED, WATERMARK_STRENGTH } from 'src/config/app'
import { mountWatermark } from 'src/utils/screenWatermark'
import { flushWatermarkEvents, queueWatermarkEvent, watermarkCode } from 'src/services/watermarkService'

// 截圖浮水印 on every page while someone is signed in (App.vue): a faint
// pattern carrying this tab's code, which /super_admin/trace reads back
// from a screenshot to tell whose screen it was.
//
// Taking it off or hiding it sends the page to /error (a full page
// load, which also undoes whatever was changed on the page) and records it
// in watermarkEvents: on that page, or on the next visit if that fails.
export function useWatermark() {
  if (!WATERMARK_ENABLED) return
  const auth = useAuthStore()
  const router = useRouter()
  let unmount = null

  const show = (code) => {
    unmount?.()
    unmount = mountWatermark(code, {
      strength: WATERMARK_STRENGTH,
      // the site footer (MainLayout.vue) stays clear
      exceptBottom: '.site-footer',
      onTamper: (kind) => {
        queueWatermarkEvent({ code, kind, path: router.currentRoute.value.fullPath })
        window.location.replace(router.resolve({ name: 'page-error' }).href)
      }
    })
  }

  watch(
    () => auth.user?.uid || null,
    (uid) => {
      unmount?.()
      unmount = null
      if (!uid) return
      const { code, registered } = watermarkCode(uid)
      show(code)
      // taken by someone else already (rare): show the one registered instead
      registered.then((final) => {
        if (final !== code && auth.user?.uid === uid) show(final)
      }, () => {})
      flushWatermarkEvents().catch(() => {})
    },
    { immediate: true }
  )
}
