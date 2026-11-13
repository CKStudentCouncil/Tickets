<template>
  <!-- 黃牛票通知: one mail to each 確認黃牛 record's buyer (functions/lib/scalperNotices.js) -->
  <q-dialog v-model="open" :persistent="sending" aria-labelledby="scalper-notice-title">
    <!-- a div: QDialog only takes clicks on a div child (.q-dialog__inner > div) -->
    <div v-if="targets.length" class="modal notify-modal scalper-notice-modal">
      <form novalidate @submit.prevent="send">
        <h2 id="scalper-notice-title">寄送黃牛票通知</h2>

        <p class="preview-count">
          收件人 {{ targets.length }} 位，是紀錄上的訂購人（加價轉售的人），不是向黃牛買票的人；每位各收到一封，信中寫著自己的票券編號與票號
        </p>
        <ul class="notice-to">
          <li v-for="report in targets" :key="report.id">
            <span>{{ report.customerName || '—' }}</span>
            <span class="muted">{{ noticeAddress(report) }}</span>
            <span class="mono muted">{{ orderLine(report) || '—' }}</span>
            <span v-if="wasNotified(report)" class="warn">已寄過</span>
            <span v-if="failures[report.id]" class="bad">{{ failures[report.id] }}</span>
          </li>
        </ul>

        <label class="field">
          <span>主旨（選填）</span>
          <input
            v-model="form.subject"
            type="text"
            :maxlength="BUYER_MESSAGE_LIMITS.subject"
            :placeholder="subjectPlaceholder"
          >
        </label>

        <label class="field">
          <span>信件內容</span>
          <textarea v-model="form.message" rows="12" :maxlength="BUYER_MESSAGE_LIMITS.message" />
        </label>
        <p class="preview-count">
          已填入範本，請視情況修改；「{{ NOTICE_PLACEHOLDER }}」會換成每位訂購人的票券編號與紙本票號
        </p>
        <p v-if="!hasPlaceholder" class="preview-count warn">信中沒有「{{ NOTICE_PLACEHOLDER }}」，收件人看不到是哪筆訂單</p>

        <details class="notice-preview">
          <summary>預覽寄給 {{ targets[0].customerName || noticeAddress(targets[0]) }} 的內容</summary>
          <p class="preview-subject">{{ form.subject.trim() || defaultScalperSubject(targets[0].orderId) }}</p>
          <p class="preview-body">{{ fillNotice(form.message, targets[0]) }}</p>
        </details>

        <p class="preview-count">寄出後會加入寄送佇列，約一分鐘內送出；送出前把紀錄改為其他狀態或刪除可取消</p>
        <p v-if="sending" class="preview-count" role="status">寄送中 {{ progress }} / {{ total }}</p>
        <p v-if="error" class="message-error" role="alert">{{ error }}</p>

        <div class="notify-actions">
          <button type="submit" class="btn" :disabled="sending || !form.message.trim()">
            {{ sending ? '寄送中…' : targets.length > 1 ? `寄出 ${targets.length} 封` : '寄出' }}
          </button>
          <button type="button" class="btn-outline" :disabled="sending" @click="open = false">取消</button>
        </div>
      </form>
    </div>
  </q-dialog>
</template>

<script setup>
// 黃牛票通知, from 黃牛紀錄 (ScalperPage): open it with v-model and the
// records to write to (noticeTargets, or one record). Each buyer's letter is
// the text here with NOTICE_PLACEHOLDER filled in for them, sent one after
// another; the ones that were not sent stay in the dialog to try again.
import { computed, reactive, ref, watch } from 'vue'
import { createRequestId } from 'src/services/orderService'
import { sendScalperNotice } from 'src/services/scalperService'
import { BUYER_MESSAGE_LIMITS } from 'src/data/buyerMessages'
import {
  NOTICE_PLACEHOLDER,
  defaultScalperSubject,
  fillNotice,
  noticeAddress,
  orderLine,
  scalperNoticeTemplate,
  wasNotified
} from 'src/utils/scalperNotices'
import { useToastStore } from 'src/stores/toast'

const props = defineProps({
  reports: { type: Array, default: () => [] }
})

const open = defineModel({ type: Boolean, default: false })
// sent([{ report, result }]): the ones queued; result is sendScalperNotice's
const emit = defineEmits(['sent'])

const toast = useToastStore()

const form = reactive({ subject: '', message: '' })
// the records still to send to: the ones not sent yet stay after a send
const targets = ref([])
const sending = ref(false)
const progress = ref(0)
const total = ref(0)
const error = ref('')
// report id -> why it was not sent
const failures = ref({})
// report id -> the id of the letter being sent to it, so a retry after a
// lost reply queues it once
const requestIds = new Map()
// the records the text being written is for: reopening for them keeps it
let draftKey = ''

const hasPlaceholder = computed(() => form.message.includes(NOTICE_PLACEHOLDER))

const subjectPlaceholder = computed(() =>
  targets.value.length === 1
    ? defaultScalperSubject(targets.value[0].orderId)
    : `${defaultScalperSubject()} - 票券編號：（各自的訂單）`
)

function reset() {
  Object.assign(form, { subject: '', message: scalperNoticeTemplate() })
  requestIds.clear()
}

watch(open, (opened) => {
  if (!opened) return
  error.value = ''
  failures.value = {}
  targets.value = [...props.reports]
  const draft = props.reports.map((report) => report.id).join('|')
  if (draft !== draftKey) reset()
  draftKey = draft
})

watch([() => form.subject, () => form.message], () => {
  // changed text is another letter
  requestIds.clear()
})

// the server's own words for what it refused; otherwise the mail may or may
// not be queued, and sending again with the same id queues it once
function failureText(err) {
  if (err?.code === 'functions/permission-denied') return '沒有權限寄送黃牛票通知'
  const refused = ['functions/invalid-argument', 'functions/not-found', 'functions/failed-precondition']
  if (refused.includes(err?.code) && err.message) return err.message
  return '寄送狀態尚未確認，請再按一次寄出（不會重複寄送）'
}

async function send() {
  if (sending.value || !targets.value.length) return
  if (!form.message.trim()) {
    error.value = '請填寫信件內容'
    return
  }
  const list = targets.value
  const again = list.filter(wasNotified).length
  const who = list.length === 1 ? noticeAddress(list[0]) : `${list.length} 位買家`
  const warn = again ? `\n其中 ${again} 位已寄過或正在寄送，會再收到一封` : ''
  if (!window.confirm(`確定要寄送黃牛票通知給 ${who} 嗎？寄出後無法收回${warn}`)) return

  sending.value = true
  error.value = ''
  failures.value = {}
  progress.value = 0
  total.value = list.length
  const sent = []
  const failed = {}
  for (const report of list) {
    if (!requestIds.has(report.id)) requestIds.set(report.id, createRequestId())
    try {
      const result = await sendScalperNotice(
        report.id,
        { subject: form.subject, message: fillNotice(form.message, report) },
        requestIds.get(report.id)
      )
      sent.push({ report, result })
      requestIds.delete(report.id)
    } catch (err) {
      failed[report.id] = failureText(err)
    }
    progress.value += 1
  }
  sending.value = false

  if (sent.length) emit('sent', sent)
  const left = list.filter((report) => failed[report.id])
  if (!left.length) {
    draftKey = ''
    open.value = false
    toast.show(sent.length === 1 ? `已將黃牛票通知加入寄送佇列：${sent[0].result.to}` : `已將 ${sent.length} 封黃牛票通知加入寄送佇列`)
    return
  }
  // what is left is tried again with the same text
  targets.value = left
  failures.value = failed
  draftKey = left.map((report) => report.id).join('|')
  error.value = sent.length ? `已寄出 ${sent.length} 封；${left.length} 封沒有寄出，見上方名單` : `${left.length} 封沒有寄出，見上方名單`
}
</script>

<style scoped>
@import 'src/css/admin-buttons.scss';
@import 'src/css/adminpage.scss';

.scalper-notice-modal {
  width: min(100%, 620px);
}

.scalper-notice-modal .field {
  margin-top: 18px;
}

.notice-to {
  max-height: 180px;
  margin: 12px 0 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
  border: 1px solid var(--line-soft);
  font-size: 13px;
}

.notice-to li {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 12px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--line-soft);
  overflow-wrap: anywhere;
}

.notice-to li:last-child {
  border-bottom: none;
}

.muted {
  color: rgba(242, 240, 233, 0.55);
}

.warn {
  color: var(--ember);
}

.bad,
.message-error {
  color: var(--danger);
}

.notice-preview {
  margin-top: 14px;
  padding: 10px 14px;
  border: 1px solid var(--line-soft);
  font-size: 13px;
}

.notice-preview summary {
  cursor: pointer;
  color: rgba(242, 240, 233, 0.75);
}

.preview-subject {
  margin: 12px 0 0;
  font-weight: 600;
}

.preview-body {
  margin: 8px 0 0;
  line-height: 1.8;
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.message-error {
  margin: 12px 0 0;
  font-size: 13px;
}
</style>
