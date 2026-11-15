<template>
  <div class="seller-page officer-page reimburse-page tip-page">
    <header class="page-header">
      <div class="header-copy">
        <p class="eyebrow"><span /> CK PARTY NIGHT / REPORT</p>
        <h1>檢舉黃牛</h1>
        <p class="header-intro">
          看到有人加價轉售舞會門票，附上貼文連結或對話截圖告訴我們；你的帳號只有總副召看得到，不會讓對方知道
        </p>
      </div>
      <div class="account-chip">
        <span class="account-dot" aria-hidden="true" />
        <span>{{ auth.email }}</span>
      </div>
    </header>

    <div class="action-grid">
      <section class="card registration-card" aria-labelledby="form-title">
        <div class="card-heading">
          <p class="section-label">01 / NEW REPORT</p>
          <span class="card-index" aria-hidden="true">01</span>
        </div>
        <h2 id="form-title">填寫檢舉</h2>

        <div v-if="lastTip" class="new-link" role="status">
          <p class="new-link-label">已送出・待處理</p>
          <p class="claim-summary">{{ lastTip.platform }}<template v-if="lastTip.seller">・{{ lastTip.seller }}</template></p>
          <p class="muted">總副召會查核；處理進度和回覆會顯示在下方「我的檢舉」</p>
          <div class="row-actions">
            <button ref="nextButton" type="button" class="primary-button" @click="lastTip = null">
              <span>再檢舉一筆</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>

        <form v-else class="register-form" novalidate @submit.prevent="submit">
          <div class="field-pair">
            <label class="field">
              <span>在哪裡看到 <small>必填</small></span>
              <select v-model="form.platform" required :disabled="submitting">
                <option value="" disabled>請選擇</option>
                <option v-for="platform in TIP_PLATFORMS" :key="platform" :value="platform">{{ platform }}</option>
              </select>
            </label>

            <label class="field">
              <span>開價 <small>選填，每張 NT$</small></span>
              <input
                v-model.number="form.price"
                type="number"
                inputmode="numeric"
                min="1"
                :max="TIP_LIMITS.price"
                step="1"
                placeholder="例：1500"
                :aria-invalid="!!priceError"
                aria-describedby="price-error"
                :disabled="submitting"
              >
              <em v-if="priceError" id="price-error" class="field-error">{{ priceError }}</em>
            </label>
          </div>

          <label class="field">
            <span>賣家帳號或名稱 <small>選填</small></span>
            <input
              v-model="form.seller"
              type="text"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              :maxlength="TIP_LIMITS.seller"
              placeholder="例：IG 帳號 @ticket.sell、LINE 暱稱"
              :disabled="submitting"
            >
          </label>

          <label class="field">
            <span>說明 <small>必填</small></span>
            <textarea
              v-model="form.description"
              rows="4"
              :maxlength="TIP_LIMITS.description"
              placeholder="例：在 IG 限動看到一張賣 NT$ 1500，私訊後對方要先匯款才給票"
              :disabled="submitting"
            />
          </label>

          <!-- ---------- 證據 ---------- -->
          <div class="form-group" role="group" aria-labelledby="evidence-label">
            <p id="evidence-label" class="group-label">證據 <small>連結或截圖，至少一項</small></p>

            <div class="field">
              <span id="links-label">貼文或對話的連結</span>
              <div class="link-list" aria-labelledby="links-label">
                <div v-for="(link, index) in links" :key="link.key" class="link-row">
                  <input
                    v-model="link.value"
                    type="url"
                    inputmode="url"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    :maxlength="TIP_LIMITS.link"
                    placeholder="https://www.instagram.com/p/…"
                    :aria-label="`連結 ${index + 1}`"
                    :aria-invalid="showLinkError(link)"
                    :disabled="submitting"
                    @blur="link.touched = true"
                  >
                  <button
                    v-if="links.length > 1 || link.value"
                    type="button"
                    class="invoice-remove"
                    :aria-label="`移除連結 ${index + 1}`"
                    :disabled="submitting"
                    @click="removeLink(link)"
                  >
                    <X :size="16" :stroke-width="1.75" aria-hidden="true" />
                  </button>
                </div>
              </div>
              <em v-if="links.some(showLinkError)" class="field-error" role="alert">
                有連結不是網址，請從瀏覽器或 App 的「分享」複製完整的網址
              </em>
              <button
                v-if="links.length < TIP_LIMITS.links"
                type="button"
                class="add-link"
                :disabled="submitting"
                @click="addLink"
              >
                <Plus :size="16" :stroke-width="1.75" aria-hidden="true" />
                <span>再加一個連結</span>
              </button>
            </div>

            <div class="field">
              <span id="photo-label">截圖 <small>最多 {{ TIP_LIMITS.photos }} 張</small></span>
              <ul v-if="photos.length" class="invoice-list" aria-labelledby="photo-label">
                <li v-for="item in photos" :key="item.key">
                  <img :src="item.previewUrl" alt="" class="invoice-thumb">
                  <span class="invoice-name">{{ item.name }}</span>
                  <span class="invoice-size num">{{ formatFileSize(item.size) }}</span>
                  <button
                    type="button"
                    class="invoice-remove"
                    :aria-label="`移除 ${item.name}`"
                    :disabled="submitting"
                    @click="removePhoto(item)"
                  >
                    <X :size="16" :stroke-width="1.75" aria-hidden="true" />
                  </button>
                </li>
              </ul>
              <label
                v-if="photos.length < TIP_LIMITS.photos"
                class="invoice-picker"
                :class="{ disabled: submitting || preparing }"
              >
                <input
                  type="file"
                  :accept="TIP_PHOTO_ACCEPT"
                  multiple
                  aria-describedby="photo-error"
                  :disabled="submitting || preparing"
                  @change="addPhotos"
                >
                <ImagePlus :size="18" :stroke-width="1.75" aria-hidden="true" />
                <span>{{ preparing ? '處理中…' : photos.length ? '再加一張' : '選擇截圖' }}</span>
              </label>
              <em v-if="photoError" id="photo-error" class="field-error" role="alert">{{ photoError }}</em>
            </div>
          </div>

          <!-- ---------- 訂單與票號 ---------- -->
          <div class="form-group" role="group" aria-labelledby="ticket-label">
            <p id="ticket-label" class="group-label">訂單編號或票號 <small>有的話更好，沒有也沒關係</small></p>

            <div class="field-pair">
              <label class="field">
                <span>訂單編號</span>
                <input
                  v-model="form.orderId"
                  type="text"
                  autocomplete="off"
                  autocapitalize="characters"
                  spellcheck="false"
                  :maxlength="TIP_LIMITS.orderId"
                  placeholder="CKS202611050001"
                  :aria-invalid="!!orderIdError"
                  aria-describedby="order-error"
                  :disabled="submitting"
                >
                <em v-if="orderIdError" id="order-error" class="field-error">{{ orderIdError }}</em>
              </label>

              <label class="field">
                <span>紙本票號 <small>多張用空白分開</small></span>
                <input
                  v-model="form.serialsText"
                  type="text"
                  autocomplete="off"
                  autocapitalize="characters"
                  spellcheck="false"
                  placeholder="0124 0125"
                  :aria-invalid="!!serialError"
                  aria-describedby="serial-error"
                  :disabled="submitting"
                >
                <em v-if="serialError" id="serial-error" class="field-error">{{ serialError }}</em>
              </label>
            </div>
          </div>

          <p class="warning">
            <span aria-hidden="true">!</span>
            截圖會存到班聯會（{{ TIP_DRIVE_OWNER }}）的雲端硬碟，只有處理檢舉的總副召拿得到連結；請不要附上和檢舉無關的個人資料
          </p>

          <p v-if="submitError" class="error" role="alert">{{ submitError }}</p>

          <button type="submit" class="primary-button" :disabled="submitting || preparing">
            <span>{{ submitting ? '送出中…' : '送出檢舉' }}</span>
            <span aria-hidden="true">→</span>
          </button>
        </form>
      </section>

      <section class="card guide-card" aria-labelledby="guide-title">
        <div class="card-heading">
          <p class="section-label">02 / HOW IT WORKS</p>
          <span class="card-index" aria-hidden="true">02</span>
        </div>
        <h2 id="guide-title">怎麼檢舉</h2>
        <ol class="steps">
          <li v-for="(step, index) in TIP_STEPS" :key="step"><span>0{{ index + 1 }}</span>{{ step }}</li>
        </ol>
        <p class="muted guide-note">依銷售條款，原價轉售可以，加價轉售才是黃牛；請據實檢舉</p>
        <router-link :to="{ name: 'policy' }" class="text-link">
          <span>看銷售條款</span>
          <span aria-hidden="true">→</span>
        </router-link>
      </section>
    </div>

    <section class="card" aria-labelledby="history-title">
      <div class="card-heading">
        <p class="section-label">03 / YOUR REPORTS</p>
        <span class="card-index" aria-hidden="true">03</span>
      </div>
      <h2 id="history-title">我的檢舉</h2>

      <p v-if="loading" class="muted" role="status">載入中…</p>
      <div v-else-if="loadError" class="load-error" role="alert">
        <p class="muted">檢舉紀錄載入失敗，請檢查網路後重試</p>
        <button type="button" class="secondary-button" @click="load">重新載入</button>
      </div>
      <p v-else-if="tips.length === 0" class="muted">還沒有檢舉紀錄</p>

      <ul v-else class="history">
        <li v-for="tip in tips" :key="tip.id">
          <div class="history-copy">
            <p class="history-main">{{ tip.platform }}<template v-if="tip.seller">・{{ tip.seller }}</template></p>
            <p class="muted tip-description">{{ tip.description }}</p>
            <p class="muted num">{{ formatDateTime(tip.createdAt) }}<template v-if="evidenceText(tip)">・{{ evidenceText(tip) }}</template></p>
            <p v-if="tip.reply" class="tip-reply"><span>總副召回覆</span>{{ tip.reply }}</p>
          </div>
          <div class="badges">
            <span class="badge" :class="`status-${tip.status}`">{{ TIP_STATUS_LABELS[tip.status] || tip.status }}</span>
            <button
              v-if="!tip.handledAt"
              type="button"
              class="secondary-button danger"
              :disabled="busyIds.has(tip.id)"
              @click="withdraw(tip)"
            >
              撤回
            </button>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup>
import { askConfirm } from 'src/stores/confirm'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { ImagePlus, Plus, X } from 'lucide-vue-next'
import { useAuthStore } from 'src/stores/auth'
import { useToastStore } from 'src/stores/toast'
import {
  MAX_TIP_PHOTO_BYTES,
  ORDER_ID_PATTERN,
  TIP_DRIVE_OWNER,
  TIP_LIMITS,
  TIP_PHOTO_ACCEPT,
  TIP_PLATFORMS,
  TIP_STATUS_LABELS,
  TIP_STEPS
} from 'src/data/scalperTips'
import { deleteScalperTip, fetchMyScalperTips, submitScalperTip } from 'src/services/scalperTipService'
import { createRequestId } from 'src/services/orderService'
import { cleanLink, cleanOrderId } from 'src/utils/scalperTips'
import { parseSerialList } from 'src/utils/serialText'
import { InvoiceFileError, blobToBase64, formatFileSize, prepareInvoiceFile } from 'src/utils/invoiceFiles'
import { formatDateTime } from 'src/utils/datetime'

const auth = useAuthStore()
const toast = useToastStore()

const emptyForm = () => ({ platform: '', seller: '', price: '', description: '', orderId: '', serialsText: '' })

const form = ref(emptyForm())
const submitting = ref(false)
const submitError = ref('')
// the tip just sent, shown until the next one starts
const lastTip = ref(null)
const nextButton = ref(null)

/* ---------- links ---------- */

let linkKey = 0
const newLink = () => ({ key: ++linkKey, value: '', touched: false })
const links = ref([newLink()])

// said once the field is left, not while the address is still being typed
const showLinkError = (link) => link.touched && !!link.value.trim() && !cleanLink(link.value)

function addLink() {
  links.value.push(newLink())
}

function removeLink(link) {
  links.value = links.value.filter((other) => other.key !== link.key)
  if (!links.value.length) links.value = [newLink()]
}

// what is sent: the addresses filled in, each once
const linkValues = computed(() => [
  ...new Set(links.value.map((link) => cleanLink(link.value)).filter(Boolean))
])
const badLink = computed(() => links.value.some((link) => link.value.trim() && !cleanLink(link.value)))

/* ---------- screenshots (shrunk as 報帳 invoices are, src/utils/invoiceFiles.js) ---------- */

const photos = ref([])
const preparing = ref(false)
const photoError = ref('')
let photoKey = 0

const photoBytes = computed(() => photos.value.reduce((total, item) => total + item.size, 0))
const tooBigText = `截圖合計超過 ${formatFileSize(MAX_TIP_PHOTO_BYTES)}，請移除一些`

async function addPhotos(event) {
  const picked = [...(event.target.files || [])]
  // the same file can be picked again after it was removed
  event.target.value = ''
  if (!picked.length) return

  photoError.value = ''
  const room = TIP_LIMITS.photos - photos.value.length
  if (picked.length > room) photoError.value = `最多 ${TIP_LIMITS.photos} 張，多的沒有加入`

  preparing.value = true
  try {
    for (const file of picked.slice(0, room)) {
      if (file.type === 'application/pdf') {
        photoError.value = `「${file.name}」不是圖片，請改附截圖`
        continue
      }
      try {
        photos.value.push({ key: ++photoKey, ...(await prepareInvoiceFile(file)) })
      } catch (error) {
        if (!(error instanceof InvoiceFileError)) console.error('Prepare screenshot error:', error)
        photoError.value = error instanceof InvoiceFileError ? error.message : `無法處理「${file.name}」，請換一張`
      }
    }
    if (photoBytes.value > MAX_TIP_PHOTO_BYTES) photoError.value = tooBigText
  } finally {
    preparing.value = false
  }
}

function removePhoto(item) {
  if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  photos.value = photos.value.filter((other) => other.key !== item.key)
  photoError.value = photoBytes.value > MAX_TIP_PHOTO_BYTES ? tooBigText : ''
}

function clearPhotos() {
  photos.value.forEach((item) => item.previewUrl && URL.revokeObjectURL(item.previewUrl))
  photos.value = []
  photoError.value = ''
}

/* ---------- checks ---------- */

// nothing typed yet is not an error
const priceError = computed(() => {
  const price = form.value.price
  if (price === '' || (Number.isInteger(price) && price >= 1 && price <= TIP_LIMITS.price)) return ''
  return `請輸入 1 到 ${TIP_LIMITS.price.toLocaleString()} 的整數，或留空`
})

const orderId = computed(() => cleanOrderId(form.value.orderId))
const orderIdError = computed(() =>
  orderId.value && !ORDER_ID_PATTERN.test(orderId.value) ? '訂單編號只會有英文字母和數字，例如 CKS202611050001' : ''
)

const parsedSerials = computed(() => parseSerialList(form.value.serialsText))
const serialError = computed(() => {
  const { serials, invalid } = parsedSerials.value
  if (invalid.length) return `不是票號：${invalid.join('、')}`
  return serials.length > TIP_LIMITS.serials ? `票號最多 ${TIP_LIMITS.serials} 個` : ''
})

// the first thing to fix before sending, or ''
const missing = computed(() => {
  if (!form.value.platform) return '請選擇在哪裡看到'
  if (priceError.value) return priceError.value
  if (!form.value.description.trim()) return '請說明看到的情況'
  if (badLink.value) return '有連結不是網址，請貼上完整的網址'
  if (!linkValues.value.length && !photos.value.length) return '請附上連結或截圖，至少一項'
  if (photoBytes.value > MAX_TIP_PHOTO_BYTES) return tooBigText
  return orderIdError.value || serialError.value
})

/* ---------- 我的檢舉 ---------- */

const loading = ref(true)
const loadError = ref(false)
const tips = ref([])
// tips with a withdrawal in flight
const busyIds = reactive(new Set())

async function load() {
  loading.value = true
  loadError.value = false
  try {
    tips.value = await fetchMyScalperTips(auth.user.uid)
  } catch (error) {
    console.error('Load scalper tips error:', error)
    loadError.value = true
  } finally {
    loading.value = false
  }
}

function evidenceText(tip) {
  return [
    tip.links?.length && `連結 ${tip.links.length} 個`,
    tip.photos?.length && `截圖 ${tip.photos.length} 張`
  ].filter(Boolean).join('・')
}

async function withdraw(tip) {
  if (!(await askConfirm({ message: `確定要撤回這筆檢舉嗎？\n${tip.platform}${tip.seller ? `・${tip.seller}` : ''}`, confirmLabel: '撤回檢舉', destructive: true }))) return

  busyIds.add(tip.id)
  try {
    await deleteScalperTip(tip.id)
    tips.value = tips.value.filter((item) => item.id !== tip.id)
    toast.show('已撤回')
  } catch (error) {
    console.error('Withdraw scalper tip error:', error)
    // a super admin may have handled it in the meantime
    toast.error('撤回失敗，可能已經在處理了')
    await load()
  } finally {
    busyIds.delete(tip.id)
  }
}

/* ---------- 送出 ---------- */

// The tip whose outcome is unknown (the response was lost): sending it
// again unchanged reuses its requestId, so submitScalperTip returns it
// instead of filing it twice. Any change makes it another tip.
let pendingRequestId = null

watch(
  () => JSON.stringify([form.value, links.value.map((link) => link.value), photos.value.map((item) => item.key)]),
  () => {
    submitError.value = ''
    pendingRequestId = null
  }
)

// definite refusals, explained by the server's message; nothing was saved
const REFUSALS = [
  'functions/unauthenticated',
  'functions/invalid-argument',
  'functions/failed-precondition',
  'functions/resource-exhausted'
]

async function submit() {
  if (submitting.value || preparing.value) return
  if (missing.value) {
    links.value.forEach((link) => { link.touched = true })
    submitError.value = missing.value
    return
  }

  const tip = {
    platform: form.value.platform,
    seller: form.value.seller.trim(),
    price: form.value.price === '' ? null : form.value.price,
    description: form.value.description.trim(),
    orderId: orderId.value,
    serials: parsedSerials.value.serials,
    links: linkValues.value
  }

  submitting.value = true
  submitError.value = ''
  pendingRequestId ||= createRequestId()

  try {
    const files = await Promise.all(photos.value.map(async (item) => ({
      name: item.name,
      contentType: item.contentType,
      data: await blobToBase64(item.blob)
    })))
    await submitScalperTip({ ...tip, requestId: pendingRequestId, photos: files })
    lastTip.value = tip
    form.value = emptyForm()
    links.value = [newLink()]
    clearPhotos()
    // after the watch above has run for these changes
    await nextTick()
    pendingRequestId = null
    toast.show('檢舉已送出')
    await load()
    await nextTick()
    nextButton.value?.focus({ preventScroll: true })
  } catch (error) {
    console.error('Submit scalper tip error:', error)
    if (REFUSALS.includes(error?.code)) {
      pendingRequestId = null
      submitError.value = error.message
    } else {
      submitError.value = '送出結果不明，請先看下方「我的檢舉」；沒有這筆再按一次（不會重複檢舉）'
      await load()
    }
  } finally {
    submitting.value = false
  }
}

onMounted(load)

onBeforeUnmount(clearPhotos)
</script>

<style scoped>
@import 'src/css/sellerpage.scss';
@import 'src/css/officerpage.scss';
@import 'src/css/reimbursepage.scss';
@import 'src/css/scalpertippage.scss';
</style>
