<template>
  <div class="admin-page scalper-page tip-admin-page">
    <div class="page-heading">
      <p class="eyebrow">後台管理</p>
      <h1>黃牛檢舉</h1>
      <p class="panel-copy heading-copy">
        使用者在「檢舉黃牛」送來的檢舉，只有舞會總副召與開發者看得到；狀態和回覆檢舉人看得到，查核的筆記請寫在黃牛紀錄
      </p>
      <div class="heading-links">
        <router-link :to="{ name: 'admin' }" class="btn-outline">回後台管理</router-link>
        <router-link :to="{ name: 'super-admin-scalpers' }" class="btn-outline">黃牛紀錄</router-link>
        <router-link :to="{ name: 'scalper-tip' }" class="btn-outline" target="_blank">檢舉頁面</router-link>
      </div>
    </div>

    <section class="panel first-panel" aria-labelledby="list-title">
      <div class="panel-head">
        <h2 id="list-title">檢舉</h2>
        <button type="button" class="btn-outline" :disabled="loading" @click="load">{{ loading ? '載入中…' : '重新整理' }}</button>
      </div>
      <p class="panel-copy">
        截圖存在 {{ TIP_DRIVE_OWNER }} 雲端硬碟的「{{ TIP_FOLDER_NAME }} {{ PARTY_YEAR }}」資料夾（每年一個），有連結的人都能開啟；刪除檢舉會把截圖移到雲端硬碟的垃圾桶
      </p>

      <div class="stats-row">
        <div v-for="status in TIP_STATUSES" :key="status" class="stat">
          {{ TIP_STATUS_LABELS[status] }}<span class="num">{{ statusCounts[status] }} 筆</span>
        </div>
      </div>

      <div class="filter-block">
        <label for="status-filter">狀態：</label>
        <select id="status-filter" v-model="statusFilter">
          <option value="open">未結案（待處理、處理中）</option>
          <option value="all">全部</option>
          <option v-for="status in TIP_STATUSES" :key="status" :value="status">{{ TIP_STATUS_LABELS[status] }}</option>
        </select>
      </div>
      <div class="filter-block">
        <label for="tip-search">搜尋：</label>
        <input id="tip-search" v-model="search" type="search" placeholder="賣家、說明、訂單編號、票號、檢舉人" autocomplete="off">
      </div>

      <p v-if="loadError" class="error-line" role="alert">
        {{ loadError }} <button type="button" class="btn-outline row-action" @click="load">重試</button>
      </p>
      <p v-else-if="loading && !tips.length" class="empty" role="status">載入中…</p>
      <p v-else-if="!visibleTips.length" class="empty">{{ tips.length ? '沒有符合條件的檢舉' : '還沒有檢舉' }}</p>

      <ul v-if="visibleTips.length" class="row-list">
        <li v-for="tip in visibleTips" :key="tip.id" class="row" :class="{ editing: tip.id === editingId }">
          <div class="row-main">
            <p class="row-title">
              <span class="status-tag" :class="tip.status">{{ TIP_STATUS_LABELS[tip.status] || '—' }}</span>
              <span class="platform">{{ tip.platform }}</span>
              <strong class="seller">{{ tip.seller || '未填賣家' }}</strong>
              <span v-if="tip.price" class="num">每張 NT$ {{ Number(tip.price).toLocaleString() }}</span>
            </p>
            <p class="row-reason note">{{ tip.description }}</p>

            <p v-if="tip.orderId" class="row-meta">
              訂單
              <router-link class="mono" :to="{ name: 'admin-order-detail', params: { id: tip.orderId } }" target="_blank">
                {{ tip.orderId }}
              </router-link>
            </p>
            <p v-if="tip.serials?.length" class="row-meta">票號 No. {{ serialsText(tip.serials) }}</p>

            <ul v-if="tip.links?.length" class="evidence-links">
              <li v-for="link in tip.links" :key="link">
                <a :href="link" target="_blank" rel="noopener noreferrer nofollow">{{ linkLabel(link) }}</a>
              </li>
            </ul>

            <div v-if="tip.photos?.length" class="evidence-photos">
              <a
                v-for="(photo, index) in tip.photos"
                :key="photo.fileId"
                :href="photo.url"
                :title="photo.name"
                target="_blank"
                rel="noopener noreferrer"
                class="photo-chip"
              >
                <img
                  v-if="!brokenThumbs.has(photo.fileId)"
                  :src="thumbnailUrl(photo)"
                  alt=""
                  loading="lazy"
                  referrerpolicy="no-referrer"
                  @error="markBroken(photo)"
                >
                <span v-else class="photo-placeholder" aria-hidden="true">
                  <ImageIcon :size="22" :stroke-width="1.5" />
                </span>
                <span>截圖 {{ index + 1 }}</span>
              </a>
            </div>

            <p v-if="relatedOf(tip).length" class="row-meta warn">
              另有 {{ relatedOf(tip).length }} 筆檢舉是同一個賣家、訂單或票號
            </p>
            <p v-if="tip.reply && tip.id !== editingId" class="row-reason reply">
              <span>回覆檢舉人</span>{{ tip.reply }}
            </p>

            <!-- ---------- 處理 ---------- -->
            <form v-if="tip.id === editingId" class="handle-form" @submit.prevent="save(tip)">
              <label class="field">
                <span>狀態</span>
                <select v-model="draft.status">
                  <option v-for="status in TIP_STATUSES" :key="status" :value="status">{{ TIP_STATUS_LABELS[status] }}</option>
                </select>
              </label>
              <label class="field note-field">
                <span>回覆檢舉人（選填，檢舉人在「我的檢舉」看得到）</span>
                <textarea
                  ref="replyField"
                  v-model="draft.reply"
                  rows="3"
                  :maxlength="TIP_LIMITS.reply"
                  placeholder="例：已查到這筆訂單並取消，謝謝你的檢舉"
                />
              </label>
              <p v-if="saveError" class="error-line" role="alert">{{ saveError }}</p>
              <div class="form-actions">
                <button type="submit" class="btn" :disabled="saving">{{ saving ? '儲存中…' : '儲存' }}</button>
                <button type="button" class="btn-outline" :disabled="saving" @click="cancelEdit">取消</button>
              </div>
            </form>
          </div>

          <div class="row-side">
            <p class="row-meta">{{ formatDateTime(tip.createdAt) }}</p>
            <p class="row-meta">檢舉人 {{ tip.reporterName || '—' }}</p>
            <p class="row-meta mono">{{ tip.reporterEmail || '—' }}</p>
            <p v-if="tip.handledByName" class="row-meta">{{ tip.handledByName }} 處理於 {{ formatDateTime(tip.handledAt) }}</p>
            <div class="row-buttons">
              <button
                type="button"
                class="btn-outline row-action"
                :disabled="saving || deleting.has(tip.id) || tip.id === editingId"
                @click="edit(tip)"
              >
                處理
              </button>
              <router-link :to="{ name: 'super-admin-scalpers', query: { tip: tip.id } }" class="btn-outline row-action">
                記入黃牛紀錄
              </router-link>
              <button
                type="button"
                class="btn-outline row-action danger"
                :disabled="deleting.has(tip.id)"
                @click="remove(tip)"
              >
                刪除
              </button>
            </div>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup>
import { askConfirm } from 'src/stores/confirm'
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { Image as ImageIcon } from 'lucide-vue-next'
import {
  TIP_DRIVE_OWNER,
  TIP_FOLDER_NAME,
  TIP_LIMITS,
  TIP_STATUSES,
  TIP_STATUS_LABELS
} from 'src/data/scalperTips'
import { deleteScalperTip, fetchScalperTips, handleScalperTip } from 'src/services/scalperTipService'
import { PARTY_YEAR } from 'src/services/partySurveyService'
import { useAuthStore } from 'src/stores/auth'
import { useToastStore } from 'src/stores/toast'
import { countByStatus, isOpenTip, linkLabel, relatedTips } from 'src/utils/scalperTips'
import { formatDateTime } from 'src/utils/datetime'
import { serialsText } from 'src/utils/ticketSerials'

const auth = useAuthStore()
const toast = useToastStore()

/* ---------- 檢舉 ---------- */

const tips = ref([])
const loading = ref(false)
const loadError = ref('')

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    tips.value = await fetchScalperTips()
  } catch (error) {
    loadError.value = error?.code === 'permission-denied' ? '沒有權限讀取黃牛檢舉' : '檢舉載入失敗，請檢查網路後重試'
  } finally {
    loading.value = false
  }
}

onMounted(load)

const statusFilter = ref('open')
const search = ref('')

const statusCounts = computed(() => countByStatus(tips.value))

const searchText = (tip) =>
  [tip.platform, tip.seller, tip.description, tip.orderId, ...(tip.serials || []), ...(tip.links || []), tip.reporterName, tip.reporterEmail, tip.reply]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()

const visibleTips = computed(() => {
  const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return tips.value.filter((tip) => {
    if (statusFilter.value === 'open' ? !isOpenTip(tip) : statusFilter.value !== 'all' && tip.status !== statusFilter.value) return false
    if (!words.length) return true
    const text = searchText(tip)
    return words.every((word) => text.includes(word))
  })
})

// every tip, not only those shown, counts as related
const related = computed(() => new Map(tips.value.map((tip) => [tip.id, relatedTips(tip, tips.value)])))
const relatedOf = (tip) => related.value.get(tip.id) || []

/* ---------- 截圖 ---------- */

// Drive's preview of a file anyone with the link may view; a failed one
// leaves the chip's label, which still opens the file
const thumbnailUrl = (photo) => `https://drive.google.com/thumbnail?id=${encodeURIComponent(photo.fileId)}&sz=w240`
const brokenThumbs = ref(new Set())
function markBroken(photo) {
  brokenThumbs.value = new Set([...brokenThumbs.value, photo.fileId])
}

/* ---------- 處理 ---------- */

const editingId = ref('')
const draft = reactive({ status: 'new', reply: '' })
const saving = ref(false)
const saveError = ref('')
const replyField = ref(null)

async function edit(tip) {
  editingId.value = tip.id
  // opening it is looking into it
  draft.status = tip.status === 'new' ? 'reviewing' : tip.status
  draft.reply = tip.reply || ''
  saveError.value = ''
  await nextTick()
  // in a v-for, so the ref is a list of the one open form's field
  ;[replyField.value].flat()[0]?.focus({ preventScroll: true })
}

function cancelEdit() {
  editingId.value = ''
  saveError.value = ''
}

async function save(tip) {
  if (!auth.user?.uid) {
    saveError.value = '登入狀態已失效，請重新登入'
    return
  }
  saving.value = true
  saveError.value = ''
  try {
    await handleScalperTip(tip.id, draft, { uid: auth.user.uid, name: auth.displayName })
    toast.show('已儲存')
    editingId.value = ''
    await load()
  } catch (error) {
    saveError.value = error?.code === 'permission-denied' ? '沒有權限，或資料格式不符，請重新整理後再試' : '儲存失敗，請檢查網路後重試'
  } finally {
    saving.value = false
  }
}

const deleting = ref(new Set())

async function remove(tip) {
  const what = [tip.platform, tip.seller, formatDateTime(tip.createdAt)].filter(Boolean).join('・')
  if (!(await askConfirm({ message: `確定要刪除這筆檢舉嗎？截圖會移到雲端硬碟的垃圾桶，檢舉人也看不到了\n${what}`, confirmLabel: '刪除檢舉', destructive: true }))) return

  deleting.value = new Set([...deleting.value, tip.id])
  try {
    await deleteScalperTip(tip.id)
    tips.value = tips.value.filter((item) => item.id !== tip.id)
    if (editingId.value === tip.id) cancelEdit()
    toast.show('檢舉已刪除')
  } catch {
    toast.error('刪除失敗，請重試')
  } finally {
    const next = new Set(deleting.value)
    next.delete(tip.id)
    deleting.value = next
  }
}
</script>

<style scoped>
@import 'src/css/admin-buttons.scss';
@import 'src/css/adminpage.scss';
@import 'src/css/scalperpage.scss';
@import 'src/css/scalpertipadminpage.scss';
</style>
