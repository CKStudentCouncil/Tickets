<template>
  <div class="admin-page scalper-page tip-admin-page receipt-admin-page">
    <div class="page-heading">
      <p class="eyebrow">後台管理</p>
      <h1>領票確認</h1>
      <p class="panel-copy heading-copy">
        寄信詢問還沒領票、或領票時沒登記完整票號的購票人：信裡有「我已經領到票」和「我還沒領到票」兩個按鈕，不用登入就能回覆，已領到的人可以填票號、上傳票券照片
      </p>
      <div class="heading-links">
        <router-link :to="{ name: 'admin' }" class="btn-outline">回後台管理</router-link>
        <router-link :to="{ name: 'super-admin-serialstock' }" class="btn-outline">票號清點</router-link>
      </div>
    </div>

    <!-- ---------- 寄送 ---------- -->
    <section class="panel first-panel" aria-labelledby="send-title">
      <div class="panel-head">
        <h2 id="send-title">寄送確認信</h2>
      </div>
      <p class="panel-copy">每筆訂單寄一封，信中的連結專屬於那筆訂單；同一筆訂單之後再寄，連結不變</p>

      <fieldset class="recipient-filters">
        <legend class="field-label">寄給哪些訂單</legend>
        <div class="target-grid" role="radiogroup" aria-label="寄給哪些訂單">
          <label v-for="option in RECEIPT_TARGETS" :key="option.value" class="check-option target-option">
            <input v-model="target" type="radio" name="receipt-target" :value="option.value">
            <span><strong>{{ option.label }}</strong><small>{{ option.hint }}</small></span>
          </label>
        </div>

        <div class="filter-group">
          <span class="field-label">學校（都不勾即全部學校）</span>
          <div class="check-grid">
            <label v-for="school in SCHOOLS" :key="school" class="check-option">
              <input v-model="filters.schools" type="checkbox" :value="school">
              <span>{{ school }}</span>
            </label>
          </div>
        </div>

        <div class="filter-group">
          <span class="field-label">票種（都不勾即全部票種）</span>
          <p v-if="ticketTypesError" class="filter-note" role="alert">{{ ticketTypesError }}</p>
          <div v-else class="check-grid">
            <label v-for="ticketType in ticketTypes" :key="ticketType.id" class="check-option">
              <input v-model="filters.ticketTypeIds" type="checkbox" :value="ticketType.id">
              <span>{{ ticketType.name }}</span>
            </label>
          </div>
        </div>

        <div class="filter-row">
          <label class="field">
            <span>繳費狀態</span>
            <select v-model="filters.paid">
              <option v-for="option in PAID_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </label>
          <label class="field">
            <span>公關票</span>
            <select v-model="filters.complimentary">
              <option v-for="option in COMPLIMENTARY_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </label>
          <label class="field">
            <span>訂購日期起（選填）</span>
            <input v-model="filters.createdFrom" type="date">
          </label>
          <label class="field">
            <span>訂購日期迄（選填，含當天）</span>
            <input v-model="filters.createdTo" type="date">
          </label>
        </div>

        <label class="check-option skip-option">
          <input v-model="skipAnswered" type="checkbox">
          <span>略過已經回覆過的訂單</span>
        </label>
        <p v-if="filterError" class="filter-note" role="alert">{{ filterError }}</p>
      </fieldset>

      <label class="field message-field">
        <span>補充說明（選填，會放在信中）</span>
        <textarea
          v-model="message"
          rows="3"
          :maxlength="RECEIPT_LIMITS.message"
          placeholder="例：如果還沒領票，11/20（四）中午 12:10 在建中紅樓前可以領票"
        />
      </label>

      <div class="notify-preview">
        <p class="preview-label">信件預覽</p>
        <p>主旨：<strong>【建中舞會購票系統】領票狀況確認 - 票券編號：CKS…</strong></p>
        <p>為了確保您的權益，我們想跟您確認這筆訂單的領票狀況。{{ previewReason }}</p>
        <p>按鈕：<strong>我已經領到票</strong>（再填票號、上傳照片）／<strong>我還沒領到票</strong></p>
        <p v-if="message.trim()">補充說明：{{ message.trim() }}</p>
        <p class="preview-count">{{ recipientsLabel }}</p>
      </div>

      <div v-if="prepared" class="confirm-box" role="status">
        <p v-if="prepared.total">
          將寄給 <strong class="num">{{ prepared.total }}</strong> 筆訂單（尚未領票 {{ prepared.counts.undelivered }}、票號未登記 {{ prepared.counts.serials }}）<template v-if="prepared.skippedAnswered">，已略過 {{ prepared.skippedAnswered }} 筆回覆過的訂單</template>
        </p>
        <p v-else>沒有符合條件的訂單<template v-if="prepared.skippedAnswered">（{{ prepared.skippedAnswered }} 筆已回覆過，已略過）</template></p>
        <div class="notify-actions">
          <button type="button" class="btn-outline" :disabled="sending" @click="prepared = null">取消</button>
          <button v-if="prepared.total" type="button" class="btn" :disabled="sending" @click="send">
            {{ sending ? '加入佇列中…' : `確認寄出 ${prepared.total} 封` }}
          </button>
        </div>
      </div>
      <div v-else class="notify-actions">
        <button type="button" class="btn" :disabled="preparing || !!filterError" @click="prepare">
          {{ preparing ? '計算中…' : '計算收件人' }}
        </button>
      </div>
      <p v-if="sendError" class="error-line" role="alert">{{ sendError }}</p>
      <p v-if="job" class="notify-status" role="status">
        {{ progressText }}
        <button v-if="job.pendingEnqueueCount && !sending" type="button" class="btn-outline row-action" @click="resume">繼續加入寄送佇列</button>
        <button v-if="!shouldPoll" type="button" class="btn-outline row-action" @click="clearJob">隱藏</button>
      </p>
    </section>

    <!-- ---------- 回報結果 ---------- -->
    <section class="panel" aria-labelledby="list-title">
      <div class="panel-head">
        <h2 id="list-title">回報結果</h2>
        <button type="button" class="btn-outline" :disabled="loading" @click="load">{{ loading ? '載入中…' : '重新整理' }}</button>
      </div>
      <p class="panel-copy">
        回覆是購票人自己說的，不會改到訂單；核對後可以按「套用票號」記到訂單上（訂單要先標記已領票）。照片存在 {{ DRIVE_OWNER }} 雲端硬碟的「領票確認」資料夾
      </p>

      <div class="stats-row">
        <div class="stat">已寄出<span class="num">{{ stats.sent }} 筆</span></div>
        <div class="stat">已領到<span class="num">{{ stats.received }} 筆</span></div>
        <div class="stat">還沒領到<span class="num">{{ stats.notReceived }} 筆</span></div>
        <div class="stat">未回覆<span class="num">{{ stats.waiting }} 筆</span></div>
        <div class="stat">待處理<span class="num">{{ stats.toReview }} 筆</span></div>
      </div>

      <div class="tabs" role="group" aria-label="回覆">
        <button
          v-for="tab in RECEIPT_VIEWS"
          :key="tab.value"
          type="button"
          :class="{ active: view === tab.value }"
          :aria-pressed="view === tab.value"
          @click="view = tab.value"
        >
          {{ tab.label }} <span class="num">{{ viewCounts[tab.value] }}</span>
        </button>
      </div>
      <div class="filter-block">
        <label for="receipt-search">搜尋：</label>
        <input id="receipt-search" v-model="search" type="search" placeholder="訂單編號、姓名、Email、票號" autocomplete="off">
      </div>

      <p v-if="loadError" class="error-line" role="alert">
        {{ loadError }} <button type="button" class="btn-outline row-action" @click="load">重試</button>
      </p>
      <p v-else-if="loading && !checks.length" class="empty" role="status">載入中…</p>
      <p v-else-if="!visibleChecks.length" class="empty">{{ checks.length ? '沒有符合條件的訂單' : '還沒有寄過確認信' }}</p>

      <ul v-if="visibleChecks.length" class="row-list">
        <li v-for="check in shownChecks" :key="check.id" class="row">
          <div class="row-main">
            <p class="row-title">
              <span class="status-tag" :class="answerClass(check)">{{ answerLabel(check) }}</span>
              <strong>{{ check.customerName || '—' }}</strong>
              <router-link class="mono" :to="{ name: 'admin-order-detail', params: { id: check.id } }" target="_blank">{{ check.id }}</router-link>
              <span class="reason-tag">{{ RECEIPT_REASON_LABELS[check.reason] || '' }}</span>
            </p>

            <template v-if="check.answer === 'received'">
              <p class="row-meta">
                回報票號：<strong v-if="check.answerSerials?.length" class="mono">{{ groupsText(check.answerSerials) }}</strong><span v-else>沒有填</span>
              </p>
              <p v-if="orders[check.id]" class="row-meta">
                系統登記：<span class="mono">{{ recordedSerialsText(orders[check.id]) || '沒有' }}</span>・{{ orders[check.id].delivered ? '已領票' : '尚未標記領票' }}
                <span v-if="matches(check) === true" class="match-tag ok">相符</span>
                <span v-else-if="matches(check) === false" class="match-tag bad">不一致</span>
              </p>
              <p v-else-if="orders[check.id] === null" class="row-meta bad">訂單已不存在（可能已取消）</p>
              <p v-if="check.serialDuplicates?.length" class="row-meta bad">{{ duplicatesText(check.serialDuplicates).replace(/。.*$/, '') }}</p>
            </template>
            <p v-if="check.answerNote" class="row-reason note">{{ check.answerNote }}</p>

            <div v-if="check.photos?.length" class="evidence-photos">
              <a
                v-for="(photo, index) in check.photos"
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
                <span>照片 {{ index + 1 }}</span>
              </a>
            </div>
          </div>

          <div class="row-side">
            <p class="row-meta">{{ sentText(check) }}</p>
            <p v-if="check.answeredAt" class="row-meta">回覆於 {{ formatDateTime(check.answeredAt) }}{{ check.answerSource === 'link' ? '（信中按鈕）' : '' }}</p>
            <p v-if="check.answerCount > 1" class="row-meta">共回覆 {{ check.answerCount }} 次</p>
            <p class="row-meta mono">{{ check.customerEmail }}</p>
            <p v-if="check.reviewedAt" class="row-meta">{{ check.reviewedByName }} 處理於 {{ formatDateTime(check.reviewedAt) }}</p>
            <div class="row-buttons">
              <button
                v-if="canApply(check)"
                type="button"
                class="btn-outline row-action"
                :disabled="busy.has(check.id)"
                @click="apply(check)"
              >
                套用票號
              </button>
              <button
                v-if="check.answer"
                type="button"
                class="btn-outline row-action"
                :disabled="busy.has(check.id)"
                @click="toggleReviewed(check)"
              >
                {{ check.reviewedAt ? '取消已處理' : '標記已處理' }}
              </button>
            </div>
          </div>
        </li>
      </ul>
      <div v-if="visibleChecks.length > shownChecks.length" class="notify-actions">
        <button type="button" class="btn-outline" @click="limit += PAGE_SIZE">顯示更多（還有 {{ visibleChecks.length - shownChecks.length }} 筆）</button>
      </div>
    </section>
  </div>
</template>

<script setup>
import { askConfirm } from 'src/stores/confirm'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Image as ImageIcon } from 'lucide-vue-next'
import { SCHOOLS } from 'src/data/schools'
import {
  RECEIPT_LIMITS,
  RECEIPT_REASON_LABELS,
  RECEIPT_ANSWER_LABELS,
  RECEIPT_TARGETS,
  RECEIPT_VIEWS
} from 'src/data/receiptChecks'
import { TIP_DRIVE_OWNER as DRIVE_OWNER } from 'src/data/scalperTips'
import {
  fetchReceiptCheckStatus,
  fetchReceiptChecks,
  markReceiptReviewed,
  prepareReceiptCheck,
  sendReceiptCheck
} from 'src/services/receiptCheckAdminService'
import { fetchOrder } from 'src/services/orderService'
import { updateOrderSerials } from 'src/services/orderAdminService'
import { fetchTicketTypes } from 'src/services/ticketTypeService'
import { useAuthStore } from 'src/stores/auth'
import { useToastStore } from 'src/stores/toast'
import {
  COMPLIMENTARY_OPTIONS,
  PAID_OPTIONS,
  createRecipientFilters,
  recipientFilterError,
  describeRecipients
} from 'src/utils/notificationFilters'
import { formatDateTime } from 'src/utils/datetime'
import { duplicatesText, recordedSerials, recordedSerialsText, serialsText } from 'src/utils/ticketSerials'

const auth = useAuthStore()
const toast = useToastStore()

/* ---------- 寄送 ---------- */

const target = ref('undelivered')
const filters = ref(createRecipientFilters())
const skipAnswered = ref(true)
const message = ref('')
const ticketTypes = ref([])
const ticketTypesError = ref('')

const filterError = computed(() => recipientFilterError(filters.value))
const previewReason = computed(() => target.value === 'serials'
  ? '（已領票、票號未登記的訂單）這筆訂單已完成領票，但系統中還沒有登記完整的紙本票號…'
  : target.value === 'undelivered'
    ? '（尚未領票的訂單）系統目前顯示這筆訂單尚未領票，如果您其實已經拿到紙本票券…'
    : '（依訂單狀況，說明尚未領票或票號未登記）')
const recipientsLabel = computed(() => {
  const names = Object.fromEntries(ticketTypes.value.map((type) => [type.id, type.name]))
  const label = RECEIPT_TARGETS.find((option) => option.value === target.value)?.label
  return `收件人：${label}，${describeRecipients(filters.value, 'custom', names)}（按「計算收件人」看完整筆數）`
})

const payload = () => ({
  target: target.value,
  filters: { ...filters.value, schools: [...filters.value.schools], ticketTypeIds: [...filters.value.ticketTypeIds], delivered: 'any' },
  message: message.value.trim(),
  skipAnswered: skipAnswered.value
})

const preparing = ref(false)
const sending = ref(false)
const sendError = ref('')
const prepared = ref(null)

watch([target, filters, skipAnswered, message], () => { prepared.value = null }, { deep: true })

async function prepare() {
  preparing.value = true
  sendError.value = ''
  try {
    prepared.value = await prepareReceiptCheck(payload())
  } catch (error) {
    console.error('Prepare receipt check error:', error)
    sendError.value = error?.message || '計算失敗，請重試'
  } finally {
    preparing.value = false
  }
}

/* ---------- progress, remembered per account like bulk notices ---------- */

const storageKey = `cksc_receipt_check_job_${auth.user?.uid || 'anonymous'}`
const job = ref(null)
try {
  job.value = JSON.parse(localStorage.getItem(storageKey) || 'null')
} catch {
  job.value = null
}
function setJob(value) {
  job.value = value
  try {
    if (value) localStorage.setItem(storageKey, JSON.stringify(value))
    else localStorage.removeItem(storageKey)
  } catch {
    // storage unavailable; the job is still shown this session
  }
}
const clearJob = () => setJob(null)

const STATUS_LABELS = {
  ready: '尚未加入寄送佇列', queued: '已排入佇列', partial: '寄送中', done: '寄送完成',
  failed: '部分寄送失敗', uncertain: '部分寄送結果待查'
}
const progressText = computed(() => {
  const value = job.value
  if (!value) return ''
  let text = `${STATUS_LABELS[value.status] || '等待確認'}：郵件服務已接受 ${value.acceptedCount || 0} / ${value.total || 0} 封`
  if (value.pendingCount) text += `，待寄 ${value.pendingCount} 封`
  if (value.pendingEnqueueCount) text += `，尚有 ${value.pendingEnqueueCount} 筆未加入佇列`
  if (value.failedCount) text += `，失敗或略過 ${value.failedCount} 封`
  if (value.uncertainCount) text += `，結果待查 ${value.uncertainCount} 封`
  return text
})
const shouldPoll = computed(() => !!job.value && ['queued', 'partial', 'ready'].includes(job.value.status) && !job.value.pendingEnqueueCount)

let pollTimer
let disposed = false
async function poll() {
  clearTimeout(pollTimer)
  if (!job.value?.jobId || disposed) return
  try {
    setJob({ ...job.value, ...(await fetchReceiptCheckStatus(job.value.jobId)) })
  } catch (error) {
    console.error('Receipt check status error:', error)
  }
  if (!disposed && shouldPoll.value) pollTimer = setTimeout(poll, 6000)
}

async function enqueue(jobId, total) {
  sending.value = true
  sendError.value = ''
  setJob({ jobId, total, status: 'ready', acceptedCount: 0 })
  try {
    setJob(await sendReceiptCheck(jobId))
    toast.show('確認信已加入寄送佇列')
    prepared.value = null
    load()
  } catch (error) {
    console.error('Send receipt check error:', error)
    sendError.value = '加入佇列的結果不明，請看下方進度；有未加入的可以按「繼續加入寄送佇列」（不會重複寄送）'
  } finally {
    sending.value = false
    poll()
  }
}

const send = () => enqueue(prepared.value.jobId, prepared.value.total)
const resume = () => enqueue(job.value.jobId, job.value.total)

/* ---------- 回報結果 ---------- */

const checks = ref([])
const loading = ref(false)
const loadError = ref('')
// orderId -> the order (null: gone), read for the rows shown
const orders = reactive({})

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    checks.value = await fetchReceiptChecks()
  } catch (error) {
    loadError.value = error?.code === 'permission-denied' ? '沒有權限讀取領票確認' : '載入失敗，請檢查網路後重試'
  } finally {
    loading.value = false
  }
}

const view = ref('received')
const search = ref('')
const PAGE_SIZE = 50
const limit = ref(PAGE_SIZE)
watch([view, search], () => { limit.value = PAGE_SIZE })

const inView = (check, value) => {
  if (value === 'all') return true
  if (value === 'reviewed') return !!check.reviewedAt
  if (value === 'waiting') return !check.answer
  return check.answer === value && !check.reviewedAt
}
const viewCounts = computed(() => Object.fromEntries(RECEIPT_VIEWS.map((tab) =>
  [tab.value, checks.value.filter((check) => inView(check, tab.value)).length])))
const stats = computed(() => ({
  sent: checks.value.filter((check) => check.sentCount > 0).length,
  received: checks.value.filter((check) => check.answer === 'received').length,
  notReceived: checks.value.filter((check) => check.answer === 'not_received').length,
  waiting: checks.value.filter((check) => !check.answer).length,
  toReview: checks.value.filter((check) => check.answer && !check.reviewedAt).length
}))

const groupsText = (groups = []) => groups
  .map((group) => `${groups.length > 1 ? `${group.name} ` : ''}${serialsText(group.serials)}`).join('、')

const searchText = (check) => [check.id, check.customerName, check.customerEmail, check.answerNote,
  ...(check.answerSerials || []).flatMap((group) => group.serials)].filter(Boolean).join(' ').toLowerCase()

const visibleChecks = computed(() => {
  const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return checks.value.filter((check) => inView(check, view.value) &&
    (!words.length || words.every((word) => searchText(check).includes(word))))
})
const shownChecks = computed(() => visibleChecks.value.slice(0, limit.value))

// the orders of the answered rows shown, to compare their numbers
watch(shownChecks, async (rows) => {
  const wanted = rows.filter((check) => check.answer === 'received' && !(check.id in orders))
  await Promise.all(wanted.map(async (check) => {
    orders[check.id] = undefined
    try {
      orders[check.id] = await fetchOrder(check.id)
    } catch (error) {
      console.error('Load order error:', error)
      delete orders[check.id]
    }
  }))
}, { immediate: true })

const answerLabel = (check) => RECEIPT_ANSWER_LABELS[check.answer] || (check.sentCount ? '未回覆' : '寄送中')
const answerClass = (check) => ({ received: 'answer-received', not_received: 'answer-not' }[check.answer] || 'answer-waiting')

function sentText(check) {
  if (check.sentCount) return `寄出 ${check.sentCount} 次・最近 ${formatDateTime(check.lastSentAt)}`
  if (['failed', 'uncertain', 'skipped'].includes(check.emailStatus)) return '寄送失敗，請看寄送紀錄'
  return '排入寄送佇列'
}

const sortedKey = (groups) => JSON.stringify(groups.map(({ stack, serials }) => [stack, [...serials].sort()]).sort())

// true / false once the order is read and both sides have numbers
function matches(check) {
  const order = orders[check.id]
  if (!order || !check.answerSerials?.length) return null
  const recorded = recordedSerials(order)
  if (!recorded.length) return null
  return sortedKey(recorded) === sortedKey(check.answerSerials)
}

const canApply = (check) => check.answer === 'received' && check.answerSerials?.length &&
  orders[check.id]?.delivered === true && matches(check) !== true

/* ---------- 處理 ---------- */

const busy = ref(new Set())
const setBusy = (id, on) => {
  const next = new Set(busy.value)
  if (on) next.add(id)
  else next.delete(id)
  busy.value = next
}

async function toggleReviewed(check) {
  setBusy(check.id, true)
  try {
    await markReceiptReviewed(check.id, !check.reviewedAt, { uid: auth.user.uid, name: auth.displayName })
    await load()
  } catch (error) {
    console.error('Mark reviewed error:', error)
    toast.error('儲存失敗，請重試')
  } finally {
    setBusy(check.id, false)
  }
}

// the buyer's numbers on the stacks they gave, what is recorded on the others
async function apply(check) {
  const order = orders[check.id]
  const recorded = recordedSerials(order)
  const given = new Map(check.answerSerials.map((group) => [group.stack, group.serials]))
  const next = [
    ...recorded.filter((group) => !given.has(group.stack)).map(({ stack, serials }) => ({ stack, serials })),
    ...check.answerSerials.map(({ stack, serials }) => ({ stack, serials }))
  ]
  const was = recordedSerialsText(order) || '沒有'
  if (!(await askConfirm({ message: `把訂單 ${check.id} 的票號改成購票人回報的 ${groupsText(check.answerSerials)}？\n目前登記：${was}`, confirmLabel: '改成回報的票號' }))) return
  setBusy(check.id, true)
  try {
    const result = await updateOrderSerials(check.id, next, recorded)
    orders[check.id] = { ...order, ticketSerials: result.ticketSerials }
    if (!check.reviewedAt) await markReceiptReviewed(check.id, true, { uid: auth.user.uid, name: auth.displayName })
    toast.show(result.serialDuplicates?.length ? '已套用；有票號也記在其他訂單，請到訂單頁看一下' : '已套用票號並標記已處理')
    await load()
  } catch (error) {
    console.error('Apply serials error:', error)
    toast.error(error?.message || '套用失敗，請重試')
    delete orders[check.id]
  } finally {
    setBusy(check.id, false)
  }
}

/* ---------- 照片 ---------- */

const thumbnailUrl = (photo) => `https://drive.google.com/thumbnail?id=${encodeURIComponent(photo.fileId)}&sz=w240`
const brokenThumbs = ref(new Set())
function markBroken(photo) {
  brokenThumbs.value = new Set([...brokenThumbs.value, photo.fileId])
}

onMounted(async () => {
  load()
  if (job.value?.jobId) poll()
  try {
    ticketTypes.value = await fetchTicketTypes()
  } catch (error) {
    console.error('Load ticket types error:', error)
    ticketTypesError.value = '票種載入失敗，暫時無法依票種篩選'
  }
})
onBeforeUnmount(() => {
  disposed = true
  clearTimeout(pollTimer)
})
</script>

<style scoped>
@import 'src/css/admin-buttons.scss';
@import 'src/css/adminpage.scss';
@import 'src/css/scalperpage.scss';
@import 'src/css/scalpertipadminpage.scss';
@import 'src/css/receiptadminpage.scss';
</style>
