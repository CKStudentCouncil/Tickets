<template>
  <div class="admin-page same-person-page">
    <div class="page-heading">
      <p class="eyebrow">後台管理</p>
      <h1>違規訂單查詢</h1>
      <p class="panel-copy heading-copy">
        列出姓名與生日都相同的訂單；可能是同一人用多個帳號購票，也可能只是同名同生日的兩個人，請再核對 Email、電話與班級；寄出無效訂單通知（或標記已另行寄出）後，訂單就不能領票，直到總召解除無效
      </p>
      <div class="heading-links">
        <router-link :to="{ name: 'admin' }" class="btn-outline">回後台管理</router-link>
        <router-link :to="{ name: 'super-admin-scalpers' }" class="btn-outline">黃牛紀錄</router-link>
      </div>
    </div>

    <section class="panel first-panel" aria-labelledby="groups-title">
      <div class="panel-head">
        <h2 id="groups-title">相同的訂單</h2>
        <button type="button" class="btn-outline" :disabled="loading" @click="load">
          {{ loading ? `載入中… ${loadedCount} 筆` : '重新整理' }}
        </button>
      </div>
      <p class="panel-copy">姓名只比對文字與數字，空白、標點與大小寫不同仍算相同；已取消的訂單不在這裡</p>

      <div v-if="loaded" class="stats-row">
        <div class="stat">相同的組數<span class="num">{{ result.groups.length }} 組</span></div>
        <div class="stat">不同帳號<span class="num">{{ crossAccountCount }} 組</span></div>
        <div class="stat">涉及訂單<span class="num">{{ orderCount }} 筆</span></div>
        <div class="stat">沒有生日、無法比對<span class="num">{{ result.withoutBirthday }} 筆</span></div>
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
        <input id="group-search" v-model="search" type="search" placeholder="姓名、生日、Email、電話、訂單編號" autocomplete="off">
      </div>

      <p v-if="loadError" class="error-line" role="alert">
        {{ loadError }} <button type="button" class="btn-outline row-action" @click="load">重試</button>
      </p>
      <p v-else-if="loading && !loaded" class="empty" role="status">載入中…</p>
      <p v-else-if="loaded && !visibleGroups.length" class="empty">
        {{ result.groups.length ? '沒有符合條件的訂單' : '沒有姓名與生日相同的訂單' }}
      </p>

      <ul v-if="visibleGroups.length" class="group-list">
        <li v-for="group in visibleGroups" :key="group.key" class="group" :class="{ cross: group.accounts.length > 1 }">
          <div class="group-head">
            <p class="group-title">
              <span class="group-name">{{ group.names.join(' / ') }}</span>
              <span class="mono">{{ group.birthday }}</span>
            </p>
            <p class="group-tags">
              <span class="tag">{{ group.orders.length }} 筆訂單</span>
              <span class="tag" :class="{ warn: group.accounts.length > 1 }">
                {{ group.accounts.length > 1 ? `${group.accounts.length} 個帳號` : '同一帳號' }}
              </span>
            </p>
          </div>

          <ul class="row-list">
            <li v-for="order in group.orders" :key="order.id" class="row">
              <div class="row-main">
                <p class="row-title">
                  <router-link class="mono" :to="{ name: 'admin-order-detail', params: { id: order.id } }" target="_blank">
                    {{ order.id }}
                  </router-link>
                  <span>{{ order.customerEmail || '—' }}</span>
                </p>
                <p class="row-meta">{{ buyerLine(order) }}</p>
                <p class="row-meta">{{ itemsLine(order) }}</p>
                <p v-if="recordedSerialsText(order)" class="row-meta">票號 No. {{ recordedSerialsText(order) }}</p>
              </div>
              <div class="row-side">
                <p class="row-meta">{{ formatDateTime(order.createdAt) }}</p>
                <p class="row-meta">
                  <span :class="{ ok: order.paid }">{{ order.paid ? '已付款' : '未付款' }}</span>・<span :class="{ ok: order.delivered }">{{ order.delivered ? '已領票' : '未領票' }}</span>
                </p>
                <!-- 無效訂單 (src/utils/invalidOrders.js): sent from here, or recorded -->
                <p v-if="isInvalidOrder(order)" class="row-meta bad">無效訂單・{{ invalidText(order) }}</p>
                <p v-if="pendingNotice(order)" class="row-meta warn">無效訂單通知{{ pendingNotice(order).label }}</p>
                <div class="row-buttons">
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
        </li>
      </ul>
    </section>

    <BuyerMessageDialog v-model="messageOpen" :order="messageOrder" kind="invalid" @sent="onNoticeSent" />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import BuyerMessageDialog from 'src/components/admin/BuyerMessageDialog.vue'
import { fetchAllOrders } from 'src/services/orderService'
import { useInvalidOrder } from 'src/composables/useInvalidOrder'
import { formatDateTime } from 'src/utils/datetime'
import { invalidText, isInvalidOrder, pendingNotice } from 'src/utils/invalidOrders'
import { groupSamePerson, groupSearchText } from 'src/utils/samePerson'
import { recordedSerialsText } from 'src/utils/ticketSerials'

function buyerLine(order) {
  const school = [order.school, order.class, order.number && `${order.number} 號`].filter(Boolean).join(' ')
  return [school, order.customerPhone].filter(Boolean).join('・') || '—'
}

const itemsLine = (order) =>
  (Array.isArray(order.items) ? order.items : []).map((item) => `${item.name} × ${item.quantity}`).join('、') || '—'

/* ---------- 載入 ---------- */

const result = ref({ groups: [], withoutBirthday: 0 })
const loading = ref(false)
const loaded = ref(false)
const loadedCount = ref(0)
const loadError = ref('')
let controller = null

async function load() {
  controller?.abort()
  controller = new AbortController()
  const { signal } = controller
  loading.value = true
  loadError.value = ''
  loadedCount.value = 0
  try {
    const orders = await fetchAllOrders({}, { signal, onProgress: (count) => (loadedCount.value = count) })
    result.value = groupSamePerson(orders)
    loaded.value = true
  } catch (error) {
    if (error?.name === 'AbortError') return
    loadError.value = error?.code === 'permission-denied' ? '沒有權限讀取訂單' : '訂單載入失敗，請檢查網路後重試'
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

onMounted(load)
onBeforeUnmount(() => controller?.abort())

/* ---------- 篩選 ---------- */

const scope = ref('all')
const search = ref('')

const crossAccountCount = computed(() => result.value.groups.filter((group) => group.accounts.length > 1).length)
const orderCount = computed(() => result.value.groups.reduce((sum, group) => sum + group.orders.length, 0))

const visibleGroups = computed(() => {
  const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return result.value.groups.filter((group) => {
    const cross = group.accounts.length > 1
    if (scope.value === 'cross' && !cross) return false
    if (scope.value === 'same' && cross) return false
    if (!words.length) return true
    const text = groupSearchText(group)
    return words.every((word) => text.includes(word))
  })
})

/* ---------- 無效訂單通知 (BuyerMessageDialog) ---------- */

const messageOpen = ref(false)
const messageOrder = ref(null)

function openMessage(order) {
  messageOrder.value = order
  messageOpen.value = true
}

// the notice is on its way; the order becomes invalid once it is sent
// (重新整理 shows it)
function onNoticeSent(order, result) {
  if (result?.invalidNoticeStatus) Object.assign(order, { invalidNoticeStatus: result.invalidNoticeStatus, invalidNoticeJobId: result.jobId })
}

/* ---------- 標記無效 / 解除無效 ---------- */

const { busy: invalidBusy, mark: markInvalid, clear: clearInvalid } = useInvalidOrder((order, fields) => Object.assign(order, fields))
</script>

<style scoped>
@import 'src/css/admin-buttons.scss';
@import 'src/css/adminpage.scss';
@import 'src/css/samepersonpage.scss';
</style>
