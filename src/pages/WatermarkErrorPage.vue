<template>
  <div class="static-page">
    <article class="content-card">
      <p class="eyebrow">Display Error</p>
      <h1>頁面顯示發生問題</h1>
      <p class="intro">
        系統偵測到頁面上的安全標記被移除或隱藏，所以停止顯示原本的頁面。這次狀況已經記錄下來。
      </p>

      <div class="terms-body">
        <section>
          <h2>如果你沒有修改網頁</h2>
          <ul>
            <li>可能是會改變網頁外觀的瀏覽器擴充功能造成的，例如深色模式、自訂樣式，或會隱藏網頁元素的廣告封鎖工具。請先對本網站關閉這類功能，再回到首頁。</li>
            <li>問題一直出現的話，請聯繫班聯會，並告訴我們你用的瀏覽器和擴充功能。</li>
          </ul>
        </section>
        <section>
          <h2>這是什麼</h2>
          <ul>
            <li>登入後的頁面帶有用來追查外流截圖來源的安全標記，修改或移除它違反使用者條款。</li>
          </ul>
        </section>
      </div>

      <p v-if="status" class="updated" role="status">{{ status }}</p>

      <div class="actions">
        <a class="primary-button" href="/">回到首頁</a>
      </div>
    </article>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { useAuthStore } from 'src/stores/auth'
import { flushWatermarkEvents } from 'src/services/watermarkService'

const auth = useAuthStore()
const status = ref('')

// the page that saw it left for here at once; write what it kept
onMounted(async () => {
  await auth.init()
  if (!auth.isLoggedIn) return
  if (await flushWatermarkEvents()) status.value = '紀錄暫時無法送出，下次開啟網站時會再送出'
})
</script>

<style scoped>
@import 'src/css/termspage.scss';
</style>
