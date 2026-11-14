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
    <main v-else-if="!order && cancelledOrder" class="detail-content">
      <header class="page-heading">
        <p class="eyebrow">
          CK PARTY NIGHT · {{ isAdminView ? 'STAFF VIEW' : 'CUSTOMER VIEW' }}
        </p>
        <h1>訂單已取消</h1>
        <p class="heading-meta" style="margin-bottom: 2ch;">
          ORDER <span class="mono">{{ cancelledOrder.id }}</span>
        </p>
        <div class="heading-actions">
          <button type="button" class="btn-outline" @click="goBack">返回</button>
          <button
            v-if="isAdminView"
            type="button"
            class="btn"
            @click="router.push({ name: scanDesk.active ? 'admin-scan-desk' : 'admin-scan' })"
          >
            {{ scanDesk.active ? '回到電腦領票' : '回到領票' }}
          </button>
        </div>
      </header>

      <p v-if="isAdminView" class="qr-check danger cancelled-alert" role="alert">
        ⚠ 此訂單已取消，QR Code 已失效，不得領票
      </p>

      <section class="panel" :style="isAdminView ? '' : 'border-top: none; margin-top: 0; padding-top: 0;'">
        <h2>取消資訊</h2>
        <dl class="info-list">
          <div>
            <dt>取消原因</dt>
            <dd>{{ CANCEL_REASONS[cancelledOrder.cancelReason] || '—' }}</dd>
          </div>
          <div v-if="isAdminView && cancelledOrder.cancelNote">
            <dt>說明</dt>
            <dd>{{ cancelledOrder.cancelNote }}</dd>
          </div>
          <div>
            <dt>取消時間</dt>
            <dd class="num">{{ formatDateTime(cancelledOrder.cancelledAt) }}</dd>
          </div>
          <div v-if="isAdminView && cancelledOrder.cancelledByName">
            <dt>取消人員</dt>
            <dd>{{ cancelledOrder.cancelledByName }}</dd>
          </div>
          <div v-if="isAdminView && cancelledOrder.cancelEmailStatus">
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
        <p v-if="!isAdminView && cancelledOrder.refundStatus === 'pending'" class="panel-copy">
          退款將依主辦單位公告之時間、地點及方式辦理；如有疑問請聯繫建國中學班聯會
        </p>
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
        <dl v-if="isAdminView" class="info-list">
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
    </main>

    <div v-else-if="!order" class="state-screen">
      <p class="eyebrow">CK PARTY NIGHT</p>
      <h1>找不到訂單</h1>
      <p v-if="isAdminView">此訂單不存在</p>
      <p v-else>此訂單不存在，或不是以目前登入的帳號（{{ auth.email }}）訂購</p>

      <button type="button" class="btn" @click="goBack">返回</button>
    </div>

    <main v-else class="detail-content" :aria-busy="loading">
      <div v-if="loadError" class="qr-check danger" role="alert">
        <span>無法更新訂單，目前顯示上次載入的資料。</span>
        <button type="button" :disabled="loading" @click="loadOrder">重新載入</button>
      </div>

      <!-- ---------- heading ---------- -->
      <header class="page-heading">
        <p v-if="!isAdminView" class="eyebrow">CK PARTY NIGHT</p>
        <h1>訂單詳情</h1>
        <p class="heading-meta" style="margin-bottom: 2ch;">
          ORDER <span class="mono">{{ order.id }}</span>
        </p>
        <div class="heading-actions">
          <button type="button" class="btn-outline" @click="goBack">返回</button>
        </div>
      </header>

      <!-- ---------- staff: who, what, where it stands, and the actions ---------- -->
      <template v-if="isAdminView">
        <section class="summary-card" aria-label="訂單摘要">
          <p class="summary-name">{{ order.customerName || '（未填姓名）' }}</p>
          <p v-if="buyerLine" class="summary-meta">{{ buyerLine }}</p>
          <p class="summary-items">{{ itemsText || '尚無票券資料' }}・<span class="num">NT$ {{ Number(order.finalTotal ?? 0).toLocaleString() }}</span></p>
          <div class="summary-actions">
            <button type="button" class="btn-sm" @click="printReceipt">列印收據</button>
            <button type="button" class="btn-sm" :disabled="downloadingReceipt" @click="downloadReceipt">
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
              :disabled="!auth.isAdmin || changingStatus || loading || loadError"
              :title="auth.isAdmin ? '' : '需管理員'"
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
            <template v-if="auth.isAdmin && !order.complimentary">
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
      </template>

      <!-- ---------- buyer: the QR code first, then where it stands ---------- -->
      <template v-else>
        <section class="panel" style="border-top: none; margin-top: 0; padding-top: 0;">
          <h2>訂單 QR Code</h2>
          <p class="panel-copy">{{ invalid ? '這筆訂單是無效訂單，QR Code 已停用' : '領票時請出示此 QR Code 給工作人員掃描' }}</p>

          <!-- 無效訂單: no QR code to show at the desk -->
          <div v-if="invalid" class="order-qr-card invalid-card" role="alert">
            <p class="invalid-card-title">無效訂單</p>
            <p class="invalid-card-text">{{ buyerInvalidText(order) }}</p>
          </div>

          <div v-else class="order-qr-card">
            <div class="qr-canvas-wrapper">
              <canvas
                ref="qrCanvas"
                class="order-qr"
                width="220"
                height="220"
                role="img"
                :aria-label="`訂單 ${order.id} 的領票 QR Code`"
              />
            </div>

            <p v-if="qrError" role="alert">{{ qrError }}</p>
            <button v-if="qrError" type="button" class="btn" @click="renderQr">
              重新產生 QR Code
            </button>
          </div>

          <div class="status-chips">
            <span class="status-chip" :class="order.paid ? 'good' : 'pending'">{{ order.paid ? '已付款' : '未付款' }}</span>
            <span class="status-chip" :class="order.delivered ? 'good' : 'quiet'">{{ order.delivered ? '已領票' : '未領票' }}</span>
          </div>
        </section>
      </template>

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
          <div v-if="isAdminView && order.detailsUpdatedByName">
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

        <div v-if="!isAdminView" class="stats-row">
          <div class="stat">
            <div>應付總額</div>
            <div class="num accent">NT$ {{ Number(order.finalTotal ?? 0).toLocaleString() }}</div>
          </div>
          <div class="stat">
            <div>付款狀態</div>
            <div class="num">{{ order.paid ? '已付款' : '未付款' }}</div>
          </div>
          <div class="stat">
            <div>領票狀態</div>
            <div class="num">{{ order.delivered ? '已領票' : '未領票' }}</div>
          </div>
        </div>
      </section>

      <!-- ---------- 訂單歷史: every step at the desk and every change ---------- -->
      <OrderHistoryPanel v-if="isAdminView" :order-id="order.id" :refresh-key="historyKey" />

      <!-- ---------- event ---------- -->
      <section v-if="!isAdminView" class="panel">
        <h2>活動資訊</h2>

        <dl class="info-list">
          <div>
            <dt>活動</dt>
            <dd>CK PARTY NIGHT</dd>
          </div>
          <div>
            <dt>日期</dt>
            <dd>{{ EVENT_DATE_LONG }}</dd>
          </div>
          <div>
            <dt>地點</dt>
            <dd>{{ EVENT_VENUE }}</dd>
          </div>
        </dl>

        <p class="panel-copy">
          請依主辦單位公告之方式及時間辦理領票。入場須使用紙本票券方可入場。
        </p>
      </section>

      <div v-if="!isAdminView" class="order-actions">
        <button
          type="button"
          class="btn-outline"
          :disabled="downloadingReceipt"
          @click="downloadReceipt"
        >
          {{ downloadingReceipt ? '產生中...' : '下載收據' }}
        </button>

        <button type="button" class="btn" @click="printReceipt">
          列印收據
        </button>
      </div>

      <CancelOrderDialog v-if="isAdminView && auth.isSuperAdmin" v-model="cancelOpen" :orders="[order]" @cancelled="onCancelled" />
      <OrderDetailsDialog v-if="isAdminView && auth.isSuperAdmin" v-model="detailsOpen" :order="order" @saved="onDetailsSaved" @stale="loadOrder" />
      <footer class="page-footer">
        <span>臺北市立建國高級中學班聯會</span>
        <span>CK PARTY NIGHT 2026 · COSMOS</span>
      </footer>
    </main>
  </div>
</template>

<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { EVENT_DATE_LONG, EVENT_VENUE } from 'src/config/app'
import { guestSourceText } from 'src/data/guests'
import { deleteOrder, fetchCancelledOrder, fetchOrder, updateOrderDelivery, updateOrderPayment, updateOrderSerials } from 'src/services/orderService'
import { CANCEL_EMAIL_LABELS, CANCEL_REASONS, REFUND_STATUS_LABELS } from 'src/data/cancellations'
import { cancelBlockOf, noticeCountsOf } from 'src/utils/cancellations'
import CancelOrderDialog from 'src/components/CancelOrderDialog.vue'
import OrderDetailsDialog from 'src/components/admin/OrderDetailsDialog.vue'
import OrderHistoryPanel from 'src/components/admin/OrderHistoryPanel.vue'
import TicketSerialBox from 'src/components/TicketSerialBox.vue'
import { useAuthStore } from 'src/stores/auth'
import { useScanDeskStore } from 'src/stores/scanDesk'
import { useToastStore } from 'src/stores/toast'
import { formatDateTime } from 'src/utils/datetime'
import { buyerInvalidText, invalidText, isInvalidOrder, pendingNotice } from 'src/utils/invalidOrders'
import { useInvalidOrder } from 'src/composables/useInvalidOrder'
import { withTimeout } from 'src/utils/withTimeout'
import { getBuyerTypeLabel } from 'src/utils/buyerIdentity'
import { escapeHtml } from 'src/utils/text'
import { downloadElementAsPdf } from 'src/utils/pdf'
import { renderOrderQr } from 'src/utils/qrcode'
import { duplicatesText, orderStacks, plannedSerials, recordedSerials, savedSerialRows, serialsRequest } from 'src/utils/ticketSerials'
import { missingSerials } from 'src/utils/pickupChecks'

// Styles for the plain receipt used by both the print window and the PDF,
// all scoped to .receipt-doc
const RECEIPT_STYLES = `
  .receipt-doc,
  .receipt-doc * {
    box-sizing: border-box;
  }

  .receipt-doc {
    width: 100%;
    max-width: 760px;
    margin: 0 auto;
    background: #fff;
    color: #111;
    font-family:
      Arial,
      "Noto Sans TC",
      sans-serif;
    line-height: 1.4;
  }

  /* the PDF copy sits on the site page, so undo Quasar's heading type */
  .receipt-doc h1,
  .receipt-doc h2 {
    font-weight: 700;
    line-height: 1.3;
    letter-spacing: normal;
  }

  .receipt-doc .head {
    display: flex;
    justify-content: space-between;
    gap: 24px;
    padding-bottom: 24px;
    border-bottom: 2px solid #111;
  }

  .receipt-doc .eyebrow {
    margin-bottom: 8px;
    font-size: 11px;
    letter-spacing: .16em;
    text-transform: uppercase;
  }

  .receipt-doc h1 {
    margin: 0;
    font-size: 28px;
  }

  .receipt-doc .order-id {
    text-align: right;
    font-size: 12px;
    color: #555;
  }

  .receipt-doc .section {
    padding: 24px 0;
    border-bottom: 1px solid #ccc;
  }

  .receipt-doc .section h2 {
    margin: 0 0 16px;
    font-size: 15px;
  }

  .receipt-doc .info {
    display: grid;
    grid-template-columns: 120px 1fr;
    gap: 8px 16px;
    font-size: 13px;
  }

  .receipt-doc .info .label {
    color: #666;
  }

  .receipt-doc table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }

  .receipt-doc th,
  .receipt-doc td {
    padding: 10px 0;
    border-bottom: 1px solid #ddd;
    text-align: left;
  }

  .receipt-doc th {
    font-size: 11px;
    color: #666;
  }

  .receipt-doc .center {
    text-align: center;
  }

  .receipt-doc .right {
    text-align: right;
  }

  .receipt-doc .sub {
    margin-top: 4px;
    color: #666;
    font-size: 11px;
  }

  .receipt-doc .total {
    display: flex;
    justify-content: space-between;
    padding-top: 18px;
    font-size: 18px;
    font-weight: 700;
  }

  .receipt-doc .note {
    margin-top: 24px;
    padding: 16px;
    background: #f5f5f5;
    font-size: 11px;
    line-height: 1.7;
  }

  .receipt-doc .footer {
    display: flex;
    justify-content: space-between;
    margin-top: 32px;
    padding-top: 14px;
    border-top: 1px solid #111;
    font-size: 10px;
    color: #666;
  }
`

const route = useRoute()
const router = useRouter()

const auth = useAuthStore()
const toast = useToastStore()
// receiving a phone's scans (/admin/scan/desk): 掃描下一張 goes back there
const scanDesk = useScanDeskStore()

const loading = ref(true)
const order = ref(null)
// the order when it is no longer in `orders` but in cancelledOrders
const cancelledOrder = ref(null)
const cancelOpen = ref(false)
// 編輯購票資訊 (super admins)
const detailsOpen = ref(false)
const qrCanvas = ref(null)
const loadError = ref(false)
const qrError = ref('')
const changingStatus = ref(false)
const downloadingReceipt = ref(false)
const statusError = ref('')
let loadSequence = 0
// past this, the page offers 重新載入 instead of 載入訂單中… for good
const LOAD_TIMEOUT_MS = 15000

const orderId = computed(() => String(route.params.id || ''))

// /admin/orders/:id is only reachable by managers (router guard)
const isAdminView = computed(() => route.name === 'admin-order-detail' && auth.isManager)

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
  if (!auth.isAdmin && !codeMatches.value) return '需管理員，或用手機相機掃這張票的 QR Code 開啟這頁'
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
  return !!current && isAdminView.value && (auth.isAdmin || (!!current.deliveryUpdatedByUid && current.deliveryUpdatedByUid === auth.user?.uid))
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
  if (!window.confirm(`確定要刪除此訂單嗎？\nID: ${current.id}${hint}`)) return
  deleting.value = true
  try {
    await deleteOrder(current.id)
    toast.show('已刪除訂單')
    router.replace({ name: 'admin' })
  } catch {
    toast.show('刪除失敗')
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

async function loadOrder() {
  const sequence = ++loadSequence
  const id = orderId.value
  loading.value = true
  loadError.value = false

  try {
    // staff can read any order, a buyer only their own (firestore.rules);
    // a cancelled one moved to cancelledOrders, where the same holds
    const result = await withTimeout(fetchOrder(id), LOAD_TIMEOUT_MS)
    const cancelled = result ? null : await withTimeout(fetchCancelledOrder(id), LOAD_TIMEOUT_MS)
    if (sequence !== loadSequence) return

    order.value = result ? { ...result, delivered: Boolean(result.delivered) } : null
    cancelledOrder.value = cancelled
  } catch (error) {
    console.error('Failed to load order:', error)
    if (sequence !== loadSequence) return
    loadError.value = true
  } finally {
    if (sequence === loadSequence) loading.value = false
  }

  if (sequence === loadSequence && order.value) await renderQr()
}

async function renderQr() {
  qrError.value = ''
  if (!order.value) return
  await nextTick()

  try {
    if (qrCanvas.value) await renderOrderQr(qrCanvas.value, order.value)
  } catch (error) {
    console.error(`QR Code 產生失敗：${order.value.id}`, error)
    qrError.value = '目前無法產生 QR Code，請重新產生。'
  }
}

// 標記已領票 / 未領票 from the dialog
async function markDelivered() {
  const current = order.value
  const delivered = deliveryDialog.delivered
  if (!isAdminView.value || !current || changingStatus.value || loading.value || loadError.value || Boolean(current.delivered) === delivered) return
  if (delivered ? !canMarkDelivered.value : !auth.isAdmin) return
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
  if (!auth.isAdmin || !order.value || changingStatus.value || loading.value || loadError.value || Boolean(order.value.paid) === paid) return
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

function buildReceiptMarkup() {
  if (!order.value) {
    return ''
  }

  const currentOrder = order.value

  const items = (
    currentOrder.items || []
  )
    .map((item) => {
      const quantity =
        Number(item.quantity || 0)

      const price =
        Number(item.price || 0)

      const subtotal =
        quantity * price

      return `
        <tr>
          <td>
            ${escapeHtml(item.name)}
          </td>

          <td class="center">
            ${quantity}
          </td>

          <td class="right">
            NT$ ${subtotal.toLocaleString()}
          </td>
        </tr>
      `
    })
    .join('')

  const total = Number(currentOrder.finalTotal || 0)
  const buyerName = currentOrder.customerName || '—'
  const email = currentOrder.customerEmail || '—'
  const phone = currentOrder.customerPhone || '—'

  return `
  <div class="receipt-doc">
    <div class="head">
      <div>
        <div class="eyebrow">
          CK PARTY NIGHT
        </div>

        <h1>購票收據</h1>
      </div>

      <div class="order-id">
        <div>訂單編號</div>

        <strong>
          ${escapeHtml(
            currentOrder.id
          )}
        </strong>
      </div>
    </div>

    <div class="section">
      <h2>購票資訊</h2>

      <div class="info">
        <div class="label">購票人</div>
        <div>
          ${escapeHtml(buyerName)}
        </div>

        <div class="label">Email</div>
        <div>
          ${escapeHtml(email)}
        </div>

        <div class="label">聯絡電話</div>
        <div>
          ${escapeHtml(phone)}
        </div>

        <div class="label">學校</div>
        <div>
          ${escapeHtml(currentOrder.school || '—')}
        </div>
${
  currentOrder.class
    ? `
        <div class="label">班級 / 座號</div>
        <div>
          ${escapeHtml(currentOrder.class)} / ${escapeHtml(currentOrder.number || '—')}
        </div>
`
    : ''
}${
  currentOrder.office
    ? `
        <div class="label">辦公室</div>
        <div>
          ${escapeHtml(currentOrder.office)}
        </div>
`
    : ''
}
        <div class="label">建立時間</div>
        <div>
          ${escapeHtml(
            formatDateTime(
              currentOrder.createdAt
            )
          )}
        </div>

        <div class="label">領票狀態</div>
        <div>
          ${
            currentOrder.delivered
              ? '已領票'
              : '未領票'
          }
        </div>
      </div>
    </div>

    <div class="section">
      <h2>票券明細</h2>

      <table>
        <thead>
          <tr>
            <th>票券</th>
            <th class="center">
              數量
            </th>
            <th class="right">
              小計
            </th>
          </tr>
        </thead>

        <tbody>
          ${items}
        </tbody>
      </table>

      <div class="total">
        <span>應付總額</span>

        <span>
          NT$ ${total.toLocaleString()}
        </span>
      </div>
    </div>

    <div class="section">
      <h2>活動資訊</h2>

      <div class="info">
        <div class="label">活動</div>
        <div>CK PARTY NIGHT</div>

        <div class="label">日期</div>
        <div>${EVENT_DATE_LONG}</div>

        <div class="label">地點</div>
        <div>${EVENT_VENUE}</div>
      </div>
    </div>

    <div class="note">
      請依主辦單位公告之方式及時間辦理領票。
      入場時請依現場工作人員指示出示相關購票資訊。
    </div>

    <div class="footer">
      <span>
        臺北市立建國高級中學班聯會
      </span>

      <span>
        CK PARTY NIGHT 2026
      </span>
    </div>
  </div>
`
}

function buildReceiptHtml() {
  return `
<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<title>CK PARTY NIGHT 購票收據</title>

<style>
  body {
    margin: 0;
    padding: 40px;
    background: #fff;
  }

  @media print {
    body {
      padding: 0;
    }
  }

${RECEIPT_STYLES}</style>
</head>

<body>
${buildReceiptMarkup()}</body>
</html>
  `
}

async function downloadReceipt() {
  if (!order.value || downloadingReceipt.value) {
    return
  }

  downloadingReceipt.value = true

  // html2pdf renders a copy of this off-page element; every rule in
  // RECEIPT_STYLES is scoped to .receipt-doc so nothing leaks onto the page
  const element = document.createElement('div')
  element.innerHTML = `<style>${RECEIPT_STYLES}</style>${buildReceiptMarkup()}`

  try {
    await downloadElementAsPdf(element, `CK-PARTY-NIGHT-${order.value.id}.pdf`)
  } catch (error) {
    console.error('PDF generation failed:', error)
    toast.show('收據 PDF 產生失敗，請稍後再試')
  } finally {
    downloadingReceipt.value = false
  }
}

function printReceipt() {
  if (!order.value) {
    return
  }

  const html = buildReceiptHtml()

  const printWindow =
    window.open(
      '',
      '_blank',
      'width=900,height=900'
    )

  if (!printWindow) {
    toast.show(
      '無法開啟列印視窗，請確認瀏覽器未封鎖彈出視窗'
    )

    return
  }

  printWindow.document.open()
  printWindow.document.write(html)
  printWindow.document.close()

  printWindow.focus()

  setTimeout(() => {
    printWindow.print()
  }, 300)
}

function goBack() {
  if (window.history.length > 1) {
    router.back()
    return
  }

  // opened straight from a QR scan: go to the admin area, not the shop
  router.push(isAdminView.value ? { name: 'admin' } : '/')
}

watch(orderId, () => {
  order.value = null
  cancelledOrder.value = null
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

<!-- the 重設為未領票 dialog -->
<style lang="scss">
@import 'src/css/pickupdialog.scss';
</style>
