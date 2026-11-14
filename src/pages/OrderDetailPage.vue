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
        <p class="eyebrow">CK PARTY NIGHT · CUSTOMER VIEW</p>
        <h1>訂單已取消</h1>
        <p class="heading-meta" style="margin-bottom: 2ch;">
          ORDER <span class="mono">{{ cancelledOrder.id }}</span>
        </p>
        <div class="heading-actions">
          <button type="button" class="btn-outline" @click="goBack">返回</button>
        </div>
      </header>

      <section class="panel" style="border-top: none; margin-top: 0; padding-top: 0;">
        <h2>取消資訊</h2>
        <dl class="info-list">
          <div>
            <dt>取消原因</dt>
            <dd>{{ CANCEL_REASONS[cancelledOrder.cancelReason] || '—' }}</dd>
          </div>
          <div>
            <dt>取消時間</dt>
            <dd class="num">{{ formatDateTime(cancelledOrder.cancelledAt) }}</dd>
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
        <p v-if="cancelledOrder.refundStatus === 'pending'" class="panel-copy">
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
      </section>
    </main>

    <div v-else-if="!order" class="state-screen">
      <p class="eyebrow">CK PARTY NIGHT</p>
      <h1>找不到訂單</h1>
      <p>此訂單不存在，或不是以目前登入的帳號（{{ auth.email }}）訂購</p>

      <button type="button" class="btn" @click="goBack">返回</button>
    </div>

    <main v-else class="detail-content" :aria-busy="loading">
      <div v-if="loadError" class="qr-check danger" role="alert">
        <span>無法更新訂單，目前顯示上次載入的資料。</span>
        <button type="button" :disabled="loading" @click="loadOrder">重新載入</button>
      </div>

      <!-- ---------- heading ---------- -->
      <header class="page-heading">
        <p class="eyebrow">CK PARTY NIGHT</p>
        <h1>訂單詳情</h1>
        <p class="heading-meta" style="margin-bottom: 2ch;">
          ORDER <span class="mono">{{ order.id }}</span>
        </p>
        <div class="heading-actions">
          <button type="button" class="btn-outline" @click="goBack">返回</button>
        </div>
      </header>

      <!-- ---------- the QR code first, then where it stands ---------- -->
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

        <div class="stats-row">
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

      <!-- ---------- event ---------- -->
      <section class="panel">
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

      <div class="order-actions">
        <button
          type="button"
          class="btn-outline"
          :disabled="downloadingReceipt"
          @click="saveReceipt"
        >
          {{ downloadingReceipt ? '產生中...' : '下載收據' }}
        </button>

        <button type="button" class="btn" @click="openPrint">
          列印收據
        </button>
      </div>

      <footer class="page-footer">
        <span>臺北市立建國高級中學班聯會</span>
        <span>CK PARTY NIGHT 2026 · COSMOS</span>
      </footer>
    </main>
  </div>
</template>

<script setup>
// A buyer's own order (/orders/:id). Staff open orders on /admin/orders/:id
// (src/pages/AdminOrderDetailPage.vue), whose code only staff download.
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { EVENT_DATE_LONG, EVENT_VENUE } from 'src/config/app'
import { guestSourceText } from 'src/data/guests'
import { CANCEL_REASONS, REFUND_STATUS_LABELS } from 'src/data/cancellations'
import { useOrderDetail } from 'src/composables/useOrderDetail'
import { useAuthStore } from 'src/stores/auth'
import { useToastStore } from 'src/stores/toast'
import { formatDateTime } from 'src/utils/datetime'
import { buyerInvalidText, isInvalidOrder } from 'src/utils/invalidOrders'
import { downloadReceipt, printReceipt } from 'src/utils/orderReceipt'
import { renderOrderQr } from 'src/utils/qrcode'

const router = useRouter()
const auth = useAuthStore()
const toast = useToastStore()

const qrCanvas = ref(null)
const qrError = ref('')
const downloadingReceipt = ref(false)

const { orderId, order, cancelledOrder, loading, loadError, loadOrder, reset } = useOrderDetail({ onLoaded: renderQr })

// 無效訂單 (src/utils/invalidOrders.js)
const invalid = computed(() => isInvalidOrder(order.value))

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

async function saveReceipt() {
  if (!order.value || downloadingReceipt.value) return
  downloadingReceipt.value = true
  try {
    await downloadReceipt(order.value)
  } catch (error) {
    console.error('PDF generation failed:', error)
    toast.show('收據 PDF 產生失敗，請稍後再試')
  } finally {
    downloadingReceipt.value = false
  }
}

function openPrint() {
  if (order.value && !printReceipt(order.value)) toast.show('無法開啟列印視窗，請確認瀏覽器未封鎖彈出視窗')
}

function goBack() {
  if (window.history.length > 1) {
    router.back()
    return
  }
  router.push('/')
}

watch(orderId, () => {
  reset()
  loadOrder()
}, { immediate: true })
</script>

<style scoped>
@import 'src/css/orderdetailpage.scss';
</style>
