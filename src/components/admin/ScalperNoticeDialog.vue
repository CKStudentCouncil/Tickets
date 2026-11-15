<template>
  <!-- 黃牛票通知: one mail to one 黃牛紀錄's buyer (functions/lib/scalperNotices.js) -->
  <q-dialog v-model="open" :persistent="sending" aria-labelledby="scalper-notice-title">
    <!-- a div: QDialog only takes clicks on a div child (.q-dialog__inner > div) -->
    <div v-if="report" class="modal notify-modal scalper-notice-modal">
      <form novalidate @submit.prevent="send">
        <h2 id="scalper-notice-title">寄送黃牛票通知</h2>
        <p class="preview-count">寄給這筆紀錄的訂購人（加價轉售的人），不是向黃牛買票的人</p>

        <dl class="message-to">
          <dt>收件人</dt>
          <dd>{{ report.customerName || '—' }}・{{ noticeAddress(report) }}</dd>
          <dt>訂單</dt>
          <dd class="mono">{{ orderLine(report) || '—' }}</dd>
        </dl>
        <p v-if="report.orderId" class="preview-count warn">
          寄出後，訂單 {{ report.orderId }} 會成為無效訂單、無法領票；如有誤會，總召可在訂單頁解除無效
        </p>
        <p v-else class="preview-count">這筆紀錄沒有連結訂單，寄出後不會有訂單變成無效</p>
        <p v-if="wasNotified(report)" class="preview-count warn">{{ noticeState(report).text }}；再寄會多收到一封</p>

        <label class="field">
          <span>主旨（選填）</span>
          <input
            v-model="form.subject"
            type="text"
            :maxlength="BUYER_MESSAGE_LIMITS.subject"
            :placeholder="defaultScalperSubject(report.orderId)"
          >
        </label>

        <label class="field">
          <span>信件內容</span>
          <textarea v-model="form.message" rows="12" :maxlength="BUYER_MESSAGE_LIMITS.message" />
        </label>
        <p class="preview-count">已填入範本與這筆紀錄的票券編號、票號，請視情況修改</p>

        <p class="preview-count">寄出後會加入寄送佇列，約一分鐘內送出；送出前把紀錄改為已排除或刪除可取消</p>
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
// 黃牛票通知, from a 疑似黃牛 or 確認黃牛 row on 黃牛紀錄 (ScalperPage): open
// it with v-model and the record to write to. One letter at a time, so each
// is read before it goes; it starts from the template for the record's
// status with its order and ticket numbers filled in.
import { reactive, ref, watch } from 'vue'
import { createRequestId } from 'src/services/orderService'
import { sendScalperNotice } from 'src/services/scalperService'
import { BUYER_MESSAGE_LIMITS } from 'src/data/buyerMessages'
import {
  defaultScalperSubject,
  fillNotice,
  noticeAddress,
  noticeState,
  orderLine,
  scalperNoticeTemplate,
  wasNotified
} from 'src/utils/scalperNotices'
import { useToastStore } from 'src/stores/toast'

const props = defineProps({
  report: { type: Object, default: null }
})

const open = defineModel({ type: Boolean, default: false })
// sent(report, result): queued; result is sendScalperNotice's
const emit = defineEmits(['sent'])

const toast = useToastStore()

const form = reactive({ subject: '', message: '' })
const sending = ref(false)
const error = ref('')
// one id per letter written, so a retry after a lost reply queues it once
let requestId = ''
// the record the text being written is for: reopening for it keeps it
let draftKey = ''

function reset() {
  const report = props.report
  Object.assign(form, { subject: '', message: report ? fillNotice(scalperNoticeTemplate(report.status), report) : '' })
  requestId = ''
}

watch(open, (opened) => {
  if (!opened) return
  error.value = ''
  const draft = props.report?.id || ''
  if (draft !== draftKey) reset()
  draftKey = draft
})

watch([() => form.subject, () => form.message], () => {
  // changed text is another letter
  requestId = ''
})

async function send() {
  const report = props.report
  if (!report || sending.value) return
  if (!form.message.trim()) {
    error.value = '請填寫信件內容'
    return
  }
  const to = noticeAddress(report)
  const voids = report.orderId ? `\n訂單 ${report.orderId} 會成為無效訂單，無法領票` : ''
  const again = wasNotified(report) ? '\n這位已寄過或正在寄送，會再收到一封' : ''
  if (!(await askConfirm({ message: `確定要寄送黃牛票通知給 ${to} 嗎？寄出後無法收回${voids}${again}`, confirmLabel: '寄出通知', destructive: true }))) return

  sending.value = true
  error.value = ''
  try {
    if (!requestId) requestId = createRequestId()
    const result = await sendScalperNotice(report.id, { ...form }, requestId)
    emit('sent', report, result)
    reset()
    draftKey = ''
    open.value = false
    toast.show(`已將黃牛票通知加入寄送佇列：${result.to || to}`)
  } catch (err) {
    // the server's own words for what it refused; otherwise the mail may or
    // may not be queued, and sending again with the same id queues it once
    const refused = ['functions/invalid-argument', 'functions/not-found', 'functions/failed-precondition']
    error.value = err?.code === 'functions/permission-denied'
      ? '沒有權限寄送黃牛票通知'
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

.scalper-notice-modal {
  width: min(100%, 600px);
}

.scalper-notice-modal .field {
  margin-top: 18px;
}

.message-to {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 8px 16px;
  margin: 16px 0 0;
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

.warn {
  color: var(--ember);
}

.message-error {
  margin: 12px 0 0;
  color: var(--danger);
  font-size: 13px;
}
</style>
