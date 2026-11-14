<template>
  <div class="guest-page receipt-page">
    <header class="page-header">
      <p class="eyebrow"><span /> CK PARTY NIGHT / TICKET CHECK</p>
      <h1>領票狀況<em>確認</em></h1>
      <p class="header-intro">為了確保您的權益，我們想跟您確認這筆訂單的領票狀況；這個頁面不需要登入，回覆後也能隨時修改</p>
    </header>

    <div v-if="loading" class="empty-state" role="status">載入中…</div>

    <div v-else-if="linkError" class="empty-state" role="alert">
      <h2>{{ linkError.title }}</h2>
      <p>{{ linkError.text }}</p>
    </div>

    <div v-else-if="loadError" class="empty-state" role="alert">
      <h2>目前無法載入</h2>
      <p>連線可能暫時中斷，請重試</p>
      <button type="button" class="primary-button" @click="load">重新載入</button>
    </div>

    <div v-else class="guest-layout">
      <section class="stub" :class="view.answer ? 'sent' : 'new'" aria-label="訂單資訊">
        <div class="stub-head">
          <p class="stub-kind">COSMOS <span>訂單</span></p>
          <span class="stage-pill"><span aria-hidden="true" />{{ answerPill }}</span>
        </div>
        <p class="stub-name">{{ view.customerName || '購票人' }}</p>
        <p class="stub-relation">
          <template v-for="(item, index) in view.items" :key="item.name">
            <template v-if="index">・</template>{{ item.name }} <span class="num">{{ item.quantity }}</span> 張
          </template>
        </p>
        <p class="stub-email num">{{ view.orderId }}</p>
        <div class="stub-tear" aria-hidden="true" />
        <dl class="stub-event">
          <div>
            <dt>DATE</dt>
            <dd><time :datetime="EVENT_DATE.replaceAll('/', '-')">{{ EVENT_DATE.replaceAll('/', '.') }}</time></dd>
          </div>
          <div>
            <dt>VENUE</dt>
            <dd>{{ EVENT_VENUE }}</dd>
          </div>
        </dl>
      </section>

      <div class="guest-main">
        <section class="status-card" aria-labelledby="choice-title">
          <h2 id="choice-title">您領到紙本票券了嗎？</h2>
          <p class="muted">{{ reasonText }}</p>
          <div class="answer-choice" role="group" aria-label="是否已領到票">
            <button
              type="button"
              class="answer-option"
              :class="{ active: choice === 'received' }"
              :aria-pressed="choice === 'received'"
              :disabled="saving"
              @click="choose('received')"
            >
              <CircleCheck :size="20" :stroke-width="1.75" aria-hidden="true" />
              <span>已領到</span>
            </button>
            <button
              type="button"
              class="answer-option"
              :class="{ active: choice === 'not_received' }"
              :aria-pressed="choice === 'not_received'"
              :disabled="saving"
              @click="choose('not_received')"
            >
              <CircleDashed :size="20" :stroke-width="1.75" aria-hidden="true" />
              <span>還沒領到</span>
            </button>
          </div>
          <p v-if="saving && !form.submitting" class="hint" role="status">回覆中…</p>
          <p v-if="choiceError" class="error" role="alert">{{ choiceError }}</p>
        </section>

        <section v-if="view.answer?.status === 'not_received' && choice === 'not_received'" class="status-card thanks" aria-live="polite">
          <h2>謝謝您的回覆</h2>
          <p class="muted">
            我們已記下這筆訂單<strong>還沒領到票</strong>。之後會再寄信通知您領票的時間與地點；如果其實已經領到了，按上面的「已領到」更正就好
          </p>
        </section>

        <form v-if="choice === 'received'" class="guest-form" aria-labelledby="ticket-title" novalidate @submit.prevent="submitTickets">
          <div>
            <h2 id="ticket-title">幫我們核對票券</h2>
            <p class="muted form-lead">
              {{ view.answer?.status === 'received' ? '已記下您領到票了！' : '' }}再麻煩您填上紙本票券上印的票號，並拍一張票券照片，我們會用來核對您的領票紀錄
            </p>
          </div>

          <label v-for="stack in view.stacks" :key="stack.stack" class="field">
            <span>{{ stack.name }}的票號 <small>{{ stack.count }} 張，多張用空白分開</small></span>
            <input
              v-model="serialText[stack.stack]"
              type="text"
              inputmode="text"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
              :placeholder="stack.count > 1 ? '例：0124 0125' : '例：0124'"
              :aria-invalid="!!serialErrors[stack.stack]"
              :aria-describedby="`serial-${stack.stack}`"
              :disabled="form.submitting"
            >
            <small :id="`serial-${stack.stack}`" :class="serialErrors[stack.stack] ? 'error' : 'hint'">
              {{ serialErrors[stack.stack] || '票號通常印在票券右下角或背面，只要填數字（含前面的 0）' }}
            </small>
          </label>

          <div class="field">
            <span id="photo-label">票券照片 <small>最多再傳 {{ view.photosLeft }} 張</small></span>
            <p v-if="view.answer?.photoCount" class="hint">已上傳 {{ view.answer.photoCount }} 張照片，再傳會一起保存</p>
            <ul v-if="photos.length" class="photo-list" aria-labelledby="photo-label">
              <li v-for="item in photos" :key="item.key">
                <img :src="item.previewUrl" alt="" class="photo-thumb">
                <span class="photo-name">{{ item.name }}</span>
                <span class="photo-size num">{{ formatFileSize(item.size) }}</span>
                <button
                  type="button"
                  class="photo-remove"
                  :aria-label="`移除 ${item.name}`"
                  :disabled="form.submitting"
                  @click="removePhoto(item)"
                >
                  <X :size="16" :stroke-width="1.75" aria-hidden="true" />
                </button>
              </li>
            </ul>
            <label
              v-if="photos.length < view.photosLeft"
              class="photo-picker"
              :class="{ disabled: form.submitting || preparing }"
            >
              <input
                type="file"
                :accept="RECEIPT_PHOTO_ACCEPT"
                multiple
                :disabled="form.submitting || preparing"
                @change="addPhotos"
              >
              <Camera :size="18" :stroke-width="1.75" aria-hidden="true" />
              <span>{{ preparing ? '處理中…' : photos.length ? '再加一張' : '拍照或選擇照片' }}</span>
            </label>
            <small v-if="photoError" class="error" role="alert">{{ photoError }}</small>
            <small v-else class="hint">請拍到整張票、看得清楚票號；照片只會給班聯會核對使用</small>
          </div>

          <label class="field">
            <span>想告訴我們的事 <small>選填</small></span>
            <textarea
              v-model="form.note"
              rows="3"
              :maxlength="RECEIPT_LIMITS.note"
              placeholder="例：其中一張票給同學了"
              :disabled="form.submitting"
            />
          </label>

          <p v-if="form.error" class="error" role="alert">{{ form.error }}</p>
          <p v-if="form.done" class="saved" role="status">
            <CircleCheck :size="18" :stroke-width="1.75" aria-hidden="true" />
            已收到，謝謝您的協助！之後要更正，回到這個頁面再送一次就可以
          </p>

          <div class="form-actions">
            <button type="submit" class="primary-button" :disabled="form.submitting || preparing">
              <span>{{ form.submitting ? '送出中…' : '送出票號與照片' }}</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Camera, CircleCheck, CircleDashed, X } from 'lucide-vue-next'
import { EVENT_DATE, EVENT_VENUE } from 'src/config/app'
import { MAX_RECEIPT_PHOTO_BYTES, RECEIPT_LIMITS, RECEIPT_PHOTO_ACCEPT } from 'src/data/receiptChecks'
import { fetchReceiptCheck, submitReceiptCheck } from 'src/services/receiptCheckService'
import { createRequestId } from 'src/services/orderService'
import { parseSerialList } from 'src/utils/ticketSerials'
import { InvoiceFileError, blobToBase64, formatFileSize, prepareInvoiceFile } from 'src/utils/invoiceFiles'

const route = useRoute()
const router = useRouter()
const key = String(route.params.key || '')

const loading = ref(true)
const loadError = ref(false)
const linkError = ref(null)
const view = ref(null)
// what the buyer picked on the page; the saved answer is view.answer
const choice = ref('')
const saving = ref(false)
const choiceError = ref('')

const answerPill = computed(() => {
  const status = view.value?.answer?.status
  if (status === 'received') return '已回覆・已領到'
  if (status === 'not_received') return '已回覆・還沒領到'
  return '等待回覆'
})

const reasonText = computed(() => view.value?.reason === 'serials'
  ? '這筆訂單已完成領票，但系統裡還沒有完整的紙本票號；登記票號能讓入場更順利，也能在票券遺失或被冒用時保障您'
  : '系統目前顯示這筆訂單還沒有領票；如果您其實已經拿到票了，可能是現場登記時有疏漏，請告訴我們，我們會盡快更正')

const LINK_ERRORS = {
  'functions/not-found': { title: '這個連結無效或已失效', text: '請確認是從信中的按鈕打開；如有疑問，請來信 ckhssc@gl.ck.tp.edu.tw' },
  'functions/failed-precondition': { title: '這筆訂單已不存在', text: '訂單可能已取消；如有疑問，請來信 ckhssc@gl.ck.tp.edu.tw' }
}

/* ---------- ticket numbers ---------- */

const serialText = reactive({})
const parsedSerials = computed(() => Object.fromEntries((view.value?.stacks || []).map((stack) =>
  [stack.stack, parseSerialList(serialText[stack.stack] || '')])))
const serialErrors = computed(() => Object.fromEntries((view.value?.stacks || []).map((stack) => {
  const { serials, invalid } = parsedSerials.value[stack.stack]
  if (invalid.length) return [stack.stack, `看起來不是票號：${invalid.join('、')}`]
  if (serials.length > stack.count) return [stack.stack, `這筆訂單只有 ${stack.count} 張${stack.name}，票號多了 ${serials.length - stack.count} 個`]
  return [stack.stack, '']
})))
const serialCount = computed(() => Object.values(parsedSerials.value).reduce((sum, item) => sum + item.serials.length, 0))

function fillSerials(answer) {
  for (const stack of view.value?.stacks || []) {
    const saved = (answer?.serials || []).find((group) => group.stack === stack.stack)
    serialText[stack.stack] = saved ? saved.serials.join(' ') : (serialText[stack.stack] || '')
  }
}

/* ---------- photos (shrunk as 報帳 invoices are, src/utils/invoiceFiles.js) ---------- */

const photos = ref([])
const preparing = ref(false)
const photoError = ref('')
let photoKey = 0
const photoBytes = computed(() => photos.value.reduce((total, item) => total + item.size, 0))
const tooBigText = `照片合計超過 ${formatFileSize(MAX_RECEIPT_PHOTO_BYTES)}，請移除一些`

async function addPhotos(event) {
  const picked = [...(event.target.files || [])]
  event.target.value = ''
  if (!picked.length) return
  photoError.value = ''
  const room = view.value.photosLeft - photos.value.length
  if (picked.length > room) photoError.value = `最多再傳 ${view.value.photosLeft} 張，多的沒有加入`
  preparing.value = true
  try {
    for (const file of picked.slice(0, room)) {
      if (file.type === 'application/pdf') {
        photoError.value = `「${file.name}」不是照片`
        continue
      }
      try {
        photos.value.push({ key: ++photoKey, ...(await prepareInvoiceFile(file)) })
      } catch (error) {
        if (!(error instanceof InvoiceFileError)) console.error('Prepare ticket photo error:', error)
        photoError.value = error instanceof InvoiceFileError
          ? error.message.replace('JPG、PNG 或 PDF', 'JPG 或 PNG')
          : `無法處理「${file.name}」，請換一張`
      }
    }
    if (photoBytes.value > MAX_RECEIPT_PHOTO_BYTES) photoError.value = tooBigText
  } finally {
    preparing.value = false
  }
}

function removePhoto(item) {
  if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  photos.value = photos.value.filter((other) => other.key !== item.key)
  photoError.value = photoBytes.value > MAX_RECEIPT_PHOTO_BYTES ? tooBigText : ''
}

function clearPhotos() {
  photos.value.forEach((item) => item.previewUrl && URL.revokeObjectURL(item.previewUrl))
  photos.value = []
}

/* ---------- answering ---------- */

const form = reactive({ note: '', submitting: false, error: '', done: false })
// kept while an answer's outcome is unknown, so sending it again saves it once
let pendingRequestId = null

watch(() => [JSON.stringify(serialText), form.note, photos.value.length], () => {
  form.error = ''
  form.done = false
  pendingRequestId = null
})

async function send(input) {
  pendingRequestId ||= createRequestId()
  const result = await submitReceiptCheck({ key, requestId: pendingRequestId, ...input })
  pendingRequestId = null
  view.value = result
  return result
}

// 已領到 / 還沒領到 on its own is an answer: it is saved at once
async function choose(answer, source = 'form') {
  choice.value = answer
  choiceError.value = ''
  if (view.value.answer?.status === answer) return
  saving.value = true
  try {
    const keep = answer === 'received' ? serialsPayload() : undefined
    await send({ answer, source, note: '', ...(keep ? { serials: keep } : {}) })
  } catch (error) {
    console.error('Receipt answer error:', error)
    choiceError.value = error?.message && error.code !== 'functions/internal' ? error.message : '回覆失敗，請稍後再按一次'
  } finally {
    saving.value = false
  }
}

function serialsPayload() {
  return (view.value?.stacks || [])
    .map((stack) => ({ stack: stack.stack, serials: parsedSerials.value[stack.stack]?.serials || [] }))
    .filter((group) => group.serials.length)
}

async function submitTickets() {
  if (form.submitting || preparing.value) return
  const firstError = Object.values(serialErrors.value).find(Boolean)
  if (firstError) {
    form.error = firstError
    return
  }
  if (!serialCount.value && !photos.value.length) {
    form.error = '請填上票號或附上一張票券照片，至少一項'
    return
  }
  if (photoBytes.value > MAX_RECEIPT_PHOTO_BYTES) {
    form.error = tooBigText
    return
  }
  form.submitting = true
  saving.value = true
  form.error = ''
  try {
    const files = await Promise.all(photos.value.map(async (item) => ({
      name: item.name, contentType: item.contentType, data: await blobToBase64(item.blob)
    })))
    const result = await send({ answer: 'received', source: 'form', serials: serialsPayload(), note: form.note.trim(), photos: files })
    clearPhotos()
    fillSerials(result.answer)
    // after the watch above has run for these changes
    await nextTick()
    form.done = true
  } catch (error) {
    console.error('Receipt tickets error:', error)
    form.error = error?.code === 'functions/invalid-argument' || error?.code === 'functions/resource-exhausted' || error?.code === 'functions/unavailable'
      ? error.message
      : '送出結果不明，請再按一次（不會重複送出）'
  } finally {
    form.submitting = false
    saving.value = false
  }
}

async function load() {
  loading.value = true
  loadError.value = false
  linkError.value = null
  try {
    view.value = await fetchReceiptCheck(key)
    choice.value = view.value.answer?.status || ''
    form.note = view.value.answer?.note || ''
    fillSerials(view.value.answer)
  } catch (error) {
    if (LINK_ERRORS[error?.code]) linkError.value = LINK_ERRORS[error.code]
    else {
      console.error('Load receipt check error:', error)
      loadError.value = true
    }
    return
  } finally {
    loading.value = false
  }

  // the email's buttons answer as the page opens; taken off the address so
  // a reload does not answer again (without a router navigation, which
  // would open the page anew)
  const preset = route.query.a === 'yes' ? 'received' : route.query.a === 'no' ? 'not_received' : ''
  if (preset) {
    window.history.replaceState(window.history.state, '', router.resolve({ path: route.path }).href)
    await choose(preset, 'link')
  }
}

onMounted(load)
onBeforeUnmount(clearPhotos)
</script>

<style scoped>
@import 'src/css/guestpage.scss';
@import 'src/css/receiptpage.scss';
</style>
