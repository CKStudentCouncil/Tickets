<template>
  <div class="admin-page cancel-page">
    <div class="page-heading">
      <p class="eyebrow">後台管理</p>
      <h1>取消與退款</h1>
      <p class="panel-copy heading-copy">
        取消的訂單會移到這裡，留下取消原因、經手人與退款；票券與每人購買額度退回，訂單不再列入後台總覽、銷售報表與通知
      </p>
      <router-link :to="{ name: 'admin' }" class="btn-outline back-link">回後台管理</router-link>
    </div>

    <!-- ---------- 逾期處理與搜尋 ---------- -->
    <section class="panel first-panel" aria-labelledby="overdue-title">
      <h2 id="overdue-title">找出要取消的訂單</h2>
      <p class="panel-copy">
        依銷售條款，寄過繳費通知仍未付款（第三條）、或寄過 {{ PICKUP_NOTICES_TO_CANCEL }} 次領票通知仍未領票（第四條）的訂單可以取消；通知次數只計郵件服務已接受的繳費、領票與繳費暨取票通知；填錯姓名或資料的訂單用「搜尋訂單」找出來
      </p>

      <div class="tabs" role="tablist" aria-label="找訂單的方式">
        <button
          v-for="(label, key) in TABS"
          :key="key"
          type="button"
          role="tab"
          :class="{ active: kind === key }"
          :aria-selected="kind === key"
          @click="setKind(key)"
        >
          {{ label }}<span v-if="allOrders && key in OVERDUE_KINDS" class="num tab-count">{{ overdueOf(key).length }}</span>
        </button>
      </div>

      <div v-if="isSearch" class="filter-block order-search">
        <label for="order-search">搜尋：</label>
        <input
          id="order-search"
          v-model="orderSearch"
          type="search"
          placeholder="姓名、電話、Email、學校班級、訂單編號"
          autocomplete="off"
          enterkeyhint="search"
          @keydown.esc="orderSearch = ''"
        >
      </div>

      <div class="toolbar">
        <button type="button" class="btn-outline" :disabled="loadingOrders" @click="loadOrders">
          {{ loadingOrders ? '載入中…' : allOrders ? '重新整理' : '載入訂單' }}
        </button>
        <button v-if="selectable.length" type="button" class="btn-outline" @click="toggleAllListed">
          {{ allListedSelected ? '全部不選' : `全選（${selectable.length}）` }}
        </button>
        <span v-if="ordersLoadedAt" class="toolbar-meta">
          {{ formatDateTime(ordersLoadedAt) }} 載入・共 <span class="num">{{ allOrders.length }}</span> 筆訂單
          <template v-if="isSearch && searchMatches.length">・找到 <span class="num">{{ searchMatches.length }}</span> 筆</template>
        </span>
      </div>

      <p v-if="ordersError" class="error-line" role="alert">{{ ordersError }}</p>
      <template v-else-if="isSearch">
        <p v-if="!allOrders && !loadingOrders" class="empty">按「載入訂單」或直接輸入關鍵字開始搜尋（會讀取全部訂單一次）</p>
        <p v-else-if="allOrders && !orderSearch.trim()" class="empty">
          輸入姓名、電話、Email 等找出訂單；可用「欄位:值」只找一個欄位，例如 姓名:王 或 班級:205
        </p>
        <p v-else-if="allOrders && !searchMatches.length" class="empty">找不到符合的訂單；已取消的訂單在下方「已取消訂單」</p>
      </template>
      <template v-else>
        <p v-if="!allOrders && !loadingOrders" class="empty">按「載入訂單」找出{{ OVERDUE_KINDS[kind] }}的訂單（會讀取全部訂單一次）</p>
        <p v-else-if="allOrders && !overdue.length" class="empty">目前沒有{{ OVERDUE_KINDS[kind] }}的訂單</p>
      </template>

      <ul v-if="listed.length" class="row-list">
        <li
          v-for="order in listed"
          :key="order.id"
          class="row"
          :class="{ selectable: !cancelBlockOf(order), selected: selectedIds.has(order.id) }"
          @click="rowClick($event, order)"
        >
          <label v-if="!cancelBlockOf(order)" class="row-check">
            <input type="checkbox" :checked="selectedIds.has(order.id)" @change="toggleSelected(order.id)">
            <span class="sr-only">選取 {{ order.id }}</span>
          </label>
          <span v-else class="row-check" aria-hidden="true"></span>
          <div class="row-main">
            <p class="row-title">
              <router-link class="mono" :to="{ name: 'admin-order-detail', params: { id: order.id } }">
                <SearchMark :text="order.id" :query="markQuery" />
              </router-link>
              <SearchMark :text="order.customerName || '—'" :query="markQuery" />
            </p>
            <p class="row-meta"><SearchMark :text="buyerLine(order)" :query="markQuery" /></p>
            <p v-if="isSearch && order.createdAt" class="row-meta">{{ formatDateTime(order.createdAt) }} 下單</p>
          </div>
          <div class="row-side">
            <p class="num">NT$ {{ Number(order.finalTotal || 0).toLocaleString() }}・{{ order.paid ? '已付款' : '未付款' }}</p>
            <p v-if="cancelBlockOf(order)" class="row-meta">{{ cancelBlockOf(order) }}</p>
            <template v-else>
              <p class="row-meta">
                繳費通知 {{ noticeCountsOf(order).payment }} 次・領票通知 {{ noticeCountsOf(order).pickup }} 次
              </p>
              <p v-if="!isSearch && lastNotice(order)" class="row-meta">最後通知 {{ formatDateTime(lastNotice(order)) }}</p>
            </template>
          </div>
        </li>
      </ul>
      <p v-if="isSearch && searchMatches.length > SEARCH_LIMIT" class="empty">
        只列出最新的 {{ SEARCH_LIMIT }} 筆；請輸入更完整的關鍵字
      </p>

      <div v-if="selectedOrders.length" class="selection-bar" role="region" aria-label="已選取的訂單">
        <span>
          已選 <strong class="num">{{ selectedOrders.length }}</strong> 筆・NT$ <span class="num">{{ sumOf(selectedOrders).toLocaleString() }}</span>
          <template v-if="selectedPaid.length">・已付款 <span class="num">{{ selectedPaid.length }}</span> 筆</template>
        </span>
        <button type="button" class="btn-outline danger" @click="openCancel(selectedOrders)">取消所選訂單</button>
        <button type="button" class="btn-outline" @click="selectedIds = new Set()">清除選取</button>
      </div>
    </section>

    <!-- ---------- 已取消訂單與退款 ---------- -->
    <section class="panel" aria-labelledby="cancelled-title">
      <div class="panel-head">
        <h2 id="cancelled-title">{{ PARTY_YEAR }} 已取消訂單</h2>
        <button type="button" class="btn-outline" :disabled="loadingCancelled" @click="loadCancelled">
          {{ loadingCancelled ? '載入中…' : '重新整理' }}
        </button>
      </div>

      <div class="stats-row">
        <div class="stat">取消訂單<span class="num">{{ summary.count }} 筆</span></div>
        <div class="stat">待退款<span class="num">NT$ {{ summary.pending.toLocaleString() }}</span></div>
        <div class="stat">已退款<span class="num">NT$ {{ summary.refunded.toLocaleString() }}</span></div>
        <div class="stat">未退還款項<span class="num">NT$ {{ summary.retained.toLocaleString() }}</span></div>
      </div>
      <p class="panel-copy">未退還款項是已付款、取消時決定不退或部分退的金額，列入報帳管理的收支表</p>

      <div class="filter-block">
        <label for="refund-filter">退款狀態：</label>
        <select id="refund-filter" v-model="refundFilter">
          <option value="all">全部</option>
          <option v-for="(label, key) in REFUND_STATUS_LABELS" :key="key" :value="key">{{ label }}</option>
        </select>
      </div>
      <div class="filter-block">
        <label for="cancelled-search">搜尋：</label>
        <input id="cancelled-search" v-model="search" type="search" placeholder="訂單編號、姓名、Email、電話" autocomplete="off">
      </div>

      <p v-if="cancelledError" class="error-line" role="alert">
        {{ cancelledError }} <button type="button" class="btn-outline row-action" @click="loadCancelled">重試</button>
      </p>
      <p v-else-if="loadingCancelled && !cancelled.length" class="empty" role="status">載入中…</p>
      <p v-else-if="!visibleCancelled.length" class="empty">{{ cancelled.length ? '沒有符合條件的訂單' : '還沒有取消的訂單' }}</p>

      <ul v-if="visibleCancelled.length" class="row-list">
        <li v-for="order in visibleCancelled" :key="order.id" class="row">
          <div class="row-main">
            <p class="row-title">
              <router-link class="mono" :to="{ name: 'admin-order-detail', params: { id: order.id } }">{{ order.id }}</router-link>
              <span>{{ order.customerName || '—' }}</span>
            </p>
            <p class="row-reason">
              {{ CANCEL_REASONS[order.cancelReason] || '—' }}<template v-if="order.cancelNote">：{{ order.cancelNote }}</template>
            </p>
            <p class="row-meta">
              {{ formatDateTime(order.cancelledAt) }}・{{ order.cancelledByName || '—' }} 取消
              <template v-if="order.cancelEmailStatus">・取消通知{{ CANCEL_EMAIL_LABELS[order.cancelEmailStatus] || order.cancelEmailStatus }}</template>
            </p>
            <p class="row-meta">{{ buyerLine(order) }}</p>
          </div>
          <div class="row-side">
            <p class="num">NT$ {{ Number(order.finalTotal || 0).toLocaleString() }}・{{ order.paid ? '已付款' : '未付款' }}</p>
            <p v-if="order.paid">
              <span class="refund-tag" :class="order.refundStatus">
                {{ REFUND_STATUS_LABELS[order.refundStatus] || '—' }}<template v-if="order.refundAmount"> NT$ {{ Number(order.refundAmount).toLocaleString() }}</template>
              </span>
            </p>
            <p v-if="order.refundStatus === 'done'" class="row-meta">
              {{ order.refundedByName || '—' }}・{{ formatDateTime(order.refundedAt) }}
            </p>
            <button
              v-if="order.refundStatus === 'pending'"
              type="button"
              class="btn-outline row-action"
              :disabled="refundBusy.has(order.id)"
              @click="setRefunded(order, true)"
            >
              標記已退款
            </button>
            <button
              v-if="order.refundStatus === 'done'"
              type="button"
              class="btn-outline row-action"
              :disabled="refundBusy.has(order.id)"
              @click="setRefunded(order, false)"
            >
              改回待退款
            </button>
            <button
              v-if="canSendCancelNotice(order)"
              type="button"
              class="btn-outline row-action"
              :disabled="noticeBusy.has(order.id)"
              @click="sendCancelNotice(order)"
            >
              {{ noticeBusy.has(order.id) ? '寄送中…' : order.cancelEmailStatus === 'skipped' ? '寄送取消通知' : '補寄取消通知' }}
            </button>
          </div>
        </li>
      </ul>
    </section>

    <CancelOrderDialog v-model="cancelOpen" :orders="cancelTargets" :default-reason="isSearch ? '' : kind" @cancelled="onCancelled" />
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import CancelOrderDialog from 'src/components/CancelOrderDialog.vue'
import SearchMark from 'src/components/admin/SearchMark.vue'
import { CANCEL_EMAIL_LABELS, CANCEL_REASONS, PICKUP_NOTICES_TO_CANCEL, REFUND_STATUS_LABELS } from 'src/data/cancellations'
import { PARTY_YEAR } from 'src/services/partySurveyService'
import {
  createRequestId, fetchAllOrders, fetchCancelledOrders, resendCancellationNotice, updateRefundStatus
} from 'src/services/orderService'
import { useToastStore } from 'src/stores/toast'
import { cancelBlockOf, lastNoticeAt, noticeCountsOf, overdueOrders, summarizeCancellations } from 'src/utils/cancellations'
import { formatDateTime, parseDate } from 'src/utils/datetime'
import { createOrderMatcher } from 'src/utils/orderSearch'

const toast = useToastStore()

const OVERDUE_KINDS = { unpaid: '逾期未繳費', uncollected: '逾期未領票' }
const TABS = { ...OVERDUE_KINDS, search: '搜尋訂單' }
const SEARCH_LIMIT = 50

const sumOf = (list) => list.reduce((total, order) => total + (Number(order.finalTotal) || 0), 0)

function buyerLine(order) {
  const school = [order.school, order.class, order.number && `${order.number} 號`].filter(Boolean).join(' ')
  return [school, order.customerPhone, order.customerEmail].filter(Boolean).join('・') || '—'
}

/* ---------- 逾期處理與搜尋: every order, read once on request ---------- */

const kind = ref('uncollected')
const allOrders = ref(null)
const loadingOrders = ref(false)
const ordersError = ref('')
const ordersLoadedAt = ref(null)
const selectedIds = ref(new Set())

const overdueOf = (key) => (allOrders.value ? overdueOrders(allOrders.value, key) : [])
const overdue = computed(() => (kind.value in OVERDUE_KINDS ? overdueOf(kind.value) : []))
const lastNotice = (order) => lastNoticeAt(order, kind.value === 'unpaid' ? 'payment' : 'pickup')

// 搜尋訂單: any order, e.g. one bought under a mistyped name, newest first;
// orders that cannot be cancelled are listed with the reason
const isSearch = computed(() => kind.value === 'search')
const orderSearch = ref('')
const markQuery = computed(() => (isSearch.value ? orderSearch.value : ''))
const createdAtOf = (order) => parseDate(order.createdAt)?.getTime() || 0
const searchMatches = computed(() => {
  if (!allOrders.value || !orderSearch.value.trim()) return []
  const matches = createOrderMatcher(orderSearch.value)
  return allOrders.value.filter(matches).sort((a, b) => createdAtOf(b) - createdAtOf(a) || a.id.localeCompare(b.id))
})

const listed = computed(() => (isSearch.value ? searchMatches.value.slice(0, SEARCH_LIMIT) : overdue.value))
const selectable = computed(() => listed.value.filter((order) => !cancelBlockOf(order)))
// a search keeps what was picked while the words change
const selectedOrders = computed(() => {
  const pool = isSearch.value ? (allOrders.value || []).filter((order) => !cancelBlockOf(order)) : overdue.value
  return pool.filter((order) => selectedIds.value.has(order.id))
})
const selectedPaid = computed(() => selectedOrders.value.filter((order) => order.paid === true))
const allListedSelected = computed(() =>
  selectable.value.length > 0 && selectable.value.every((order) => selectedIds.value.has(order.id)))

// typing a search reads the orders when they are not in yet
watch(orderSearch, (text) => {
  if (text.trim() && !allOrders.value && !ordersError.value) loadOrders()
})

function setKind(key) {
  if (kind.value === key) return
  kind.value = key
  selectedIds.value = new Set()
  if (key === 'search') nextTick(() => document.getElementById('order-search')?.focus())
}

function toggleSelected(orderId) {
  const next = new Set(selectedIds.value)
  if (next.has(orderId)) next.delete(orderId)
  else next.add(orderId)
  selectedIds.value = next
}

// a tap anywhere on the row but its link or checkbox picks the order
function rowClick(event, order) {
  if (cancelBlockOf(order) || event.target.closest('a, button, input, label')) return
  toggleSelected(order.id)
}

function toggleAllListed() {
  const next = new Set(selectedIds.value)
  const all = allListedSelected.value
  for (const order of selectable.value) {
    if (all) next.delete(order.id)
    else next.add(order.id)
  }
  selectedIds.value = next
}

async function loadOrders() {
  if (loadingOrders.value) return
  loadingOrders.value = true
  ordersError.value = ''
  try {
    allOrders.value = await fetchAllOrders()
    ordersLoadedAt.value = new Date()
    const ids = new Set(allOrders.value.map((order) => order.id))
    selectedIds.value = new Set([...selectedIds.value].filter((id) => ids.has(id)))
  } catch (error) {
    console.error(error)
    ordersError.value = '訂單載入失敗，請重試'
  } finally {
    loadingOrders.value = false
  }
}

/* ---------- 取消 ---------- */

const cancelOpen = ref(false)
const cancelTargets = ref([])

function openCancel(orders) {
  cancelTargets.value = [...orders]
  cancelOpen.value = true
}

function onCancelled({ orderIds, refundAmount }) {
  const gone = new Set(orderIds)
  if (allOrders.value) allOrders.value = allOrders.value.filter((order) => !gone.has(order.id))
  selectedIds.value = new Set([...selectedIds.value].filter((id) => !gone.has(id)))
  const what = orderIds.length > 1 ? `已取消 ${orderIds.length} 筆訂單` : '已取消訂單'
  toast.show(refundAmount ? `${what}，待退款 NT$ ${refundAmount.toLocaleString()}` : what)
  loadCancelled()
}

/* ---------- 已取消訂單與退款 ---------- */

const cancelled = ref([])
const loadingCancelled = ref(false)
const cancelledError = ref('')
const refundFilter = ref('all')
const search = ref('')
const refundBusy = reactive(new Set())

const summary = computed(() => summarizeCancellations(cancelled.value))

const visibleCancelled = computed(() => {
  const q = search.value.normalize('NFKC').trim().toLowerCase()
  return cancelled.value.filter((order) =>
    (refundFilter.value === 'all' || (order.refundStatus || 'none') === refundFilter.value) &&
    (!q || [order.id, order.customerName, order.customerEmail, order.customerPhone]
      .some((value) => String(value || '').toLowerCase().includes(q)))
  )
})

let cancelledSequence = 0
async function loadCancelled() {
  const sequence = ++cancelledSequence
  loadingCancelled.value = true
  cancelledError.value = ''
  try {
    const list = await fetchCancelledOrders(PARTY_YEAR)
    if (sequence === cancelledSequence) cancelled.value = list
  } catch (error) {
    console.error(error)
    if (sequence === cancelledSequence) cancelledError.value = '已取消訂單載入失敗'
  } finally {
    if (sequence === cancelledSequence) loadingCancelled.value = false
  }
}

// No confirmation: the change is recorded with who made it, and the button
// that undoes it (改回待退款 / 標記已退款) takes its place at once
async function setRefunded(order, refunded) {
  if (refundBusy.has(order.id)) return
  refundBusy.add(order.id)
  try {
    const patch = await updateRefundStatus(order.id, refunded, order.refundStatus === 'done')
    Object.assign(order, patch)
    toast.show(refunded
      ? `${order.customerName || order.id} 已標記為已退款；按「改回待退款」可復原`
      : `${order.customerName || order.id} 已改回待退款`)
  } catch (error) {
    console.error(error)
    if (error?.details?.refundStatus) Object.assign(order, error.details)
    toast.show(error?.message || '退款狀態更新失敗，請重試')
  } finally {
    refundBusy.delete(order.id)
  }
}

// 寄送／補寄取消通知: to orders cancelled without one, or again after one
// failed or the buyer lost it; not while one is on its way (the server
// checks too, functions/lib/orderCancel.js cancelNoticeBlock)
const CANCEL_NOTICE_IN_FLIGHT = ['queued', 'pending', 'retry', 'sending']
const canSendCancelNotice = (order) =>
  String(order.customerEmail || '').includes('@') && !CANCEL_NOTICE_IN_FLIGHT.includes(order.cancelEmailStatus)

const noticeBusy = reactive(new Set())
// one id per order until a send goes through, so a retry after a lost
// reply queues the mail once
const noticeRequestIds = new Map()

async function sendCancelNotice(order) {
  if (noticeBusy.has(order.id)) return
  const question = order.cancelEmailStatus === 'uncertain'
    ? `上一封取消通知可能已被郵件服務接受。確定已查核寄送紀錄，仍要補寄給 ${order.customerEmail} 嗎？`
    : order.cancelEmailStatus === 'accepted'
      ? `取消通知已寄出過。確定要再寄一次給 ${order.customerEmail} 嗎？`
      : `確定要寄送取消通知給 ${order.customerEmail} 嗎？`
  if (!window.confirm(question)) return

  noticeBusy.add(order.id)
  try {
    if (!noticeRequestIds.has(order.id)) noticeRequestIds.set(order.id, createRequestId())
    const result = await resendCancellationNotice(order.id, noticeRequestIds.get(order.id))
    noticeRequestIds.delete(order.id)
    order.cancelEmailStatus = result?.cancelEmailStatus || 'queued'
    toast.show(`取消通知已加入寄送佇列：${order.customerEmail}`)
  } catch (error) {
    console.error(error)
    const refused = ['functions/permission-denied', 'functions/not-found', 'functions/failed-precondition', 'functions/invalid-argument']
    toast.show(refused.includes(error?.code) && error.message ? error.message : '寄送狀態尚未確認，請再按一次（不會重複寄送）')
  } finally {
    noticeBusy.delete(order.id)
  }
}

onMounted(loadCancelled)
</script>

<style scoped>
@import 'src/css/admin-buttons.scss';
@import 'src/css/adminpage.scss';
@import 'src/css/ordercancelpage.scss';
</style>
