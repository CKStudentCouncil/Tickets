<template>
  <div ref="frame" class="turnstile-widget" :style="frameStyle">
    <div ref="container" :style="widgetStyle" />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { TURNSTILE_SITE_KEY } from 'src/config/app'

// Cloudflare Turnstile check; v-model holds the token, '' until it is solved
// or after it expired. Tokens are single-use: call reset() after every
// request that sent one.
const props = defineProps({
  action: { type: String, required: true }
})
const token = defineModel({ type: String, default: '' })

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

let scriptPromise
function loadTurnstile() {
  scriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SCRIPT_URL
    script.async = true
    script.onload = () => resolve(window.turnstile)
    script.onerror = () => {
      scriptPromise = null
      reject(new Error('Turnstile failed to load'))
    }
    document.head.appendChild(script)
  })
  return scriptPromise
}

// Turnstile's flexible widget is at least 300px wide and 65px high. A box
// narrower than that (the code login box on a phone) gets it shrunk to fit,
// keeping its shape, rather than sticking out
const WIDGET_WIDTH = 300
const WIDGET_HEIGHT = 65

const frame = ref(null)
const container = ref(null)
const scale = ref(1)
const frameStyle = computed(() => (scale.value < 1 ? { minHeight: 0, height: `${Math.ceil(WIDGET_HEIGHT * scale.value)}px` } : null))
const widgetStyle = computed(() =>
  scale.value < 1 ? { width: `${WIDGET_WIDTH}px`, transform: `scale(${scale.value})`, transformOrigin: 'left top' } : null
)
let resizeObserver = null

function fit() {
  const width = frame.value?.clientWidth
  if (width) scale.value = Math.min(1, width / WIDGET_WIDTH)
}

let widgetId = null
let unmounted = false

onMounted(async () => {
  fit()
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(fit)
    resizeObserver.observe(frame.value)
  }
  try {
    const turnstile = await loadTurnstile()
    if (unmounted) return
    widgetId = turnstile.render(container.value, {
      sitekey: TURNSTILE_SITE_KEY,
      action: props.action,
      language: 'zh-tw',
      size: 'flexible',
      callback: (value) => (token.value = value),
      'expired-callback': () => (token.value = ''),
      'error-callback': () => (token.value = '')
    })
  } catch (error) {
    console.error('Turnstile load error:', error)
  }
})

onBeforeUnmount(() => {
  unmounted = true
  resizeObserver?.disconnect()
  token.value = '' // its expiry would go unnoticed once the widget is gone
  if (widgetId !== null) window.turnstile?.remove(widgetId)
})

function reset() {
  token.value = ''
  if (widgetId !== null) window.turnstile?.reset(widgetId)
}

defineExpose({ reset })
</script>

<style scoped>
.turnstile-widget {
  min-height: 65px;
}
</style>
