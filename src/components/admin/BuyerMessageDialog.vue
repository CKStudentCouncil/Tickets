<template>
  <!-- 寄信給購票人: one message to one order's buyer (functions/lib/buyerMessages.js) -->
  <q-dialog v-model="open" :persistent="sending" aria-labelledby="buyer-message-title">
    <!-- a div: QDialog only takes clicks on a div child (.q-dialog__inner > div) -->
    <div v-if="order" class="modal notify-modal buyer-message-modal">
      <form novalidate @submit.prevent="send">
        <h2 id="buyer-message-title">{{ kindInfo.title }}</h2>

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
            :rows="kind === 'invalid' ? 11 : 6"
            :maxlength="BUYER_MESSAGE_LIMITS.message"
            placeholder="例如：您的訂單尚未繳費，請於 11/20（五）中午到建中夢紅樓一樓繳費"
          />
        </label>
        <p v-if="kind === 'invalid'" class="preview-count">已填入範本，請視情況修改內容</p>

        <p class="preview-count">信中會附上訂單編號；寄出後會加入寄送佇列，約一分鐘內送出，無法收回</p>
        <p v-if="error" class="message-error" role="alert">{{ error }}</p>

        <div class="notify-actions">
          <button type="submit" class="btn" :disabled="sending || !form.message.trim()">
            {{ sending ? '寄送中…' : '寄出' }}
          </button>
          <button type="button" class="btn-outline" :disabled="sending" @click="open = false">取消</button>
        </div>
      </form>
    </div>
  </q-dialog>
</template>

<script setup>
import { askConfirm } from 'src/stores/confirm'
// 寄信給購票人, from the admin order list (AdminPage), and 無效訂單通知 from
// 同名同生日 or 姓名異常 (OrderCancelPage, kind 'invalid', which starts from
// the template for its reason). Open it with v-model and the order to write about.
import { computed, reactive, ref, watch } from 'vue'
import { createRequestId } from 'src/services/orderService'
import { sendBuyerMessage } from 'src/services/orderAdminService'
import { BUYER_MESSAGE_KINDS, BUYER_MESSAGE_LIMITS, defaultBuyerSubject } from 'src/data/buyerMessages'
import { useToastStore } from 'src/stores/toast'

const props = defineProps({
  order: { type: Object, default: null },
  // 'message' | 'invalid' (src/data/buyerMessages.js)
  kind: { type: String, default: 'message' },
  // the 無效訂單通知 template: 'same' (同名同生日) | 'name' (姓名異常)
  reason: { type: String, default: 'same' }
})

const kindInfo = computed(() => BUYER_MESSAGE_KINDS[props.kind] || BUYER_MESSAGE_KINDS.message)

// 銷售條款 第二條第八款 (src/pages/SalesPolicyPage.vue); the footer of the
// email has the council's address
function invalidTemplate(order) {
  return [
    '親愛的購票者您好：',
    '',
    `經系統比對，您的訂單（票券編號：${order.id}）與其他帳號的訂單姓名及生日相同，疑似同一人以多個帳號購票。`,
    '',
    '依銷售條款第二條第八款，票券每人限購數量以購票人本人計算，不因使用不同之電子郵件或他人名義訂購而重新計算；規避限購者，本會得取消超出限購數量之訂單。',
    '',
    `如您並非同一人（例如同名同生日），或有其他需要說明之處，請於 5 日內來信 ckhssc@gl.ck.tp.edu.tw，並附上票券編號；逾期未說明者，本訂單將視為無效並予以取消。`,
    '',
    '建國中學班聯會'
  ].join('\n')
}

// 銷售條款 第七條 (真實姓名), for 姓名異常
function strangeNameTemplate(order) {
  const name = String(order.customerName || '').trim()
  return [
    '親愛的購票者您好：',
    '',
    `經系統檢查，您的訂單（票券編號：${order.id}）所填之購票人姓名${name ? `「${name}」` : '為空白'}，疑似並非真實姓名。`,
    '',
    '依銷售條款第七條，購票人應提供真實、正確且完整之訂購資訊，包括姓名；提供虛偽資料者，本會得取消該訂單並拒絕交付票券。',
    '',
    `如您所填確為本人真實姓名（例如原住民族或外籍人士之姓名），或需更正為與身分證件相同之姓名，請於 5 日內來信 ckhssc@gl.ck.tp.edu.tw，並附上票券編號；逾期未說明者，本訂單將視為無效並予以取消。`,
    '',
    '建國中學班聯會'
  ].join('\n')
}

const templateOf = (order) => (props.reason === 'name' ? strangeNameTemplate(order) : invalidTemplate(order))
const open = defineModel({ type: Boolean, default: false })
// sent(order, result): queued; result is sendBuyerMessage's
const emit = defineEmits(['sent'])

const toast = useToastStore()

const form = reactive({ subject: '', message: '' })
const sending = ref(false)
const error = ref('')
// one id per message written, so a retry after a lost reply queues it once
let requestId = ''
// the kind and order the text being written is for: reopening for them keeps it
let draftKey = ''

// the subject the server gives a mail sent without one
const defaultSubject = computed(() => defaultBuyerSubject(props.order?.id || '', props.kind))

function reset() {
  const order = props.order
  Object.assign(form, { subject: '', message: props.kind === 'invalid' && order ? templateOf(order) : '' })
  requestId = ''
}

watch(open, (opened) => {
  if (!opened) return
  error.value = ''
  const draft = `${props.kind}|${props.reason}|${props.order?.id || ''}`
  if (draft !== draftKey) reset()
  draftKey = draft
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
  if (!(await askConfirm({ message: `確定要寄送${props.kind === 'invalid' ? '無效訂單通知' : '信件'}給 ${order.customerEmail} 嗎？寄出後無法收回`, confirmLabel: '寄出', destructive: true }))) return

  sending.value = true
  error.value = ''
  try {
    if (!requestId) requestId = createRequestId()
    const result = await sendBuyerMessage(order.id, { ...form, kind: props.kind }, requestId)
    emit('sent', order, result)
    reset()
    draftKey = ''
    open.value = false
    toast.show(`已將${props.kind === 'invalid' ? '無效訂單通知' : '信件'}加入寄送佇列：${order.customerEmail}`)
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
