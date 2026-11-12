<template>
  <div class="admin-page scalper-page watermark-page">
    <div class="page-heading">
      <p class="eyebrow">後台管理</p>
      <h1>截圖追查</h1>
      <p class="panel-copy heading-copy">
        登入後的每一頁都帶著肉眼幾乎看不見的浮水印，裡面是這個分頁的代碼。上傳外流的截圖，就能查出是哪個帳號、什麼時候登入的畫面；截圖在你的電腦上讀取，不會上傳到任何地方
      </p>
      <div class="heading-links">
        <router-link :to="{ name: 'admin' }" class="btn-outline">回後台管理</router-link>
        <router-link :to="{ name: 'super-admin-scalpers' }" class="btn-outline">黃牛紀錄</router-link>
      </div>
    </div>

    <!-- ---------- 讀取截圖 ---------- -->
    <section class="panel first-panel" aria-labelledby="decode-title">
      <div class="panel-head">
        <h2 id="decode-title">讀取截圖</h2>
      </div>
      <p class="panel-copy">
        選一張截圖、拖進下面的框，或直接貼上（Ctrl+V／⌘V）。原圖最好；聊天軟體壓縮過、被裁切或部分塗掉的通常也讀得到。轉成黑白的截圖多半讀不到
      </p>

      <label
        class="drop-zone"
        :class="{ over: dragging }"
        @dragover.prevent="dragging = true"
        @dragleave="dragging = false"
        @drop.prevent="onDrop"
      >
        <input ref="fileInput" type="file" accept="image/*" class="file-input" @change="onPick">
        <img v-if="preview" :src="preview" alt="上傳的截圖" class="preview">
        <span v-else class="drop-text">點這裡選擇截圖，或拖進來</span>
      </label>

      <div v-if="decodeState" class="lookup-box" role="status">
        <p v-if="decodeState === 'reading'" class="empty">讀取中，大張的截圖要幾秒…</p>
        <p v-else-if="decodeState === 'none'" class="error-line">
          這張截圖讀不到浮水印。可能是在沒登入時截的、截圖範圍太小、被縮得很小、轉成了黑白，或是翻拍的
        </p>
        <p v-else-if="decodeState === 'error'" class="error-line">{{ decodeError }}</p>
        <template v-else-if="decodeState === 'done'">
          <p class="result-code">代碼 <span class="mono">{{ found.code }}</span></p>
          <template v-if="found.owner">
            <dl class="owner">
              <div><dt>帳號</dt><dd>{{ found.owner.email || '（沒有 Email）' }}</dd></div>
              <div><dt>UID</dt><dd class="mono">{{ found.owner.uid }}</dd></div>
              <div><dt>登入時間</dt><dd>{{ formatDateTime(found.owner.issuedAt) }}</dd></div>
              <div><dt>裝置</dt><dd class="ua">{{ found.owner.userAgent || '—' }}</dd></div>
            </dl>
            <p class="hint-line">「裝置」是瀏覽器自己回報的，只能當參考</p>
            <p v-if="found.weak" class="hint-line">
              這張截圖裡的浮水印很弱，代碼是靠「有登記紀錄」確認的：隨便一組代碼剛好有登記的機會不到千萬分之一
            </p>
            <p v-if="found.legacy" class="hint-line">這張截圖帶的是 2026 年 11 月以前的舊版浮水印</p>
          </template>
          <p v-else class="error-line">
            讀到代碼，但查不到這組代碼的紀錄。可能是瀏覽器沒能登記（例如當時離線），也可能截圖被動過手腳
          </p>
        </template>
      </div>

      <form class="code-form" novalidate @submit.prevent="lookupTyped">
        <label class="field">
          <span>或直接輸入代碼</span>
          <input
            v-model="typedCode"
            type="text"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            maxlength="10"
            placeholder="A1B2C3D4E5"
          >
        </label>
        <button type="submit" class="btn-outline lookup-btn" :disabled="decodeState === 'reading' || !typedCode.trim()">查詢</button>
      </form>
    </section>

    <!-- ---------- 竄改紀錄 ---------- -->
    <section class="panel" aria-labelledby="events-title">
      <div class="panel-head">
        <h2 id="events-title">移除或隱藏浮水印的紀錄</h2>
        <button type="button" class="btn-outline" :disabled="eventsLoading" @click="loadEvents">{{ eventsLoading ? '載入中…' : '重新整理' }}</button>
      </div>
      <p class="panel-copy">
        有人把浮水印從頁面移除或隱藏時，那一頁會跳到只寫著「發生錯誤」的頁面，並記在這裡。會改網頁外觀的瀏覽器擴充功能也可能造成，同一個人只出現一兩次時不一定是故意的
      </p>

      <p v-if="eventsError" class="error-line" role="alert">
        {{ eventsError }} <button type="button" class="btn-outline row-action" @click="loadEvents">重試</button>
      </p>
      <p v-else-if="eventsLoading && !events.length" class="empty" role="status">載入中…</p>
      <p v-else-if="!events.length" class="empty">還沒有紀錄</p>

      <ul v-if="events.length" class="row-list">
        <li v-for="event in events" :key="event.id" class="row">
          <div class="row-main">
            <p class="row-title">
              <span class="status-tag" :class="event.kind === 'restyled' ? 'suspected' : 'confirmed'">{{ KIND_LABELS[event.kind] || event.kind }}</span>
              <span>{{ event.email || '（沒有 Email）' }}</span>
              <span v-if="countOf(event.uid) > 1" class="tag">共 {{ countOf(event.uid) }} 次</span>
            </p>
            <p class="row-meta">頁面 <span class="mono">{{ event.path || '—' }}</span>・代碼 <span class="mono">{{ event.code || '—' }}</span></p>
            <p class="row-meta ua">{{ event.userAgent || '—' }}</p>
          </div>
          <div class="row-side">
            <p class="row-meta">{{ formatDateTime(event.occurredAt) }}</p>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { decodeWatermark, isToken } from 'src/utils/screenWatermark'
import { decodeLegacyWatermark } from 'src/utils/screenWatermarkLegacy'
import { fetchWatermarkEvents, lookupWatermarkCode } from 'src/services/watermarkService'
import { formatDateTime } from 'src/utils/datetime'

const KIND_LABELS = {
  removed: '移除',
  hidden: '隱藏',
  restyled: '一直被改樣式'
}

/* ---------- 讀取截圖 ---------- */

const fileInput = ref(null)
const dragging = ref(false)
const preview = ref('')
const decodeState = ref('') // '' | reading | none | error | done
const decodeError = ref('')
const found = ref(null)
const typedCode = ref('')

function setPreview(file) {
  if (preview.value) URL.revokeObjectURL(preview.value)
  preview.value = file ? URL.createObjectURL(file) : ''
}

function lookupFailed(error) {
  decodeError.value = error?.code === 'permission-denied' ? '沒有權限查詢代碼' : '查詢失敗，請檢查網路後重試'
  decodeState.value = 'error'
}

async function lookup(code, how = {}) {
  try {
    found.value = { code, owner: await lookupWatermarkCode(code), ...how }
    decodeState.value = 'done'
  } catch (error) {
    lookupFailed(error)
  }
}

// A screenshot whose pattern is too weak to read for sure still gives a few
// likely codes. One that was handed out is the one: a wrong code is as good
// as random, and one random code in ten million is on record.
async function lookupLikely(codes) {
  for (const code of codes) {
    const owner = await lookupWatermarkCode(code)
    if (owner) {
      found.value = { code, owner, weak: true }
      decodeState.value = 'done'
      return true
    }
  }
  return false
}

async function readFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    decodeError.value = '請選擇圖片檔'
    decodeState.value = 'error'
    return
  }
  setPreview(file)
  found.value = null
  decodeState.value = 'reading'
  // let 讀取中 show before the page is busy reading
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
  let image
  try {
    const bitmap = await createImageBitmap(file)
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(bitmap, 0, 0)
    image = ctx.getImageData(0, 0, canvas.width, canvas.height)
    bitmap.close?.()
  } catch {
    decodeError.value = '這個檔案無法開啟，請換成 PNG 或 JPG'
    decodeState.value = 'error'
    return
  }
  const result = decodeWatermark(image)
  if (result.ok) {
    await lookup(result.token)
    return
  }
  try {
    if (await lookupLikely(result.maybe || [])) return
  } catch (error) {
    lookupFailed(error)
    return
  }
  // the pattern pages carried before November 2026
  const old = decodeLegacyWatermark(image)
  if (old.ok) {
    await lookup(old.token, { legacy: true })
    return
  }
  decodeState.value = 'none'
}

function onPick(event) {
  readFile(event.target.files?.[0])
  event.target.value = ''
}

function onDrop(event) {
  dragging.value = false
  readFile(event.dataTransfer?.files?.[0])
}

function onPaste(event) {
  const file = [...(event.clipboardData?.files || [])].find((item) => item.type.startsWith('image/'))
  if (file) readFile(file)
}

async function lookupTyped() {
  const code = typedCode.value.trim().toUpperCase()
  if (!isToken(code)) {
    decodeError.value = '代碼是 10 個 0–9 或 A–F 的字元'
    decodeState.value = 'error'
    return
  }
  setPreview(null)
  decodeState.value = 'reading'
  await lookup(code)
}

onMounted(() => window.addEventListener('paste', onPaste))
onBeforeUnmount(() => {
  window.removeEventListener('paste', onPaste)
  setPreview(null)
})

/* ---------- 竄改紀錄 ---------- */

const events = ref([])
const eventsLoading = ref(false)
const eventsError = ref('')

async function loadEvents() {
  eventsLoading.value = true
  eventsError.value = ''
  try {
    events.value = await fetchWatermarkEvents()
  } catch (error) {
    eventsError.value = error?.code === 'permission-denied' ? '沒有權限讀取紀錄' : '紀錄載入失敗，請檢查網路後重試'
  } finally {
    eventsLoading.value = false
  }
}

onMounted(loadEvents)

const counts = computed(() => {
  const map = new Map()
  for (const event of events.value) map.set(event.uid, (map.get(event.uid) || 0) + 1)
  return map
})
const countOf = (uid) => counts.value.get(uid) || 0
</script>

<style scoped>
@import 'src/css/admin-buttons.scss';
@import 'src/css/adminpage.scss';
@import 'src/css/scalperpage.scss';
@import 'src/css/tracepage.scss';
</style>
