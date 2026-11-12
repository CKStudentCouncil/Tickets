<template>
  <!-- 寄信給購票人: one message to one order's buyer (functions/lib/buyerMessages.js) -->
  <q-dialog v-model="open" :persistent="sending" aria-labelledby="buyer-message-title">
    <form v-if="order" class="modal notify-modal buyer-message-modal" novalidate @submit.prevent="send">
      <h2 id="buyer-message-title">寄信給購票人</h2>

      <dl class="message-to">
        <dt>收件人</dt>
        <dd>{{ order.customerName || '—' }}・{{ order.customerEmail }}</dd>
        <dt>訂單</dt>
        <dd class="mono">{{ order.id }}</dd>
      </dl>

      <label class="field">
        <span>主旨（選填）</span>
        <input
          v-model="form.subject"
          type="text"
          :maxlength="BUYER_MESSAGE_LIMITS.subject"
          :placeholder="defaultSubject"
        >
      </label>

      <label class="field">
        <span>信件內容</span>
        <textarea
          v-model="form.message"
          rows="6"
          :maxlength="BUYER_MESSAGE_LIMITS.message"
          placeholder="例如：您的訂單尚未繳費，請於 11/20（五）中午到建中夢紅樓一樓繳費"
        />
      </label>

      <p class="preview-count">信中會附上訂單編號；寄出後會加入寄送佇列，約一分鐘內送出，無法收回</p>
      <p v-if="error" class="message-error" role="alert">{{ error }}</p>

      <div class="notify-actions">
        <button type="submit" class="btn" :disabled="sending || !form.message.trim()">
          {{ sending ? '寄送中…' : '寄出' }}
        </button>
        <button type="button" class="btn-outline" :disabled="sending" @click="open = false">取消</button>
      </div>
    </form>
  </q-dialog>
</template>

<script setup>
// 寄信給購票人, from the admin order list (AdminPage) and 違規訂單查詢
// (SamePersonPage). Open it with v-model and the order to write about.
import { computed, reactive, ref, watch } from 'vue'
import { BUYER_MESSAGE_LIMITS, createRequestId, sendBuyerMessage } from 'src/services/orderService'
import { useToastStore } from 'src/stores/toast'

const props = defineProps({
  order: { type: Object, default: null }
})
const open = defineModel({ type: Boolean, default: false })

const toast = useToastStore()

const form = reactive({ subject: '', message: '' })
const sending = ref(false)
const error = ref('')
// one id per message written, so a retry after a lost reply queues it once
let requestId = ''
// the order the text being written is for: reopening for it keeps the text
let draftOrderId = ''

const defaultSubject = computed(() => `【建中舞會購票系統】通知 - 票券編號：${props.order?.id || ''}`)

function reset() {
  Object.assign(form, { subject: '', message: '' })
  requestId = ''
}

watch(open, (opened) => {
  if (!opened) return
  error.value = ''
  if (props.order?.id !== draftOrderId) reset()
  draftOrderId = props.order?.id || ''
})

watch([() => form.subject, () => form.message], () => {
  // changed text is another message
  requestId = ''
})

async function send() {
  const order = props.order
  if (!order || sending.value) return
  if (!form.message.trim()) {
    error.value = '請填寫信件內容'
    return
  }
  if (!window.confirm(`確定要寄信給 ${order.customerEmail} 嗎？寄出後無法收回`)) return

  sending.value = true
  error.value = ''
  try {
    if (!requestId) requestId = createRequestId()
    await sendBuyerMessage(order.id, { ...form }, requestId)
    reset()
    draftOrderId = ''
    open.value = false
    toast.show(`已將信件加入寄送佇列：${order.customerEmail}`)
  } catch (err) {
    // the server's own words for what it refused; otherwise the mail may or
    // may not be queued, and sending again with the same id queues it once
    const refused = ['functions/invalid-argument', 'functions/not-found', 'functions/failed-precondition']
    error.value = err?.code === 'functions/permission-denied'
      ? '沒有權限寄信給購票人'
      : refused.includes(err?.code) && err.message
        ? err.message
        : '寄送狀態尚未確認，請再按一次寄出（不會重複寄送）'
  } finally {
    sending.value = false
  }
}
</script>

<style scoped>
@import 'src/css/admin-buttons.scss';
@import 'src/css/adminpage.scss';

.buyer-message-modal {
  width: min(100%, 560px);
}

.buyer-message-modal .field + .field {
  margin-top: 18px;
}

.message-to {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 8px 16px;
  margin: 0 0 24px;
  padding: 14px 16px;
  border: 1px solid var(--line-soft);
  font-size: 14px;
}

.message-to dt {
  color: rgba(242, 240, 233, 0.55);
}

.message-to dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.message-error {
  margin: 12px 0 0;
  color: var(--danger);
  font-size: 13px;
}
</style>
