<template>
  <div class="detail-page">
    <div v-if="loading && !order && !cancelledOrder" class="state-screen" role="status">
      <p>載入訂單中...</p>
    </div>

    <div v-else-if="loadError && !order && !cancelledOrder" class="state-screen" role="alert">
      <h1>目前無法載入訂單</h1>
      <p>請檢查連線後重試</p>
      <button type="button" class="btn" @click="loadOrder">重新載入</button>
    </div>

    <!-- ---------- cancelled (functions/lib/orderCancel.js) ---------- -->
    <div v-else-if="!order && cancelledOrder" class="detail-content">
      <header class="page-heading">
        <p class="eyebrow">
          CK PARTY NIGHT · STAFF VIEW
        </p>
        <h1>訂單已取消</h1>
        <p class="heading-meta" style="margin-bottom: 2ch;">
          ORDER <span class="mono">{{ cancelledOrder.id }}</span>
        </p>
        <div class="heading-actions">
          <button type="button" class="btn-outline" @click="goBack">返回</button>
          <button
            type="button"
            class="btn"
            @click="router.push({ name: scanDesk.active ? 'admin-scan-desk' : 'admin-scan' })"
          >
            {{ scanDesk.active ? '回到電腦領票' : '回到領票' }}
          </button>
        </div>
      </header>

      <p class="qr-check danger cancelled-alert" role="alert">
        ⚠ 此訂單已取消，QR Code 已失效，不得領票
      </p>

      <section class="panel">
        <h2>取消資訊</h2>
        <dl class="info-list">
          <div>
            <dt>取消原因</dt>
            <dd>{{ CANCEL_REASONS[cancelledOrder.cancelReason] || '—' }}</dd>
          </div>
          <div v-if="cancelledOrder.cancelNote">
            <dt>說明</dt>
            <dd>{{ cancelledOrder.cancelNote }}</dd>
          </div>
          <div>
            <dt>取消時間</dt>
            <dd class="num">{{ formatDateTime(cancelledOrder.cancelledAt) }}</dd>
          </div>
          <div v-if="cancelledOrder.cancelledByName">
            <dt>取消人員</dt>
            <dd>{{ cancelledOrder.cancelledByName }}</dd>
          </div>
          <div v-if="cancelledOrder.cancelEmailStatus">
            <dt>取消通知信</dt>
            <dd>
              {{ CANCEL_EMAIL_LABELS[cancelledOrder.cancelEmailStatus] || cancelledOrder.cancelEmailStatus }}
              <span v-if="cancelledOrder.cancelEmailError" class="mono">（{{ cancelledOrder.cancelEmailError }}）</span>
            </dd>
          </div>
          <div>
            <dt>訂單金額</dt>
            <dd class="num">NT$ {{ Number(cancelledOrder.finalTotal ?? 0).toLocaleString() }}・{{ cancelledOrder.paid ? '已付款' : '未付款' }}</dd>
          </div>
          <div v-if="cancelledOrder.paid">
            <dt>退款</dt>
            <dd>
              {{ REFUND_STATUS_LABELS[cancelledOrder.refundStatus] || '—' }}
              <span v-if="cancelledOrder.refundAmount" class="num">NT$ {{ Number(cancelledOrder.refundAmount).toLocaleString() }}</span>
              <span v-if="cancelledOrder.refundStatus === 'done' && cancelledOrder.refundedAt" class="num">・{{ formatDateTime(cancelledOrder.refundedAt) }}</span>
            </dd>
          </div>
        </dl>
      </section>

      <section class="panel">
        <h2>票券明細</h2>
        <ul v-if="(cancelledOrder.items || []).length" class="product-stats">
          <li v-for="(item, index) in cancelledOrder.items || []" :key="item.id || index">
            <span>{{ item.name }}</span>
            <span class="item-meta">
              <span class="num">× {{ item.quantity }}</span>
              <strong class="num">
                NT$ {{ (Number(item.price || 0) * Number(item.quantity || 0)).toLocaleString() }}
              </strong>
            </span>
          </li>
        </ul>
        <dl class="info-list">
          <div v-if="cancelledOrder.customerName">
            <dt>購票人</dt>
            <dd>{{ cancelledOrder.customerName }}</dd>
          </div>
          <div v-if="cancelledOrder.customerEmail">
            <dt>Email</dt>
            <dd class="mono">{{ cancelledOrder.customerEmail }}</dd>
          </div>
          <div v-if="cancelledOrder.customerPhone">
            <dt>聯絡電話</dt>
            <dd class="mono">{{ cancelledOrder.customerPhone }}</dd>
          </div>
        </dl>
      </section>
    </div>

    <div v-else-if="!order" class="state-screen">
      <p class="eyebrow">CK PARTY NIGHT</p>
      <h1>找不到訂單</h1>
      <p>此訂單不存在</p>

      <button type="button" class="btn" @click="goBack">返回</button>
    </div>

    <div v-else class="detail-content" :aria-busy="loading">
      <div v-if="loadError" class="qr-check danger" role="alert">
        <span>無法更新訂單，目前顯示上次載入的資料。</span>
        <button type="button" :disabled="loading" @click="loadOrder">重新載入</button>
      </div>

      <!-- ---------- heading ---------- -->
      <header class="page-heading">
        <h1>訂單詳情</h1>
        <p class="heading-meta" style="margin-bottom: 2ch;">
          ORDER <span class="mono">{{ order.id }}</span>
        </p>
        <div class="heading-actions">
          <button type="button" class="btn-outline" @click="goBack">返回</button>
        </div>
      </header>

    <!-- ---------- staff: who, what, where it stands, and the actions ---------- -->
      <section class="summary-card" aria-label="訂單摘要">
        <p class="summary-name">{{ order.customerName || '（未填姓名）' }}</p>
        <p v-if="buyerLine" class="summary-meta">{{ buyerLine }}</p>
        <p class="summary-items">{{ itemsText || '尚無票券資料' }}・<span class="num">NT$ {{ Number(order.finalTotal ?? 0).toLocaleString() }}</span></p>
        <div class="summary-actions">
          <button type="button" class="btn-sm" @click="openPrint">列印收據</button>
          <button type="button" class="btn-sm" :disabled="downloadingReceipt" @click="saveReceipt">
            {{ downloadingReceipt ? '產生中…' : '下載收據' }}
          </button>
          <!-- 編輯購票資訊 (src/components/admin/OrderDetailsDialog.vue) -->
          <button
            v-if="auth.isSuperAdmin"
            type="button"
            class="btn-sm"
            :disabled="loading || loadError"
            @click="detailsOpen = true"
          >
            編輯購票資訊…
          </button>
          <!-- 無效訂單 (src/utils/invalidOrders.js): super admins mark or clear it -->
          <button
            v-if="auth.isSuperAdmin && invalid"
            type="button"
            class="btn-sm"
            :disabled="invalidBusy.has(order.id) || loading"
            @click="clearInvalid(order)"
          >
            解除無效
          </button>
          <button
            v-else-if="auth.isSuperAdmin && !order.delivered"
            type="button"
            class="btn-sm danger"
            :disabled="invalidBusy.has(order.id) || loading"
            @click="markInvalid(order)"
          >
            標記無效…
          </button>
          <button
            v-if="auth.isSuperAdmin && !cancelBlockOf(order)"
            type="button"
            class="btn-sm danger"
            :disabled="changingStatus || loading"
            @click="cancelOpen = true"
          >
            取消訂單…
          </button>
          <button
            v-if="canDelete"
            type="button"
            class="btn-sm danger"
            :disabled="deleting || changingStatus || loading"
            @click="removeOrder"
          >
            {{ deleting ? '刪除中…' : '刪除訂單' }}
          </button>
        </div>
      </section>

      <p v-if="invalid" class="qr-check danger" role="alert">
        <span>無效訂單，不得領票<template v-if="invalidLine">・{{ invalidLine }}</template></span>
      </p>
      <p v-else-if="noticePending" class="check-meta" role="status">
        無效訂單通知{{ noticePending.label }}<template v-if="noticePending.inFlight">；寄出後這筆訂單就不能領票</template>
      </p>
      <p v-if="statusError" class="qr-check danger" role="alert">{{ statusError }}</p>
      <p v-if="changingStatus" class="check-meta" role="status">正在更新訂單…</p>

      <div class="status-grid">
        <section class="status-box" :class="order.delivered ? 'good' : 'quiet'" aria-labelledby="pickup-title">
          <h2 id="pickup-title">領票</h2>
          <p class="status-value">{{ order.delivered ? '已領票' : '未領票' }}</p>
          <p v-if="order.deliveryUpdatedByName" class="status-note">
            {{ order.deliveryUpdatedByName }}<template v-if="order.deliveryUpdatedAt">・{{ formatDateTime(order.deliveryUpdatedAt) }}</template>
          </p>
          <button
            v-if="!order.delivered"
            type="button"
            class="btn-sm"
            :disabled="!canMarkDelivered || changingStatus || loading || loadError"
            :title="markDeliveredBlock"
            @click="askDelivery(true)"
          >
            標記已領票
          </button>
          <button
            v-else
            type="button"
            class="btn-sm muted"
            :disabled="!auth.canOverridePickup || changingStatus || loading || loadError"
            :title="auth.canOverridePickup ? '' : '需管理員'"
            @click="askDelivery(false)"
          >
            標記未領票
          </button>
          <p v-if="!order.delivered && markDeliveredBlock" class="status-note">{{ markDeliveredBlock }}</p>
          <!-- the paper tickets handed over; staff who collected it, and admins, may correct them -->
          <TicketSerialBox
            v-if="order.delivered && serialRows.length"
            class="status-serials"
            title="紙本票號"
            compact
            saved
            :rows="serialRows"
            :editable="canEditSerials"
            :busy="savingSerials"
            :error="serialError"
            :warning="serialWarning"
            required
            empty-hint="還沒記錄；輸入交付的票號"
            @change="saveSerials"
          />
        </section>

        <section class="status-box" :class="order.paid || order.complimentary ? 'good' : 'pending'" aria-labelledby="payment-title">
          <h2 id="payment-title">付款</h2>
          <p class="status-value">{{ order.complimentary ? '公關票' : order.paid ? '已付款' : '未付款' }}</p>
          <p v-if="order.paymentUpdatedByName" class="status-note">
            {{ order.paymentUpdatedByName }}<template v-if="order.paymentUpdatedAt">・{{ formatDateTime(order.paymentUpdatedAt) }}</template>
          </p>
          <template v-if="auth.canOverridePickup && !order.complimentary">
            <button v-if="!order.paid" type="button" class="btn-sm" :disabled="changingStatus || loading || loadError" @click="setPaid(true)">
              標記已付款
            </button>
            <button v-else type="button" class="btn-sm muted" :disabled="changingStatus || loading || loadError" @click="setPaid(false)">
              標記未付款
            </button>
          </template>
          <p v-if="order.notices" class="status-note">已寄通知：繳費 {{ noticeCounts.payment }} 次・領票 {{ noticeCounts.pickup }} 次</p>
        </section>
      </div>

      <!-- 標記已領票 / 未領票: the server keeps the reason with the order -->
      <q-dialog v-model="deliveryDialog.open" aria-labelledby="delivery-title">
        <form class="pickup-dialog" @submit.prevent="markDelivered">
          <h2 id="delivery-title">{{ deliveryDialog.delivered ? '標記為已領票？' : '標記為未領票？' }}</h2>
          <p class="dialog-lead">
            {{ deliveryDialog.delivered ? '不經過掃描，直接把這筆訂單標記為已領票。' : '這筆訂單會變回「未領票」，可以再領一次。' }}
          </p>
          <label v-if="deliveryDialog.needsReason" class="dialog-field">
            原因（會記在訂單）
            <input v-model="deliveryDialog.reason" maxlength="500" required>
          </label>
          <!-- 紙本票號: every ticket handed over is recorded -->
          <TicketSerialBox
            v-if="deliveryDialog.delivered && deliverySerialRows.length"
            class="dialog-serials"
            title="交付的紙本票號（必填）"
            :rows="deliverySerialRows"
            required
            :busy="changingStatus"
            empty-hint="輸入交付給購票人的票號"
            @change="deliveryDialog.serials = { ...deliveryDialog.serials, [$event.stack]: $event.serials }"
          />
          <div class="dialog-actions">
            <button type="button" class="dialog-cancel" @click="deliveryDialog.open = false">取消</button>
            <button
              type="submit"
              class="dialog-confirm"
              :class="{ danger: !deliveryDialog.delivered }"
              :disabled="changingStatus || (deliveryDialog.needsReason && !deliveryDialog.reason.trim()) || (deliveryDialog.delivered && deliverySerialsMissing.length > 0) || loading || loadError"
            >
              {{ deliveryDialog.delivered ? '標記已領票' : '標記未領票' }}
            </button>
          </div>
        </form>
      </q-dialog>

      <!-- ---------- buyer info ---------- -->
      <section class="panel">
        <h2>購票資訊</h2>

        <dl class="info-list">
          <div>
            <dt>訂單編號</dt>
            <dd class="mono">{{ order.id }}</dd>
          </div>
          <div>
            <dt>建立時間</dt>
            <dd class="num">{{ formatDateTime(order.createdAt) }}</dd>
          </div>
          <div v-if="order.customerName">
            <dt>購票人</dt>
            <dd>{{ order.customerName }}</dd>
          </div>
          <div v-if="order.customerBirthday">
            <dt>生日（民國）</dt>
            <dd class="num">{{ order.customerBirthday }}</dd>
          </div>
          <div v-if="order.customerEmail">
            <dt>Email</dt>
            <dd class="mono">{{ order.customerEmail }}</dd>
          </div>
          <div v-if="order.customerPhone">
            <dt>聯絡電話</dt>
            <dd class="mono">{{ order.customerPhone }}</dd>
          </div>
          <div v-if="order.complimentary">
            <dt>公關票</dt>
            <dd>{{ guestSourceText(order) }}</dd>
          </div>
          <div v-else-if="order.school">
            <dt>學校</dt>
            <dd>{{ order.school }}</dd>
          </div>
          <div v-if="order.streetSale">
            <dt>路宣登記人</dt>
            <dd>{{ order.promoterName || order.promoterEmail }}</dd>
          </div>
          <div v-if="order.class">
            <dt>班級</dt>
            <dd>{{ order.class }}</dd>
          </div>
          <div v-if="order.number">
            <dt>座號</dt>
            <dd>{{ order.number }}</dd>
          </div>
          <div v-if="order.office">
            <dt>辦公室</dt>
            <dd>{{ order.office }}</dd>
          </div>
          <div v-if="order.detailsUpdatedByName">
            <dt>資料修改</dt>
            <dd>{{ order.detailsUpdatedByName }}・<span class="num">{{ formatDateTime(order.detailsUpdatedAt) }}</span></dd>
          </div>
        </dl>
      </section>

      <!-- ---------- tickets ---------- -->
      <section class="panel">
        <h2>票券明細</h2>

        <ul v-if="(order.items || []).length" class="product-stats">
          <li v-for="(item, index) in order.items || []" :key="item.id || index">
            <span>{{ item.name }}</span>
            <span class="item-meta">
              <span class="num">× {{ item.quantity }}</span>
              <strong class="num">
                NT$ {{ (Number(item.price || 0) * Number(item.quantity || 0)).toLocaleString() }}
              </strong>
            </span>
          </li>
        </ul>
        <p v-else class="panel-copy">尚無票券資料</p>
      </section>

      <!-- ---------- 訂單歷史: every step at the desk and every change ---------- -->
      <OrderHistoryPanel :order-id="order.id" :refresh-key="historyKey" />

      <CancelOrderDialog v-if="auth.isSuperAdmin" v-model="cancelOpen" :orders="[order]" @cancelled="onCancelled" />
      <OrderDetailsDialog v-if="auth.isSuperAdmin" v-model="detailsOpen" :order="order" @saved="onDetailsSaved" @stale="loadOrder" />
      <footer class="page-footer">
        <span>臺北市立建國高級中學班聯會</span>
        <span>CK PARTY NIGHT 2026 · COSMOS</span>
      </footer>
    </div>
  </div>
</template>

<script setup>
import { askConfirm } from 'src/stores/confirm'
// An order as staff see it (/admin/orders/:id, managers and above; the
// router guard): pickup, payment, paper ticket numbers, and for super admins
// editing, 無效訂單 and cancelling. Door staff scan ticket QR codes into it
// (src/utils/qrcode.js). Only staff download this page's code
// (cloudflare/README.md); buyers see theirs on /orders/:id
// (src/pages/OrderDetailPage.vue).
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { guestSourceText } from 'src/data/guests'
import { deleteOrder, updateOrderDelivery, updateOrderPayment, updateOrderSerials } from 'src/services/orderAdminService'
import { CANCEL_EMAIL_LABELS, CANCEL_REASONS, REFUND_STATUS_LABELS } from 'src/data/cancellations'
import { cancelBlockOf, noticeCountsOf } from 'src/utils/cancellations'
import CancelOrderDialog from 'src/components/CancelOrderDialog.vue'
import OrderDetailsDialog from 'src/components/admin/OrderDetailsDialog.vue'
import OrderHistoryPanel from 'src/components/admin/OrderHistoryPanel.vue'
import TicketSerialBox from 'src/components/TicketSerialBox.vue'
import { useOrderDetail } from 'src/composables/useOrderDetail'
import { useAuthStore } from 'src/stores/auth'
import { useScanDeskStore } from 'src/stores/scanDesk'
import { useToastStore } from 'src/stores/toast'
import { formatDateTime } from 'src/utils/datetime'
import { invalidText, isInvalidOrder, pendingNotice } from 'src/utils/invalidOrders'
import { useInvalidOrder } from 'src/composables/useInvalidOrder'
import { getBuyerTypeLabel } from 'src/utils/buyerIdentity'
import { downloadReceipt, printReceipt } from 'src/utils/orderReceipt'
import { duplicatesText, orderStacks, plannedSerials, recordedSerials, savedSerialRows, serialsRequest } from 'src/utils/ticketSerials'
import { missingSerials } from 'src/utils/pickupChecks'

const route = useRoute()
const router = useRouter()

const auth = useAuthStore()
const toast = useToastStore()
// receiving a phone's scans (/admin/scan/desk): 掃描下一張 goes back there
const scanDesk = useScanDeskStore()

const { orderId, order, cancelledOrder, loading, loadError, loadOrder, reset } = useOrderDetail()

const cancelOpen = ref(false)
// 編輯購票資訊 (super admins)
const detailsOpen = ref(false)
const changingStatus = ref(false)
const downloadingReceipt = ref(false)
const statusError = ref('')

// 無效訂單 (src/utils/invalidOrders.js)
const invalid = computed(() => isInvalidOrder(order.value))
const invalidLine = computed(() => invalidText(order.value))
const noticePending = computed(() => pendingNotice(order.value))
const { busy: invalidBusy, mark: markInvalid, clear: clearInvalid } = useInvalidOrder((target, fields) => {
  if (order.value?.id === target.id) order.value = { ...order.value, ...fields }
})

// the ticket code read off the QR code when a phone's own camera app opened
// this page (?c=), passed on to the scan page so the QR code counts there
const scannedCode = String(route.query.c || '')

const itemsText = computed(() => (order.value?.items || []).map((item) => `${item.name} × ${item.quantity}`).join('、'))
// 學生・建國中學 205 班 12 號
const buyerLine = computed(() => {
  const current = order.value
  if (!current) return ''
  const seat = [current.class && `${current.class} 班`, current.number && `${current.number} 號`].filter(Boolean).join(' ')
  return [getBuyerTypeLabel(current), current.complimentary ? guestSourceText(current) : current.school, seat, current.office]
    .filter(Boolean)
    .join('・')
})

// 標記已領票 without the scan page: admins with a reason (kept with the
// order); other staff only with the ticket's QR code, read by the phone's
// camera app that opened this page (?c=). The server checks the same
const codeMatches = computed(() => !!scannedCode && scannedCode === order.value?.ticketCode)
const markDeliveredBlock = computed(() => {
  const current = order.value
  if (!current || current.delivered) return ''
  // updateOrderDelivery refuses it too
  if (isInvalidOrder(current)) return '無效訂單，不得領票'
  if (current.paid !== true && current.complimentary !== true) return '要先標記已付款'
  if (!auth.canOverridePickup && !codeMatches.value) return '需管理員，或用手機相機掃這張票的 QR Code 開啟這頁'
  return ''
})
const canMarkDelivered = computed(() => !markDeliveredBlock.value)

// serials: { [stack]: numbers typed } for the paper tickets handed over
const deliveryDialog = reactive({ open: false, delivered: true, needsReason: true, reason: '', serials: {} })
const deliverySerialRows = computed(() => (order.value ? plannedSerials(order.value, {}, deliveryDialog.serials) : []))
const deliverySerialsMissing = computed(() => missingSerials(deliverySerialRows.value))
function askDelivery(delivered) {
  Object.assign(deliveryDialog, {
    open: true,
    delivered,
    serials: {},
    // with the right QR code, a ticket is collected like at the scan page
    needsReason: !delivered || !codeMatches.value,
    reason: delivered ? '在訂單頁手動標記已領票' : '在訂單頁改回未領票'
  })
}

const noticeCounts = computed(() => noticeCountsOf(order.value))

// 訂單歷史 is read again when the order changes on this page
const historyKey = computed(() => {
  const current = order.value
  if (!current) return ''
  return JSON.stringify([
    current.delivered, current.deliveryUpdatedAt, current.paid, current.paymentUpdatedAt,
    current.ticketSerials, current.detailsUpdatedAt, current.invalid
  ])
})

// 紙本票號 (src/utils/ticketSerials.js): the numbers of the paper tickets
// handed over, by stack. Door staff correct the orders they collected
// themselves, admins any (updateOrderSerials)
const serialRows = computed(() => (order.value ? savedSerialRows(order.value) : []))
const canEditSerials = computed(() => {
  const current = order.value
  return !!current && (auth.isAdmin || (!!current.deliveryUpdatedByUid && current.deliveryUpdatedByUid === auth.user?.uid))
})
const savingSerials = ref(false)
const serialError = ref('')
const serialWarning = ref('')
async function saveSerials({ stack, serials }) {
  const current = order.value
  if (!current || savingSerials.value || !canEditSerials.value) return
  savingSerials.value = true
  serialError.value = ''
  const id = current.id
  const before = recordedSerials(current)
  const wanted = orderStacks(current)
    .map((entry) => ({ stack: entry.stack, serials: entry.stack === stack ? serials : before.find((group) => group.stack === entry.stack)?.serials || [] }))
    .filter((group) => group.serials.length)
  const apply = (ticketSerials) => {
    const { ticketSerials: _old, ...rest } = order.value
    order.value = ticketSerials.length ? { ...rest, ticketSerials } : rest
  }
  try {
    const result = await updateOrderSerials(id, wanted, before)
    if (orderId.value !== id) return
    apply(result.ticketSerials || [])
    serialWarning.value = duplicatesText(result.serialDuplicates || [])
    toast.show(serials.length ? '已更新票號' : '已清除票號')
  } catch (error) {
    console.error(error)
    if (orderId.value !== id) return
    serialError.value = error.message || '票號沒有存到，請再試一次'
    if (Array.isArray(error?.details?.ticketSerials)) apply(error.details.ticketSerials)
  } finally {
    if (orderId.value === id) savingSerials.value = false
  }
}

// 刪除訂單, as on the admin list: only unpaid orders, 公關票 and 路宣 (a
// paid order is cancelled instead, keeping its refund; firestore.rules)
const canDelete = computed(() => {
  const current = order.value
  return auth.isAdmin && !!current && (current.paid !== true || current.complimentary === true || current.streetSale === true)
})
const deleting = ref(false)
async function removeOrder() {
  const current = order.value
  if (!canDelete.value || deleting.value) return
  const hint = current.complimentary || current.streetSale ? '' : '\n刪除只用於重複或誤建的訂單，不會留下紀錄；購票人放棄或逾期請改用「取消訂單」'
  if (!(await askConfirm({ message: `確定要刪除此訂單嗎？\nID: ${current.id}${hint}`, confirmLabel: '刪除訂單', destructive: true }))) return
  deleting.value = true
  try {
    await deleteOrder(current.id)
    toast.show('已刪除訂單')
    router.replace({ name: 'admin' })
  } catch {
    toast.error('刪除失敗')
  } finally {
    deleting.value = false
  }
}

function onDetailsSaved(fields) {
  if (order.value) order.value = { ...order.value, ...fields }
}

function onCancelled({ refundAmount }) {
  toast.show(refundAmount ? `已取消訂單，待退款 NT$ ${refundAmount.toLocaleString()}` : '已取消訂單')
  order.value = null
  loadOrder()
}

// 標記已領票 / 未領票 from the dialog
async function markDelivered() {
  const current = order.value
  const delivered = deliveryDialog.delivered
  if (!current || changingStatus.value || loading.value || loadError.value || Boolean(current.delivered) === delivered) return
  if (delivered ? !canMarkDelivered.value : !auth.canOverridePickup) return
  const reason = deliveryDialog.needsReason ? deliveryDialog.reason.trim() : ''
  if (deliveryDialog.needsReason && !reason) return
  if (delivered && deliverySerialsMissing.value.length) return
  changingStatus.value = true
  statusError.value = ''
  const id = current.id
  try {
    const patch = await updateOrderDelivery(id, delivered, {
      expectedDelivered: Boolean(current.delivered),
      ...(delivered && codeMatches.value ? { ticketCode: scannedCode } : {}),
      ...(reason ? { overrideReason: reason } : {}),
      ...(delivered ? { ticketSerials: serialsRequest(deliverySerialRows.value) } : {})
    })
    if (orderId.value !== id) return
    order.value = { ...order.value, ...patch, delivered }
    deliveryDialog.open = false
    toast.show(delivered ? '已標記為已領票' : '已標記為未領票')
  } catch (error) {
    console.error(error)
    if (orderId.value !== id) return
    statusError.value = error.message || '更新失敗，請重新確認訂單狀態。'
    deliveryDialog.open = false
    await loadOrder()
  } finally {
    if (orderId.value === id) changingStatus.value = false
  }
}

async function setPaid(paid) {
  if (!auth.canOverridePickup || !order.value || changingStatus.value || loading.value || loadError.value || Boolean(order.value.paid) === paid) return
  changingStatus.value = true
  statusError.value = ''
  const id = order.value.id
  try {
    const patch = await updateOrderPayment(id, paid, Boolean(order.value.paid))
    if (orderId.value !== id) return
    order.value = { ...order.value, ...patch }
    toast.show(paid ? '已確認付款' : '已重設為未付款')
  } catch (error) {
    if (orderId.value !== id) return
    statusError.value = error.message || '更新失敗，請重新確認付款狀態。'
    await loadOrder()
  } finally {
    if (orderId.value === id) changingStatus.value = false
  }
}

async function saveReceipt() {
  if (!order.value || downloadingReceipt.value) return
  downloadingReceipt.value = true
  try {
    await downloadReceipt(order.value)
  } catch (error) {
    console.error('PDF generation failed:', error)
    toast.error('收據 PDF 產生失敗，請稍後再試')
  } finally {
    downloadingReceipt.value = false
  }
}

function openPrint() {
  if (order.value && !printReceipt(order.value)) toast.error('無法開啟列印視窗，請確認瀏覽器未封鎖彈出視窗')
}

function goBack() {
  if (window.history.length > 1) {
    router.back()
    return
  }

  // opened straight from a QR scan: go to the admin area, not the shop
  router.push({ name: 'admin' })
}

watch(orderId, () => {
  reset()
  statusError.value = ''
  deliveryDialog.open = false
  changingStatus.value = false
  savingSerials.value = false
  serialError.value = ''
  serialWarning.value = ''
  loadOrder()
}, { immediate: true })
</script>

<style scoped>
@import 'src/css/orderdetailpage.scss';
</style>

<!-- the 標記已領票 / 未領票 dialog -->
<style lang="scss">
@import 'src/css/pickupdialog.scss';
</style>
