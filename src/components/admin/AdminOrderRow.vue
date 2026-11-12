<template>
  <article
    class="order-row"
    :class="{ selected, expanded, mismatch, 'has-select': selectColumn }"
    @click="onRowClick"
  >
    <div class="row-main">
      <label v-if="selectable" class="row-select" @click.stop>
        <input
          type="checkbox"
          :checked="selected"
          :aria-label="`選取訂單 ${order.id}`"
          @change="emit('toggle-select')"
        >
      </label>
      <span v-else-if="selectColumn" class="row-select" aria-hidden="true" />

      <div class="cell status">
        <span class="pill" :class="payment.tone">{{ payment.label }}</span>
        <span class="pill" :class="order.delivered ? 'on' : 'off'">{{ order.delivered ? '已領票' : '未領票' }}</span>
      </div>

      <div class="cell buyer">
        <p class="primary">
          <SearchMark :text="order.customerName || (order.streetSale ? '路宣購票' : '—')" :query="query" />
        </p>
        <p class="secondary">
          <SearchMark v-if="placeText" :text="placeText" :query="query" />
          <span v-if="buyerLabel" class="tag">{{ buyerLabel }}</span>
          <span v-if="order.complimentary" class="tag">公關票</span>
          <span v-if="order.streetSale" class="tag">路宣</span>
          <span v-if="invalid" class="tag invalid">無效訂單</span>
        </p>
      </div>

      <div class="cell items">
        <p class="primary"><SearchMark :text="itemsText" :query="query" /></p>
        <p class="secondary">
          <span v-if="serialsText">票號 <SearchMark class="mono" :text="serialsText" :query="query" /></span>
          <span v-if="emailIssue" class="issue">確認信{{ emailIssue }}</span>
        </p>
      </div>

      <div class="cell amount">
        <p class="primary num">NT$ {{ amount }}</p>
        <p class="secondary num">{{ ticketCount }} 張</p>
      </div>

      <div class="cell when">
        <p class="primary num">{{ shortTime(order.createdAt) }}</p>
        <p class="secondary"><SearchMark class="mono" :text="order.id" :query="query" /></p>
      </div>

      <div class="cell action" @click.stop>
        <!-- opened, the same button is with the other actions below -->
        <button
          v-if="!order.paid && !order.complimentary && !expanded"
          type="button"
          class="btn-sm"
          :disabled="paymentPending"
          @click="emit('set-paid', true)"
        >
          {{ paymentPending ? '更新中…' : '標記已付款' }}
        </button>
      </div>

      <button
        type="button"
        class="row-toggle"
        :aria-expanded="expanded"
        :aria-controls="detailId"
        :aria-label="`${expanded ? '收合' : '展開'}訂單 ${order.id}`"
        @click.stop="expanded = !expanded"
      >
        <ChevronDown :size="18" :stroke-width="1.75" aria-hidden="true" />
      </button>
    </div>

    <p v-if="note" class="script-note">
      <span class="script-note-label">程式備註</span>{{ note }}
    </p>

    <div v-if="expanded" :id="detailId" class="row-detail" @click.stop>
      <dl class="detail-grid">
        <template v-for="field in detailFields" :key="field.label">
          <dt>{{ field.label }}</dt>
          <dd :class="{ mono: field.mono }">
            <SearchMark v-if="field.search" :text="field.value" :query="query" />
            <template v-else>{{ field.value }}</template>
          </dd>
        </template>
      </dl>
      <p v-if="order.emailStatus === 'uncertain'" class="detail-note">郵件服務可能已接受這封信，請先查核寄送紀錄，再決定是否補寄。</p>

      <ul class="detail-items">
        <li v-for="item in items" :key="item.key">
          <span>{{ item.name }}</span>
          <span class="num">NT$ {{ item.price }} × {{ item.quantity }}</span>
          <span class="num">NT$ {{ item.subtotal }}</span>
        </li>
      </ul>

      <div class="detail-actions">
        <button type="button" class="btn" @click="emit('open')">開啟訂單・領票驗證</button>
        <button
          v-if="order.customerEmail"
          type="button"
          class="btn-outline"
          :disabled="resending"
          @click="emit('resend')"
        >
          {{ resending ? '寄送中…' : '補寄確認信' }}
        </button>
        <button
          v-if="order.customerEmail && !order.streetSale"
          type="button"
          class="btn-outline"
          @click="emit('message')"
        >
          寄信給購票人
        </button>
        <button
          v-if="order.paid"
          type="button"
          class="btn-outline"
          :disabled="paymentPending"
          @click="emit('set-paid', false)"
        >
          改回未付款
        </button>
        <button
          v-else
          type="button"
          class="btn-outline"
          :disabled="paymentPending"
          @click="emit('set-paid', true)"
        >
          標記已付款
        </button>
        <button v-if="cancellable" type="button" class="btn-outline danger" @click="emit('cancel')">取消訂單</button>
        <!-- paid orders are cancelled, keeping their refund (firestore.rules) -->
        <button v-if="deletable" type="button" class="btn-outline danger" @click="emit('delete')">刪除訂單</button>
      </div>
    </div>
  </article>
</template>

<script setup>
// One order in the admin list: a compact row (two lines on a computer, a
// short card on a phone) that opens in place to every detail and action.
import { computed, ref } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import SearchMark from './SearchMark.vue'
import { isInvalidOrder } from 'src/utils/invalidOrders'
import { formatDateTime } from 'src/utils/datetime'
import { getBuyerTypeLabel } from 'src/utils/buyerIdentity'
import { recordedSerialsText } from 'src/utils/ticketSerials'
import { noticeCountsOf } from 'src/utils/cancellations'
import { EMAIL_STATUS } from 'src/utils/orderBackup'

const props = defineProps({
  order: { type: Object, required: true },
  // the search, to mark in the text
  query: { type: String, default: '' },
  // 程式搜尋's string for it (useOrderScript)
  note: { type: String, default: '' },
  // keeps the checkbox column in line when only some rows can be selected
  selectColumn: { type: Boolean, default: false },
  selectable: { type: Boolean, default: false },
  selected: { type: Boolean, default: false },
  cancellable: { type: Boolean, default: false },
  deletable: { type: Boolean, default: false },
  paymentPending: { type: Boolean, default: false },
  resending: { type: Boolean, default: false }
})

const emit = defineEmits(['toggle-select', 'set-paid', 'open', 'resend', 'message', 'cancel', 'delete'])

const expanded = ref(false)
// 無效訂單 (src/utils/invalidOrders.js): its tickets cannot be collected
const invalid = computed(() => isInvalidOrder(props.order))
const detailId = computed(() => `order-detail-${props.order.id}`)

const SHORT_TIME = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
})

function shortTime(value) {
  const date = value?.toDate ? value.toDate() : value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime()) ? SHORT_TIME.format(date) : '—'
}

const items = computed(() => (Array.isArray(props.order.items) ? props.order.items.filter(Boolean) : [])
  .map((item, index) => {
    const price = Number(item.price) || 0
    const quantity = Number(item.quantity) || 0
    return { key: `${item.id || item.name}-${index}`, name: item.name || '—', price, quantity, subtotal: price * quantity }
  }))
const itemsText = computed(() => items.value.map((item) => `${item.name}×${item.quantity}`).join('、') || '—')
const ticketCount = computed(() => items.value.reduce((sum, item) => sum + item.quantity, 0))
const amount = computed(() => (Number(props.order.finalTotal) || 0).toLocaleString())
const serialsText = computed(() => recordedSerialsText(props.order))
const buyerLabel = computed(() => getBuyerTypeLabel(props.order))

// 建國中學 205 班 12 號, 建中老師・教務處
const placeText = computed(() => {
  const { school, class: className, number, office } = props.order
  const seat = [className && `${className} 班`, number && `${number} 號`].filter(Boolean).join(' ')
  return [school, seat, office].filter(Boolean).join('・')
})

// 公關票 need no payment; tickets handed over unpaid stand out
const mismatch = computed(() => props.order.delivered === true && !props.order.paid && !props.order.complimentary)
const payment = computed(() => {
  if (props.order.paid) return { label: '已付款', tone: 'on' }
  if (props.order.complimentary) return { label: '免付款', tone: 'free' }
  return { label: '未付款', tone: mismatch.value ? 'alert' : 'off' }
})

const emailIssue = computed(() => ({ failed: '寄送失敗', uncertain: '寄送結果待查' })[props.order.emailStatus] || '')

const stamp = (name, at) => [name, at ? formatDateTime(at) : ''].filter(Boolean).join('・') || '—'

const detailFields = computed(() => {
  const order = props.order
  const counts = order.notices ? noticeCountsOf(order) : null
  const emailStatus = EMAIL_STATUS[order.emailStatus] || order.emailStatus || '—'
  const emailError = ['failed', 'uncertain'].includes(order.emailStatus) && order.emailError ? `（${order.emailError}）` : ''
  return [
    { label: '電話', value: order.customerPhone, mono: true, search: true },
    order.customerBirthday && { label: '生日（民國）', value: order.customerBirthday, mono: true },
    { label: 'Email', value: order.customerEmail, mono: true, search: true },
    { label: '購票身分', value: buyerLabel.value },
    { label: '學校', value: placeText.value, search: true },
    order.streetSale && { label: '路宣登記人', value: order.promoterName || order.promoterEmail, search: true },
    { label: '購買時間', value: formatDateTime(order.createdAt) || '—' },
    { label: '付款更新', value: stamp(order.paymentUpdatedByName, order.paymentUpdatedAt), search: true },
    { label: '領票更新', value: stamp(order.deliveryUpdatedByName, order.deliveryUpdatedAt), search: true },
    { label: '紙本票號', value: serialsText.value || '—', mono: true, search: true },
    { label: '確認信', value: `${emailStatus}${emailError}` },
    counts && { label: '已寄通知', value: `繳費通知 ${counts.payment} 次・領票通知 ${counts.pickup} 次` },
    (order.providerMessageId || order.emailProviderMessageId) && {
      label: '郵件服務訊息編號', value: order.providerMessageId || order.emailProviderMessageId, mono: true
    },
    order.emailJobId && { label: '寄送工作編號', value: order.emailJobId, mono: true },
    { label: '訂單編號', value: order.id, mono: true, search: true }
  ].filter((field) => field && field.value)
})

// a click anywhere on the row opens it, except while selecting text to copy
function onRowClick() {
  if (window.getSelection?.()?.toString()) return
  expanded.value = !expanded.value
}
</script>

<style scoped>
@import 'src/css/admin-buttons.scss';

.order-row {
  border-bottom: 1px solid var(--line-soft);
  cursor: pointer;
  transition: background .2s ease;
}

.order-row:hover,
.order-row.expanded {
  background: rgba(242, 240, 233, 0.025);
}

.order-row.mismatch {
  box-shadow: inset 3px 0 0 var(--danger);
}

.order-row.selected {
  background: rgba(228, 164, 104, 0.05);
  box-shadow: inset 3px 0 0 var(--ember);
}

.row-main {
  display: grid;
  grid-template-columns:
    124px minmax(0, 1.15fr) minmax(0, 1.5fr) 92px 132px 108px 36px;
  align-items: center;
  gap: 14px;
  padding: 10px 6px 10px 12px;
}

.has-select .row-main {
  grid-template-columns:
    28px 124px minmax(0, 1.15fr) minmax(0, 1.5fr) 92px 132px 108px 36px;
}

.row-select {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  min-height: 36px;
  cursor: pointer;
}

.row-select input {
  width: 18px;
  height: 18px;
  margin: 0;
  accent-color: var(--ember);
  cursor: pointer;
}

.cell {
  min-width: 0;
}

.cell p {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.primary {
  color: var(--off-white);
  font-size: 13.5px;
  line-height: 1.5;
}

.secondary {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 2px !important;
  color: rgba(242, 240, 233, 0.5);
  font-size: 12px;
  line-height: 1.5;
}

.buyer .primary {
  font-weight: 600;
}

.amount {
  text-align: right;
}

.amount .secondary {
  justify-content: flex-end;
}

.mono {
  font-family: 'SFMono-Regular', Menlo, Consolas, monospace;
  font-size: 11.5px;
}

.num {
  font-variant-numeric: tabular-nums;
}

.status {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border: 1px solid var(--line);
  color: rgba(242, 240, 233, 0.55);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}

.pill.on {
  border-color: rgba(228, 164, 104, 0.4);
  background: rgba(228, 164, 104, 0.12);
  color: var(--ember);
}

.pill.alert {
  border-color: rgba(201, 120, 120, 0.6);
  background: rgba(201, 120, 120, 0.14);
  color: #e39a9a;
}

.pill.free {
  border-style: dashed;
  color: var(--lunar);
}

.tag {
  flex: none;
  padding: 0 5px;
  border: 1px solid var(--line-soft);
  color: var(--lunar);
  font-size: 11px;
}

.issue {
  flex: none;
  color: #e39a9a;
}

.tag.invalid {
  border-color: rgba(227, 154, 154, 0.5);
  color: #e39a9a;
}

.action {
  display: flex;
  justify-content: flex-end;
}

.action .btn-sm {
  min-height: 32px;
  white-space: nowrap;
}

.row-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--lunar);
  cursor: pointer;
}

.row-toggle svg {
  transition: transform .2s ease;
}

.expanded .row-toggle svg {
  transform: rotate(180deg);
}

.row-toggle:hover,
.row-toggle:focus-visible {
  color: var(--ember);
}

/* ---------- opened ---------- */

.script-note {
  margin: -4px 0 0;
  padding: 0 18px 10px 12px;
  color: var(--ember);
  font-size: 12.5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.has-select .script-note {
  padding-left: 54px;
}

.script-note-label {
  margin-right: 8px;
  padding: 0 5px;
  border: 1px solid rgba(228, 164, 104, 0.45);
  font-size: 11px;
}

.row-detail {
  padding: 4px 18px 22px 52px;
  cursor: default;
}

.detail-grid {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr) max-content minmax(0, 1fr);
  gap: 8px 16px;
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
}

.detail-grid dt {
  color: rgba(242, 240, 233, 0.45);
}

.detail-grid dd {
  margin: 0;
  overflow-wrap: anywhere;
  color: rgba(242, 240, 233, 0.82);
}

.detail-note {
  margin: 12px 0 0;
  color: #e39a9a;
  font-size: 12.5px;
}

.detail-items {
  margin: 16px 0 0;
  padding: 10px 0 0;
  border-top: 1px solid var(--line-soft);
  list-style: none;
  font-size: 12.5px;
}

.detail-items li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 96px;
  gap: 16px;
  padding: 4px 0;
  color: rgba(242, 240, 233, 0.75);
}

.detail-items li span:last-child {
  text-align: right;
}

.detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 16px;
}

/* ---------- phones: a short card ---------- */

@media (max-width: 760px) {
  .script-note,
  .has-select .script-note {
    margin-top: -6px;
    padding: 0 8px 12px;
  }

  .row-main,
  .has-select .row-main {
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    grid-template-areas:
      "select status amount toggle"
      ". buyer buyer buyer"
      ". items items items"
      ". when action action";
    gap: 6px 10px;
    padding: 12px 2px 12px 8px;
  }

  .row-select { grid-area: select; min-width: 0; }
  .status { grid-area: status; }
  .buyer { grid-area: buyer; }
  .items { grid-area: items; }
  .amount { grid-area: amount; }
  .when { grid-area: when; }
  .action { grid-area: action; align-self: end; }
  .row-toggle { grid-area: toggle; }

  .amount .secondary {
    display: none;
  }

  /* time and order number on one line */
  .when {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 10px;
    min-width: 0;
  }

  .when .primary {
    color: rgba(242, 240, 233, 0.5);
    font-size: 12px;
  }

  .when .secondary {
    margin-top: 0 !important;
  }

  .row-detail {
    padding: 4px 12px 20px;
  }

  .detail-grid {
    grid-template-columns: max-content minmax(0, 1fr);
  }

  .detail-actions > * {
    flex: 1 1 calc(50% - 5px);
    min-height: 44px;
  }
}
</style>
