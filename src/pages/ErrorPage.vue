<template>
  <div class="static-page">
    <article class="content-card">
      <p class="eyebrow">Error</p>
      <h1>發生錯誤</h1>
      <p class="intro">頁面發生錯誤，請回到首頁重新操作。如果一直發生，請聯繫班聯會。</p>

      <div class="actions">
        <a class="primary-button" href="/">回到首頁</a>
      </div>
    </article>
  </div>
</template>

<script setup>
import { onMounted } from 'vue'
import { useAuthStore } from 'src/stores/auth'
import { flushWatermarkEvents } from 'src/services/watermarkService'

// The page sent here had its 截圖浮水印 taken off or hidden
// (src/composables/useWatermark.js). It says only that something went wrong;
// what happened is written here, or on the next visit if that fails.
const auth = useAuthStore()

onMounted(async () => {
  await auth.init()
  if (auth.isLoggedIn) flushWatermarkEvents().catch(() => {})
})
</script>

<style scoped>
@import 'src/css/termspage.scss';
</style>
