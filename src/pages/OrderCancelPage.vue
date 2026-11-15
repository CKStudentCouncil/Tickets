<template>
  <div class="admin-page cancel-page">
    <div class="page-heading">
      <p class="eyebrow">後台管理</p>
      <h1>違規、取消與退款</h1>
      <p class="panel-copy heading-copy">
        找出逾期或違規的訂單，寄出無效訂單通知讓訂單不能領票，或直接取消；取消的訂單會移到下方，留下取消原因、經手人與退款；票券與每人購買額度退回，訂單不再列入後台總覽、銷售報表與通知
      </p>
      <div class="heading-links">
        <router-link :to="{ name: 'admin' }" class="btn-outline">回後台管理</router-link>
        <router-link :to="{ name: 'super-admin-scalpers' }" class="btn-outline">黃牛紀錄</router-link>
      </div>
    </div>

    <!-- ---------- 逾期處理、同名同生日與搜尋 ---------- -->
    <section class="panel first-panel" aria-labelledby="find-title">
      <h2 id="find-title">找出要處理的訂單</h2>
      <p v-if="isSame" class="panel-copy">
        列出姓名與生日都相同的訂單；可能是同一人用多個帳號購票，也可能只是同名同生日的兩個人，請再核對 Email、電話與班級；寄出無效訂單通知（或標記已另行寄出）後，訂單就不能領票，直到總召解除無效；姓名只比對文字與數字，空白、標點與大小寫不同仍算相同
      </p>
      <p v-else-if="isName" class="panel-copy">
        列出姓名不是 2 到 4 個中文字的訂單，例如英文名、暱稱、數字或填錯欄位，空白不計；銷售條款第七條要求提供真實姓名，原住民族或外籍人士的姓名可能較長，請核對後再決定寄出無效訂單通知或取消；寄出無效訂單通知（或標記已另行寄出）後，訂單就不能領票，直到總召解除無效；公關票與路宣不列入
      </p>
      <p v-else class="panel-copy">
        依銷售條款，寄過繳費通知仍未付款（第三條）、或寄過 {{ PICKUP_NOTICES_TO_CANCEL }} 次領票通知仍未領票（第四條）的訂單可以取消；通知次數只計郵件服務已接受的繳費、領票與繳費暨取票通知；同一人用多個帳號購票的訂單在「同名同生日」，姓名不像真實姓名的在「姓名異常」，其他填錯資料的訂單用「搜尋訂單」找出來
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
          {{ label }}<span v-if="allOrders && tabCount(key) !== null" class="num tab-count">{{ tabCount(key) }}</span>
        </button>
      </div>

      <template v-if="isSame">
        <div v-if="allOrders" class="stats-row same-stats">
          <div class="stat">相同的組數<span class="num">{{ samePerson.groups.length }} 組</span></div>
          <div class="stat">不同帳號<span class="num">{{ crossAccountCount }} 組</span></div>
          <div class="stat">涉及訂單<span class="num">{{ sameOrderCount }} 筆</span></div>
          <div class="stat">沒有生日、無法比對<span class="num">{{ samePerson.withoutBirthday }} 筆</span></div>
        </div>
        <div class="filter-block">
          <label for="group-scope">顯示：</label>
          <select id="group-scope" v-model="scope">
            <option value="all">全部</option>
            <option value="cross">只看不同帳號</option>
            <option value="same">只看同一帳號</option>
          </select>
        </div>
        <div class="filter-block">
          <label for="group-search">搜尋：</label>
          <input id="group-search" v-model="groupSearch" type="search" placeholder="姓名、生日、Email、電話、訂單編號" autocomplete="off">
        </div>
      </template>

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
          {{ loadingOrders ? (loadedCount ? `載入中… ${loadedCount} 筆` : '載入中…') : allOrders ? '重新整理' : '載入訂單' }}
        </button>
        <!-- not 同名同生日 (a group is usually one order to keep and one to
             cancel) or 姓名異常 (each name is checked by hand) -->
        <button v-if="!isSame && !isName && selectable.length" type="button" class="btn-outline" @click="toggleAllListed">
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
      <template v-else-if="isSame">
        <p v-if="!allOrders && !loadingOrders" class="empty">按「載入訂單」找出姓名與生日相同的訂單（會讀取全部訂單一次）</p>
        <p v-else-if="allOrders && !visibleGroups.length" class="empty">
          {{ samePerson.groups.length ? '沒有符合條件的訂單' : '沒有姓名與生日相同的訂單；已取消的訂單不比對' }}
        </p>
      </template>
      <template v-else-if="isName">
        <p v-if="!allOrders && !loadingOrders" class="empty">按「載入訂單」找出姓名異常的訂單（會讀取全部訂單一次）</p>
        <p v-else-if="allOrders && !strangeOrders.length" class="empty">目前沒有姓名異常的訂單</p>
      </template>
      <template v-else>
        <p v-if="!allOrders && !loadingOrders" class="empty">按「載入訂單」找出{{ OVERDUE_KINDS[kind] }}的訂單（會讀取全部訂單一次）</p>
        <p v-else-if="allOrders && !overdue.length" class="empty">目前沒有{{ OVERDUE_KINDS[kind] }}的訂單</p>
      </template>

      <!-- 同名同生日 lists its rows in groups; the other tabs in one list -->
      <component :is="isSame ? 'ul' : 'div'" v-if="sections.length" :class="{ 'group-list': isSame }">
        <component
          :is="isSame ? 'li' : 'div'"
          v-for="section in sections"
          :key="section.key"
          :class="{ group: isSame, cross: isSame && section.accounts.length > 1 }"
        >
          <div v-if="isSame" class="group-head">
            <p class="group-title">
              <span class="group-name">{{ section.names.join(' / ') }}</span>
              <span class="mono">{{ section.birthday }}</span>
            </p>
            <p class="group-tags">
              <span class="tag">{{ section.orders.length }} 筆訂單</span>
              <span class="tag" :class="{ warn: section.accounts.length > 1 }">
                {{ section.accounts.length > 1 ? `${section.accounts.length} 個帳號` : '同一帳號' }}
              </span>
            </p>
          </div>

          <ul class="row-list">
            <li
              v-for="order in section.orders"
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
                <template v-if="isSame">
                  <p class="row-meta">{{ itemsLine(order) }}</p>
                  <p v-if="recordedSerialsText(order)" class="row-meta">票號 No. {{ recordedSerialsText(order) }}</p>
                </template>
                <p v-if="!isOverdue && order.createdAt" class="row-meta">{{ formatDateTime(order.createdAt) }} 下單</p>
              </div>
              <div class="row-side">
                <p class="num">
                  NT$ {{ Number(order.finalTotal || 0).toLocaleString() }}・{{ order.paid ? '已付款' : '未付款' }}<template v-if="isSame">・{{ order.delivered ? '已領票' : '未領票' }}</template>
                </p>
                <p v-if="isName" class="row-meta warn">姓名異常：{{ nameIssueOf(order.customerName) }}</p>
                <template v-if="!isSame">
                  <p v-if="cancelBlockOf(order)" class="row-meta">{{ cancelBlockOf(order) }}</p>
                  <template v-else>
                    <p class="row-meta">
                      繳費通知 {{ noticeCountsOf(order).payment }} 次・領票通知 {{ noticeCountsOf(order).pickup }} 次
                    </p>
                    <p v-if="isOverdue && lastNotice(order)" class="row-meta">最後通知 {{ formatDateTime(lastNotice(order)) }}</p>
                  </template>
                </template>
                <!-- 無效訂單 (src/utils/invalidOrders.js): sent from 同名同生日 or 姓名異常, or recorded -->
                <p v-if="isInvalidOrder(order)" class="row-meta bad">無效訂單・{{ invalidText(order) }}</p>
                <p v-if="pendingNotice(order)" class="row-meta warn">無效訂單通知{{ pendingNotice(order).label }}</p>
                <div v-if="isSame || isName" class="row-buttons">
                  <button
                    v-if="order.customerEmail && !order.streetSale"
                    type="button"
                    class="btn-outline row-action"
                    :disabled="!!pendingNotice(order)?.inFlight"
                    @click="openMessage(order)"
                  >
                    {{ pendingNotice(order)?.inFlight ? '通知寄送中' : isInvalidOrder(order) ? '再寄一次通知' : '無效訂單通知' }}
                  </button>
                  <button
                    v-if="isInvalidOrder(order) || pendingNotice(order)?.inFlight"
                    type="button"
                    class="btn-outline row-action"
                    :disabled="invalidBusy.has(order.id)"
                    @click="clearInvalid(order)"
                  >
                    解除無效
                  </button>
                  <button
                    v-else-if="!order.delivered"
                    type="button"
                    class="btn-outline row-action danger"
                    title="已用其他方式寄出無效訂單通知時，在這裡記下"
                    :disabled="invalidBusy.has(order.id)"
                    @click="markInvalid(order)"
                  >
                    標記無效…
                  </button>
                </div>
              </div>
            </li>
          </ul>
        </component>
      </component>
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
        <div class="stat">取消票券<span class="num">{{ summary.tickets }} 張</span></div>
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

    <CancelOrderDialog v-model="cancelOpen" :orders="cancelTargets" :default-reason="defaultReason" @cancelled="onCancelled" />
    <BuyerMessageDialog v-model="messageOpen" :order="messageOrder" kind="invalid" :reason="messageReason" @sent="onNoticeSent" />
  </div>
</template>

<script setup>
import { askConfirm } from 'src/stores/confirm'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import CancelOrderDialog from 'src/components/CancelOrderDialog.vue'
import BuyerMessageDialog from 'src/components/admin/BuyerMessageDialog.vue'
import SearchMark from 'src/components/admin/SearchMark.vue'
import { useInvalidOrder } from 'src/composables/useInvalidOrder'
import { CANCEL_EMAIL_LABELS, CANCEL_REASONS, PICKUP_NOTICES_TO_CANCEL, REFUND_STATUS_LABELS } from 'src/data/cancellations'
import { PARTY_YEAR } from 'src/services/partySurveyService'
import { createRequestId } from 'src/services/orderService'
import { fetchAllOrders, fetchCancelledOrders, resendCancellationNotice, updateRefundStatus } from 'src/services/orderAdminService'
import { useToastStore } from 'src/stores/toast'
import { cancelBlockOf, lastNoticeAt, noticeCountsOf, overdueOrders, summarizeCancellations } from 'src/utils/cancellations'
import { formatDateTime, parseDate } from 'src/utils/datetime'
import { invalidText, isInvalidOrder, pendingNotice } from 'src/utils/invalidOrders'
import { EMAIL_STATUS_GROUPS, createOrderMatcher } from 'src/utils/orderSearch'
import { groupSamePerson, groupSearchText } from 'src/utils/samePerson'
import { nameIssueOf, strangeNameOrders } from 'src/utils/strangeNames'
import { recordedSerialsText } from 'src/utils/ticketSerials'

const toast = useToastStore()
const route = useRoute()

const OVERDUE_KINDS = { unpaid: '逾期未繳費', uncollected: '逾期未領票' }
// ?tab= opens one (the old 違規訂單查詢 link opens 同名同生日)
const TABS = { ...OVERDUE_KINDS, same: '同名同生日', name: '姓名異常', search: '搜尋訂單' }
const SEARCH_LIMIT = 50

const sumOf = (list) => list.reduce((total, order) => total + (Number(order.finalTotal) || 0), 0)

function buyerLine(order) {
  const school = [order.school, order.class, order.number && `${order.number} 號`].filter(Boolean).join(' ')
  return [school, order.customerPhone, order.customerEmail].filter(Boolean).join('・') || '—'
}

const itemsLine = (order) =>
  (Array.isArray(order.items) ? order.items : []).map((item) => `${item.name} × ${item.quantity}`).join('、') || '—'

/* ---------- 找出要處理的訂單: every order, read once on request ---------- */

const kind = ref(typeof route.query.tab === 'string' && route.query.tab in TABS ? route.query.tab : 'uncollected')
const allOrders = ref(null)
const loadingOrders = ref(false)
const loadedCount = ref(0)
const ordersError = ref('')
const ordersLoadedAt = ref(null)
const selectedIds = ref(new Set())

const isOverdue = computed(() => kind.value in OVERDUE_KINDS)
const overdueOf = (key) => (allOrders.value ? overdueOrders(allOrders.value, key) : [])
const overdue = computed(() => (isOverdue.value ? overdueOf(kind.value) : []))
const lastNotice = (order) => lastNoticeAt(order, kind.value === 'unpaid' ? 'payment' : 'pickup')

// 搜尋訂單: any order, e.g. one bought under a mistyped name, newest first;
// orders that cannot be cancelled are listed with the reason
const isSearch = computed(() => kind.value === 'search')
const orderSearch = ref('')
const createdAtOf = (order) => parseDate(order.createdAt)?.getTime() || 0
const searchMatches = computed(() => {
  if (!allOrders.value || !orderSearch.value.trim()) return []
  const matches = createOrderMatcher(orderSearch.value)
  return allOrders.value.filter(matches).sort((a, b) => createdAtOf(b) - createdAtOf(a) || a.id.localeCompare(b.id))
})

// 同名同生日 (src/utils/samePerson.js): orders grouped by the buyer's name
// and birthday, where 無效訂單通知 are sent; cancelled orders are not in
// `orders`, so they drop out of their group
const isSame = computed(() => kind.value === 'same')
const scope = ref('all')
const groupSearch = ref('')
const samePerson = computed(() => (allOrders.value ? groupSamePerson(allOrders.value) : { groups: [], withoutBirthday: 0 }))
const crossAccountCount = computed(() => samePerson.value.groups.filter((group) => group.accounts.length > 1).length)
const sameOrderCount = computed(() => samePerson.value.groups.reduce((sum, group) => sum + group.orders.length, 0))
const visibleGroups = computed(() => {
  const words = groupSearch.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return samePerson.value.groups.filter((group) => {
    const cross = group.accounts.length > 1
    if (scope.value === 'cross' && !cross) return false
    if (scope.value === 'same' && cross) return false
    if (!words.length) return true
    const text = groupSearchText(group)
    return words.every((word) => text.includes(word))
  })
})

// 姓名異常 (src/utils/strangeNames.js): not 2 to 4 Chinese characters
const isName = computed(() => kind.value === 'name')
const strangeOrders = computed(() => (allOrders.value ? strangeNameOrders(allOrders.value) : []))

const markQuery = computed(() => (isSearch.value ? orderSearch.value : isSame.value ? groupSearch.value : ''))

// the number on a tab once the orders are in, or null for none
function tabCount(key) {
  if (key in OVERDUE_KINDS) return overdueOf(key).length
  if (key === 'same') return samePerson.value.groups.length
  if (key === 'name') return strangeOrders.value.length
  return null
}

const listed = computed(() => {
  if (isSame.value) return visibleGroups.value.flatMap((group) => group.orders)
  if (isName.value) return strangeOrders.value
  return isSearch.value ? searchMatches.value.slice(0, SEARCH_LIMIT) : overdue.value
})
// the rows as the page draws them: groups for 同名同生日, else one list
const sections = computed(() => {
  if (isSame.value) return visibleGroups.value
  return listed.value.length ? [{ key: 'list', orders: listed.value }] : []
})
const selectable = computed(() => listed.value.filter((order) => !cancelBlockOf(order)))
// a search or a filter keeps what was picked while it changes
const selectedOrders = computed(() => {
  const pool = isOverdue.value ? overdue.value : (allOrders.value || []).filter((order) => !cancelBlockOf(order))
  return pool.filter((order) => selectedIds.value.has(order.id))
})
const selectedPaid = computed(() => selectedOrders.value.filter((order) => order.paid === true))
const allListedSelected = computed(() =>
  selectable.value.length > 0 && selectable.value.every((order) => selectedIds.value.has(order.id)))

// 同名同生日 (第二條第八款) and 姓名異常 (第七條) are 違反銷售條款 when cancelled
const defaultReason = computed(() => (isOverdue.value ? kind.value : isSame.value || isName.value ? 'violation' : ''))

// typing a search, or opening 同名同生日 or 姓名異常, reads the orders when
// they are not in yet
function loadOnce() {
  if (!allOrders.value && !ordersError.value) loadOrders()
}

watch(orderSearch, (text) => {
  if (text.trim()) loadOnce()
})

function setKind(key) {
  if (kind.value === key) return
  kind.value = key
  selectedIds.value = new Set()
  if (key === 'same' || key === 'name') loadOnce()
  if (key === 'search') nextTick(() => document.getElementById('order-search')?.focus())
}

function toggleSelected(orderId) {
  const next = new Set(selectedIds.value)
  if (next.has(orderId)) next.delete(orderId)
  else next.add(orderId)
  selectedIds.value = next
}

// a tap anywhere on the row but its link, buttons or checkbox picks the order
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

let ordersController = null

async function loadOrders() {
  if (loadingOrders.value) return
  ordersController = new AbortController()
  const { signal } = ordersController
  loadingOrders.value = true
  loadedCount.value = 0
  ordersError.value = ''
  try {
    allOrders.value = await fetchAllOrders({}, { signal, onProgress: (count) => (loadedCount.value = count) })
    ordersLoadedAt.value = new Date()
    const ids = new Set(allOrders.value.map((order) => order.id))
    selectedIds.value = new Set([...selectedIds.value].filter((id) => ids.has(id)))
  } catch (error) {
    if (error?.name === 'AbortError') return
    console.error(error)
    ordersError.value = error?.code === 'permission-denied' ? '沒有權限讀取訂單' : '訂單載入失敗，請檢查網路後重試'
  } finally {
    loadingOrders.value = false
  }
}

onBeforeUnmount(() => ordersController?.abort())

/* ---------- 無效訂單通知 (BuyerMessageDialog) ---------- */

const messageOpen = ref(false)
const messageOrder = ref(null)
// which template the notice starts from: 同名同生日 or 姓名異常
const messageReason = ref('same')

function openMessage(order) {
  messageOrder.value = order
  messageReason.value = isName.value ? 'name' : 'same'
  messageOpen.value = true
}

// the notice is on its way; the order becomes invalid once it is sent
// (重新整理 shows it)
function onNoticeSent(order, result) {
  if (result?.invalidNoticeStatus) Object.assign(order, { invalidNoticeStatus: result.invalidNoticeStatus, invalidNoticeJobId: result.jobId })
}

/* ---------- 標記無效 / 解除無效 ---------- */

const { busy: invalidBusy, mark: markInvalid, clear: clearInvalid } = useInvalidOrder((order, fields) => Object.assign(order, fields))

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
    toast.error(error?.message || '退款狀態更新失敗，請重試')
  } finally {
    refundBusy.delete(order.id)
  }
}

// 寄送／補寄取消通知: to orders cancelled without one, or again after one
// failed or the buyer lost it; not while one is on its way (the server
// checks too, functions/lib/orderCancel.js cancelNoticeBlock)
const canSendCancelNotice = (order) =>
  String(order.customerEmail || '').includes('@') && !EMAIL_STATUS_GROUPS.pending.includes(order.cancelEmailStatus)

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
  if (!(await askConfirm({ message: question, confirmLabel: '寄出通知' }))) return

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
    toast.error(refused.includes(error?.code) && error.message ? error.message : '寄送狀態尚未確認，請再按一次（不會重複寄送）')
  } finally {
    noticeBusy.delete(order.id)
  }
}

onMounted(() => {
  if (isSame.value || isName.value) loadOnce()
  loadCancelled()
})
</script>

<style scoped>
@import 'src/css/admin-buttons.scss';
@import 'src/css/adminpage.scss';
@import 'src/css/ordercancelpage.scss';
</style>
