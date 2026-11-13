<template>
  <div class="static-page">
    <article class="content-card">
      <p class="eyebrow">Error</p>
      <h1>發生錯誤</h1>
      <p class="intro">頁面發生錯誤，請回到首頁重新操作。</p>

      <div class="terms-body">
        <section>
          <h2>一直跳到這一頁？</h2>
          <p>瀏覽器的擴充功能可能改動了網頁，讓本系統無法正常顯示。請試試以下方法：</p>
          <ul>
            <li>暫時關閉廣告阻擋器（例如 AdBlock、uBlock Origin），或把本網站加入允許清單</li>
            <li>暫時關閉會改變網頁外觀的擴充功能，例如深色模式（Dark Reader 等）、自訂樣式、翻譯工具</li>
            <li>用無痕視窗（私密瀏覽）開啟本網站並重新登入；無痕視窗通常不會載入擴充功能</li>
          </ul>
          <p>都試過仍然發生，請聯繫班聯會，並告訴我們使用的瀏覽器與裝置。</p>
        </section>
      </div>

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
// (src/composables/useWatermark.js). It says only that something went wrong
// and how to get past an extension that keeps doing it, never what was
// checked; what happened is written here, or on the next visit if that
// fails. It carries no watermark itself, so it cannot send itself here again.
const auth = useAuthStore()

onMounted(async () => {
  await auth.init()
  if (auth.isLoggedIn) flushWatermarkEvents().catch(() => {})
})
</script>

<style scoped>
@import 'src/css/termspage.scss';

.terms-body ul + p {
  margin-top: 18px;
}
</style>
