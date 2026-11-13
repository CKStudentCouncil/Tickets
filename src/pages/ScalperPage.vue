<template>
  <div class="admin-page scalper-page">
    <div class="page-heading">
      <p class="eyebrow">後台管理</p>
      <h1>黃牛紀錄</h1>
      <p class="panel-copy heading-copy">
        記下疑似黃牛的訂單與紙本票號；只有舞會總副召與開發者看得到，紀錄不會更動訂單，要取消請到違規、取消與退款
      </p>
      <div class="heading-links">
        <router-link :to="{ name: 'admin' }" class="btn-outline">回後台管理</router-link>
        <router-link :to="{ name: 'admin-cancel' }" class="btn-outline">違規、取消與退款</router-link>
        <router-link :to="{ name: 'super-admin-scalper-tips' }" class="btn-outline">黃牛檢舉</router-link>
      </div>
    </div>

    <!-- ---------- 新增／編輯 ---------- -->
    <section ref="formPanel" class="panel first-panel" aria-labelledby="form-title">
      <div class="panel-head">
        <h2 id="form-title">{{ editingId ? '編輯紀錄' : '新增紀錄' }}</h2>
        <button v-if="editingId" type="button" class="btn-outline" :disabled="saving" @click="resetForm">取消編輯</button>
      </div>
      <p class="panel-copy">
        訂單編號與票號至少填一項；填好訂單編號會自動帶入買家與票號；票號可一次填多張，用空白或逗號分開，按「查詢」找出記著這些票號的訂單
      </p>

      <form class="report-form" novalidate @submit.prevent="save">
        <div class="lookup-row">
          <label class="field">
            <span>訂單編號</span>
            <input
              v-model="form.orderId"
              type="text"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
              :maxlength="SCALPER_LIMITS.orderId"
              placeholder="CKS202611050001"
              @input="onOrderIdInput"
            >
          </label>
          <button type="button" class="btn-outline lookup-btn" :disabled="lookupBusy || !form.orderId.trim()" @click="lookupOrder">
            查詢
          </button>
        </div>

        <div class="lookup-row">
          <label class="field">
            <span>紙本票號</span>
            <input
              v-model="form.serialsText"
              type="text"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
              placeholder="0124 0125 A-0031"
            >
          </label>
          <button type="button" class="btn-outline lookup-btn" :disabled="lookupBusy || !parsedSerials.serials.length" @click="lookupSerials">
            查詢
          </button>
        </div>
        <p v-if="parsedSerials.invalid.length" class="hint bad" role="alert">
          不是票號：{{ parsedSerials.invalid.join('、') }}
        </p>
        <p v-else-if="parsedSerials.serials.length" class="hint">
          共 {{ parsedSerials.serials.length }} 張：No. {{ serialsText(parsedSerials.serials) }}
        </p>

        <!-- ---------- 查詢結果 ---------- -->
        <div v-if="lookupBusy || lookupError || lookupDone" class="lookup-box" role="status">
          <p v-if="lookupBusy" class="empty">查詢中…</p>
          <p v-else-if="lookupError" class="error-line">{{ lookupError }}</p>
          <p v-else-if="!lookupResults.length" class="empty">{{ lookupEmptyText }}</p>
          <ul v-else class="row-list">
            <li v-for="order in lookupResults" :key="order.id" class="row">
              <div class="row-main">
                <p class="row-title">
                  <router-link class="mono" :to="{ name: 'admin-order-detail', params: { id: order.id } }" target="_blank">
                    {{ order.id }}
                  </router-link>
                  <span>{{ order.customerName || '—' }}</span>
                  <span v-if="order.cancelled" class="tag">已取消</span>
                </p>
                <p class="row-meta">{{ buyerLine(order) }}</p>
                <p class="row-meta">{{ itemsLine(order) }}・{{ order.paid ? '已付款' : '未付款' }}・{{ order.delivered ? '已領票' : '未領票' }}</p>
                <p v-if="recordedSerialsText(order)" class="row-meta">票號 No. {{ recordedSerialsText(order) }}</p>
                <p v-else class="row-meta">未記票號</p>
                <p v-if="reportsOfOrder(order.id).length" class="row-meta warn">已有 {{ reportsOfOrder(order.id).length }} 筆紀錄</p>
              </div>
              <div class="row-side">
                <button v-if="form.orderId !== order.id" type="button" class="btn-outline row-action" @click="useOrder(order)">
                  帶入這筆訂單
                </button>
                <button v-if="missingSerials(order).length" type="button" class="btn-outline row-action" @click="addSerials(missingSerials(order))">
                  加入它的票號
                </button>
              </div>
            </li>
          </ul>
        </div>

        <div class="form-grid">
          <label class="field">
            <span>買家姓名</span>
            <input v-model="form.customerName" type="text" autocomplete="off" :maxlength="SCALPER_LIMITS.customerName">
          </label>
          <label class="field">
            <span>買家 Email</span>
            <input v-model="form.customerEmail" type="email" autocomplete="off" :maxlength="SCALPER_LIMITS.customerEmail">
          </label>
          <label class="field">
            <span>狀態</span>
            <select v-model="form.status">
              <option v-for="(label, key) in SCALPER_STATUSES" :key="key" :value="key">{{ label }}</option>
            </select>
          </label>
          <label class="field">
            <span>在哪裡發現</span>
            <input
              v-model="form.source"
              type="text"
              autocomplete="off"
              :maxlength="SCALPER_LIMITS.source"
              placeholder="平台或貼文連結，例如 Dcard、IG、旋轉拍賣"
            >
          </label>
        </div>

        <label class="field note-field">
          <span>備註</span>
          <textarea
            v-model="form.note"
            rows="3"
            :maxlength="SCALPER_LIMITS.note"
            placeholder="售價、賣家帳號、和誰確認過…"
          />
        </label>

        <p v-if="formError" class="error-line" role="alert">{{ formError }}</p>
        <div class="form-actions">
          <button type="submit" class="btn" :disabled="saving">{{ saving ? '儲存中…' : editingId ? '儲存變更' : '新增紀錄' }}</button>
          <button v-if="!editingId && formTouched" type="button" class="btn-outline" :disabled="saving" @click="resetForm">清除</button>
        </div>
      </form>
    </section>

    <!-- ---------- 紀錄 ---------- -->
    <section class="panel" aria-labelledby="list-title">
      <div class="panel-head">
        <h2 id="list-title">紀錄</h2>
        <button type="button" class="btn-outline" :disabled="loading" @click="load">{{ loading ? '載入中…' : '重新整理' }}</button>
      </div>

      <div class="stats-row">
        <div v-for="(label, key) in SCALPER_STATUSES" :key="key" class="stat">
          {{ label }}<span class="num">{{ statusCounts[key] }} 筆</span>
        </div>
      </div>

      <!-- ---------- 黃牛票通知 ---------- -->
      <div v-if="statusCounts.confirmed" class="notice-bar">
        <div>
          <p class="notice-title">黃牛票通知</p>
          <p class="panel-copy">
            寄信告訴「確認黃牛」紀錄上的訂購人（加價轉售的人）：本會已查到轉售，依銷售條款可拒絕入場且不退款；不會寄給向黃牛買票的人，同一筆訂單只寄一封
          </p>
          <p class="row-meta">{{ noticeSummary }}</p>
        </div>
        <button type="button" class="btn" :disabled="loading || !pendingNotices.length" @click="openNotice(pendingNotices)">
          {{ pendingNotices.length ? `寄給尚未通知的 ${pendingNotices.length} 位` : '都已通知' }}
        </button>
      </div>

      <div class="filter-block">
        <label for="status-filter">狀態：</label>
        <select id="status-filter" v-model="statusFilter">
          <option value="all">全部</option>
          <option v-for="(label, key) in SCALPER_STATUSES" :key="key" :value="key">{{ label }}</option>
        </select>
      </div>
      <div class="filter-block">
        <label for="report-search">搜尋：</label>
        <input id="report-search" v-model="search" type="search" placeholder="訂單編號、票號、姓名、Email、備註" autocomplete="off">
      </div>

      <p v-if="loadError" class="error-line" role="alert">
        {{ loadError }} <button type="button" class="btn-outline row-action" @click="load">重試</button>
      </p>
      <p v-else-if="loading && !reports.length" class="empty" role="status">載入中…</p>
      <p v-else-if="!visibleReports.length" class="empty">{{ reports.length ? '沒有符合條件的紀錄' : '還沒有紀錄' }}</p>

      <ul v-if="visibleReports.length" class="row-list">
        <li v-for="report in visibleReports" :key="report.id" class="row" :class="{ editing: report.id === editingId }">
          <div class="row-main">
            <p class="row-title">
              <span class="status-tag" :class="report.status">{{ SCALPER_STATUSES[report.status] || '—' }}</span>
              <router-link
                v-if="report.orderId"
                class="mono"
                :to="{ name: 'admin-order-detail', params: { id: report.orderId } }"
                target="_blank"
              >
                {{ report.orderId }}
              </router-link>
              <span>{{ report.customerName || (report.orderId ? '—' : '未連結訂單') }}</span>
            </p>
            <p v-if="report.serials?.length" class="row-reason">票號 No. {{ serialsText(report.serials) }}</p>
            <p v-if="report.note" class="row-reason note">{{ report.note }}</p>
            <p v-if="report.source" class="row-meta">
              發現於
              <a v-if="isLink(report.source)" :href="report.source" target="_blank" rel="noopener noreferrer">{{ report.source }}</a>
              <template v-else>{{ report.source }}</template>
            </p>
            <p v-if="report.customerEmail" class="row-meta">{{ report.customerEmail }}</p>
            <p v-if="relatedCount(report)" class="row-meta warn">
              另有 {{ relatedCount(report) }} 筆紀錄是同一個買家、訂單或票號
            </p>
            <p v-if="noticeState(report)" class="row-meta notice-line" :class="noticeClass(report)">
              {{ noticeState(report).text }}
            </p>
            <p v-else-if="report.status === 'confirmed' && !noticeAddress(report)" class="row-meta">
              沒有買家 Email，無法寄送黃牛票通知
            </p>
          </div>
          <div class="row-side">
            <p class="row-meta">{{ report.createdByName || '—' }}・{{ formatDateTime(report.createdAt) }}</p>
            <p v-if="wasEdited(report)" class="row-meta">{{ report.updatedByName || '—' }} 改於 {{ formatDateTime(report.updatedAt) }}</p>
            <div class="row-buttons">
              <button
                v-if="canNotify(report)"
                type="button"
                class="btn-outline row-action"
                :disabled="deleting.has(report.id) || !!noticeState(report)?.inFlight"
                @click="openNotice([report])"
              >
                {{ noticeState(report)?.inFlight ? '通知寄送中' : wasNotified(report) ? '再寄通知' : '寄送通知' }}
              </button>
              <button type="button" class="btn-outline row-action" :disabled="saving || deleting.has(report.id)" @click="edit(report)">編輯</button>
              <button
                type="button"
                class="btn-outline row-action danger"
                :disabled="deleting.has(report.id)"
                @click="remove(report)"
              >
                刪除
              </button>
            </div>
          </div>
        </li>
      </ul>
    </section>

    <ScalperNoticeDialog v-model="noticeOpen" :reports="noticeReports" @sent="onNoticeSent" />
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRoute } from 'vue-router'
import { fetchCancelledOrder, fetchOrder } from 'src/services/orderService'
import { fetchScalperTip } from 'src/services/scalperTipService'
import {
  SCALPER_LIMITS,
  SCALPER_STATUSES,
  createScalperReport,
  deleteScalperReport,
  fetchScalperReports,
  findOrdersBySerials,
  updateScalperReport
} from 'src/services/scalperService'
import { useAuthStore } from 'src/stores/auth'
import { useToastStore } from 'src/stores/toast'
import { formatDateTime, parseDate } from 'src/utils/datetime'
import { parseSerialList, recordedSerials, recordedSerialsText, serialsText } from 'src/utils/ticketSerials'
import { ORDER_ID_PATTERN } from 'src/utils/ticketQr'
import { cleanOrderId, recordDraft } from 'src/utils/scalperTips'
import { canNotify, noticeAddress, noticeCounts, noticeState, noticeTargets, wasNotified } from 'src/utils/scalperNotices'
import ScalperNoticeDialog from 'src/components/admin/ScalperNoticeDialog.vue'

const auth = useAuthStore()
const toast = useToastStore()
const route = useRoute()

const actor = () => ({ uid: auth.user?.uid, name: auth.displayName })

function buyerLine(order) {
  const school = [order.school, order.class, order.number && `${order.number} 號`].filter(Boolean).join(' ')
  return [school, order.customerPhone, order.customerEmail].filter(Boolean).join('・') || '—'
}

const itemsLine = (order) =>
  (Array.isArray(order.items) ? order.items : []).map((item) => `${item.name} × ${item.quantity}`).join('、') || '—'

const orderSerials = (order) => [...new Set(recordedSerials(order).flatMap((group) => group.serials))]

const isLink = (value) => /^https?:\/\/\S+$/i.test(value || '')

/* ---------- 紀錄 ---------- */

const reports = ref([])
const loading = ref(false)
const loadError = ref('')

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    reports.value = await fetchScalperReports()
  } catch (error) {
    loadError.value = error?.code === 'permission-denied' ? '沒有權限讀取黃牛紀錄' : '紀錄載入失敗，請檢查網路後重試'
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  load()
  // 記入黃牛紀錄 on 黃牛檢舉 opens this page with ?tip=
  if (route.query.tip) startFromTip(String(route.query.tip))
})

const statusFilter = ref('all')
const search = ref('')

const statusCounts = computed(() => {
  const counts = Object.fromEntries(Object.keys(SCALPER_STATUSES).map((key) => [key, 0]))
  for (const report of reports.value) if (report.status in counts) counts[report.status] += 1
  return counts
})

const searchText = (report) =>
  [report.orderId, ...(report.serials || []), report.customerName, report.customerEmail, report.source, report.note]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()

const visibleReports = computed(() => {
  const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return reports.value.filter((report) => {
    if (statusFilter.value !== 'all' && report.status !== statusFilter.value) return false
    if (!words.length) return true
    const text = searchText(report)
    return words.every((word) => text.includes(word))
  })
})

const reportsOfOrder = (orderId) => reports.value.filter((report) => report.orderId && report.orderId === orderId)

// other notes on the same buyer, order or a ticket number: one person
// selling several tickets shows up this way
function relatedCount(report) {
  const serials = new Set(report.serials || [])
  return reports.value.filter(
    (other) =>
      other.id !== report.id &&
      ((report.orderId && other.orderId === report.orderId) ||
        (report.customerEmail && other.customerEmail === report.customerEmail) ||
        (other.serials || []).some((serial) => serials.has(serial)))
  ).length
}

const wasEdited = (report) => {
  const created = parseDate(report.createdAt)?.getTime() || 0
  const updated = parseDate(report.updatedAt)?.getTime() || 0
  return updated - created > 1000
}

/* ---------- 黃牛票通知 (ScalperNoticeDialog) ---------- */

// 確認黃牛 records whose buyer has not been told, oldest first: the order
// they were found in
const pendingNotices = computed(() => noticeTargets([...reports.value].reverse()))

const noticeSummary = computed(() => {
  const counts = noticeCounts(reports.value)
  return [
    counts.sent && `已寄出 ${counts.sent} 筆`,
    counts.inFlight && `寄送中 ${counts.inFlight} 筆`,
    counts.uncertain && `結果待查 ${counts.uncertain} 筆`,
    counts.waiting && `尚未寄送 ${counts.waiting} 筆`,
    counts.sameSale && `與其他紀錄同一筆訂單、不另寄 ${counts.sameSale} 筆`,
    counts.noEmail && `沒有 Email ${counts.noEmail} 筆`
  ].filter(Boolean).join('・')
})

function noticeClass(report) {
  const status = noticeState(report)?.status
  if (status === 'failed' || status === 'uncertain') return 'bad'
  return status === 'accepted' ? '' : 'warn'
}

const noticeOpen = ref(false)
const noticeReports = ref([])

function openNotice(list) {
  if (!list.length) return
  noticeReports.value = list
  noticeOpen.value = true
}

// queued: the rows say so now; the mail worker's 已寄出 shows on 重新整理
function onNoticeSent(sent) {
  const now = new Date()
  for (const { report, result } of sent) {
    const row = reports.value.find((item) => item.id === report.id)
    if (!row) continue
    Object.assign(row, {
      noticeJobId: result.jobId,
      noticeStatus: result.noticeStatus || 'queued',
      noticeTo: result.to,
      noticeRequestedAt: now,
      noticeByName: auth.displayName,
      noticeError: ''
    })
  }
}

/* ---------- form ---------- */

const emptyForm = () => ({
  orderId: '',
  serialsText: '',
  customerName: '',
  customerEmail: '',
  source: '',
  note: '',
  status: 'suspected'
})

const form = reactive(emptyForm())
const editingId = ref('')
const saving = ref(false)
const formError = ref('')
const formPanel = ref(null)

const formTouched = computed(() => JSON.stringify(form) !== JSON.stringify(emptyForm()))

// what was typed in 紙本票號, as numbers and the pieces that are not one
const parsedSerials = computed(() => parseSerialList(form.serialsText))

function addSerials(list) {
  const merged = [...new Set([...parsedSerials.value.serials, ...list])]
  form.serialsText = merged.join(' ')
}

// the order's ticket numbers not yet in 紙本票號
const missingSerials = (order) => {
  const typed = new Set(parsedSerials.value.serials)
  return orderSerials(order).filter((serial) => !typed.has(serial))
}

// 紙本票號 as useOrder last filled it in: linking another order replaces
// those numbers, never ones typed there
let filledSerialsText = ''

function useOrder(order) {
  form.orderId = order.id
  form.customerName = order.customerName || ''
  form.customerEmail = order.customerEmail || ''
  if (!parsedSerials.value.serials.length || form.serialsText === filledSerialsText) {
    form.serialsText = orderSerials(order).join(' ')
    filledSerialsText = form.serialsText
  }
}

function resetForm() {
  Object.assign(form, emptyForm())
  editingId.value = ''
  formError.value = ''
  filledSerialsText = ''
  clearTimeout(autoLookupTimer)
  clearLookup()
}

async function edit(report) {
  Object.assign(form, {
    orderId: report.orderId || '',
    serialsText: (report.serials || []).join(' '),
    customerName: report.customerName || '',
    customerEmail: report.customerEmail || '',
    source: report.source || '',
    note: report.note || '',
    status: report.status in SCALPER_STATUSES ? report.status : 'suspected'
  })
  editingId.value = report.id
  formError.value = ''
  filledSerialsText = ''
  clearTimeout(autoLookupTimer)
  clearLookup()
  await nextTick()
  formPanel.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

async function save() {
  formError.value = ''
  const { serials, invalid } = parsedSerials.value
  if (invalid.length) {
    formError.value = `請修正票號：${invalid.join('、')}`
    return
  }
  if (serials.length > SCALPER_LIMITS.serials) {
    formError.value = `一筆紀錄最多 ${SCALPER_LIMITS.serials} 個票號`
    return
  }
  if (!form.orderId.trim() && !serials.length) {
    formError.value = '請填訂單編號或票號'
    return
  }
  if (!auth.user?.uid) {
    formError.value = '登入狀態已失效，請重新登入'
    return
  }

  saving.value = true
  try {
    const report = { ...form, serials }
    if (editingId.value) {
      await updateScalperReport(editingId.value, report, actor())
      toast.show('紀錄已更新')
    } else {
      await createScalperReport(report, actor())
      toast.show('已新增紀錄')
    }
    resetForm()
    await load()
  } catch (error) {
    formError.value = error?.code === 'permission-denied' ? '沒有權限，或資料格式不符，請重新整理後再試' : '儲存失敗，請檢查網路後重試'
  } finally {
    saving.value = false
  }
}

const deleting = ref(new Set())

async function remove(report) {
  const what = [report.orderId, report.customerName, report.serials?.length && `票號 ${serialsText(report.serials)}`]
    .filter(Boolean)
    .join('・')
  if (!window.confirm(`確定要刪除這筆黃牛紀錄嗎？\n${what}`)) return

  deleting.value = new Set([...deleting.value, report.id])
  try {
    await deleteScalperReport(report.id)
    reports.value = reports.value.filter((item) => item.id !== report.id)
    if (editingId.value === report.id) resetForm()
    toast.show('紀錄已刪除')
  } catch {
    toast.show('刪除失敗，請重試')
  } finally {
    const next = new Set(deleting.value)
    next.delete(report.id)
    deleting.value = next
  }
}

/* ---------- 查詢 ---------- */

const lookupBusy = ref(false)
const lookupError = ref('')
const lookupDone = ref(false)
const lookupResults = ref([])
const lookupEmptyText = ref('')

function clearLookup() {
  lookupDone.value = false
  lookupError.value = ''
  lookupResults.value = []
}

// only the latest lookup shows: an earlier one still on its way when the
// order number is typed on or 查詢 is pressed again is dropped
let lookupSeq = 0

// the orders found, or null when the lookup failed or a newer one started
async function runLookup(find, emptyText) {
  const seq = ++lookupSeq
  lookupBusy.value = true
  clearLookup()
  try {
    const results = await find()
    if (seq !== lookupSeq) return null
    lookupResults.value = results
    lookupEmptyText.value = emptyText
    lookupDone.value = true
    return results
  } catch {
    if (seq === lookupSeq) lookupError.value = '查詢失敗，請檢查網路後重試'
    return null
  } finally {
    if (seq === lookupSeq) lookupBusy.value = false
  }
}

// The order typed in 訂單編號, its buyer and ticket numbers filled in when
// it is found and the box still holds it
async function lookupOrder() {
  clearTimeout(autoLookupTimer)
  const id = cleanOrderId(form.orderId)
  const results = await runLookup(async () => {
    const order = await fetchOrder(id)
    if (order) return [order]
    const cancelled = await fetchCancelledOrder(id)
    return cancelled ? [{ ...cancelled, cancelled: true }] : []
  }, `找不到訂單 ${id}；可能打錯或已被清除，紀錄仍可照填`)
  if (results?.length === 1 && cleanOrderId(form.orderId) === id) useOrder(results[0])
}

// A whole order number typed or pasted is looked up without pressing 查詢,
// once typing pauses (a new-style number's first four suffix characters can
// read as an old-style one)
let autoLookupTimer = 0

function onOrderIdInput() {
  clearTimeout(autoLookupTimer)
  if (ORDER_ID_PATTERN.test(cleanOrderId(form.orderId))) autoLookupTimer = setTimeout(lookupOrder, 400)
}

onBeforeUnmount(() => clearTimeout(autoLookupTimer))

function lookupSerials() {
  const { serials } = parsedSerials.value
  return runLookup(
    () => findOrdersBySerials(serials),
    `沒有訂單記著 No. ${serialsText(serials)}；可能領票時沒記票號，紀錄仍可照填`
  )
}

/* ---------- 從黃牛檢舉帶入 ---------- */

// A new record from a tip sent on /report (src/utils/scalperTips.js
// recordDraft), with its order or ticket numbers looked up at once
async function startFromTip(id) {
  let tip
  try {
    tip = await fetchScalperTip(id)
  } catch {
    toast.show('檢舉載入失敗，請重新整理')
    return
  }
  if (!tip) {
    toast.show('找不到這筆檢舉，可能已被刪除')
    return
  }

  const draft = recordDraft(tip, SCALPER_LIMITS)
  resetForm()
  Object.assign(form, { orderId: draft.orderId, serialsText: draft.serials.join(' '), source: draft.source, note: draft.note })
  if (draft.orderId) {
    toast.show('已帶入檢舉內容')
    await lookupOrder()
  } else if (draft.serials.length) {
    toast.show('已帶入檢舉內容')
    await lookupSerials()
  } else {
    toast.show('已帶入檢舉內容；檢舉沒有訂單編號或票號，請先找到訂單再新增')
  }
}
</script>

<style scoped>
@import 'src/css/admin-buttons.scss';
@import 'src/css/adminpage.scss';
@import 'src/css/scalperpage.scss';
</style>
