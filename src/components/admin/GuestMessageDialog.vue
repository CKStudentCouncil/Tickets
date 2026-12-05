<template>
  <!-- 寄信給公關票持有人: one message to the holders of the picked 公關票 (functions/lib/buyerMessages.js) -->
  <q-dialog v-model="open" :persistent="sending" aria-labelledby="guest-message-title">
    <!-- a div: QDialog only takes clicks on a div child (.q-dialog__inner > div) -->
    <div class="modal notify-modal guest-message-modal">
      <form novalidate @submit.prevent="send">
        <h2 id="guest-message-title">{{ BUYER_MESSAGE_KINDS.guest.title }}</h2>

        <dl class="message-to">
          <dt>收件人</dt>
          <dd>
            <span class="num">{{ recipients.length }}</span> 位
            <span v-if="tickets.length !== recipients.length" class="aside">（{{ tickets.length }} 筆公關票，同一個 Email 只寄一封）</span>
          </dd>
          <dt>名單</dt>
          <dd class="names">
            {{ shownNames }}<template v-if="hiddenCount">，還有 <span class="num">{{ hiddenCount }}</span> 位</template>
          </dd>
        </dl>

        <label class="field">
          <span>主旨（選填）</span>
          <input
            v-model="form.subject"
            type="text"
            :maxlength="BUYER_MESSAGE_LIMITS.subject"
            :placeholder="defaultGuestSubject()"
          >
        </label>

        <label class="field">
          <span>信件內容</span>
          <textarea
            v-model="form.message"
            rows="7"
            :maxlength="BUYER_MESSAGE_LIMITS.message"
            placeholder="例如：舞會入場時間改為 18:30，請攜帶邀請信中的 QR Code 入場"
          />
        </label>

        <p class="preview-count">每位收件人各收到一封，信中附上他們的票券編號；寄出後會加入寄送佇列，依序寄出，無法收回</p>
        <p v-if="error" class="message-error" role="alert">{{ error }}</p>

        <div class="notify-actions">
          <button type="submit" class="btn" :disabled="sending || !form.message.trim() || !recipients.length">
            {{ sending ? '寄送中…' : `寄給 ${recipients.length} 位` }}
          </button>
          <button type="button" class="btn-outline" :disabled="sending" @click="open = false">取消</button>
        </div>
      </form>
    </div>
  </q-dialog>
</template>

<script setup>
// 寄信給公關票持有人, from 已寄出的公關票 on /super-admin/guests: open it
// with v-model and the picked tickets (complimentary orders).
import { computed, reactive, ref, watch } from 'vue'
import { askConfirm } from 'src/stores/confirm'
import { useToastStore } from 'src/stores/toast'
import { createRequestId } from 'src/services/orderService'
import { sendGuestMessages } from 'src/services/guestService'
import { BUYER_MESSAGE_KINDS, BUYER_MESSAGE_LIMITS, defaultGuestSubject } from 'src/data/buyerMessages'

const props = defineProps({
  tickets: { type: Array, default: () => [] }
})
const open = defineModel({ type: Boolean, default: false })
// sent(result): queued; result is sendGuestMessages'
const emit = defineEmits(['sent'])

const toast = useToastStore()
const NAMES_SHOWN = 12

const form = reactive({ subject: '', message: '' })
const sending = ref(false)
const error = ref('')
// one id per message written, so a retry after a lost reply queues it once
let requestId = ''

// one per email, as the server sends them
const recipients = computed(() => {
  const byEmail = new Map()
  for (const ticket of props.tickets) {
    const email = String(ticket.customerEmail || '').trim().toLowerCase()
    if (email && !byEmail.has(email)) byEmail.set(email, ticket.customerName || ticket.customerEmail)
  }
  return [...byEmail.values()]
})
const shownNames = computed(() => recipients.value.slice(0, NAMES_SHOWN).join('、'))
const hiddenCount = computed(() => Math.max(0, recipients.value.length - NAMES_SHOWN))

watch(open, (opened) => {
  if (opened) error.value = ''
})

// changed text or recipients is another message
watch([() => form.subject, () => form.message, () => props.tickets.map((t) => t.id).join()], () => {
  requestId = ''
})

async function send() {
  if (sending.value || !recipients.value.length) return
  if (!form.message.trim()) {
    error.value = '請填寫信件內容'
    return
  }
  if (!(await askConfirm({ message: `確定要寄信給 ${recipients.value.length} 位公關票持有人嗎？寄出後無法收回`, confirmLabel: '寄出', destructive: true }))) return

  sending.value = true
  error.value = ''
  try {
    if (!requestId) requestId = createRequestId()
    const result = await sendGuestMessages({
      orderIds: props.tickets.map((ticket) => ticket.id), subject: form.subject, message: form.message, requestId
    })
    emit('sent', result)
    Object.assign(form, { subject: '', message: '' })
    requestId = ''
    open.value = false
    const skipped = result.skipped?.length ? `；${result.skipped.length} 筆沒有可寄送的 Email 或已刪除，沒有寄出` : ''
    toast.show(`已將 ${result.recipients} 封信加入寄送佇列${skipped}`, 6000)
  } catch (err) {
    // the server's own words for what it refused; otherwise the mails may or
    // may not be queued, and sending again with the same id queues them once
    const refused = ['functions/invalid-argument', 'functions/failed-precondition']
    error.value = err?.code === 'functions/permission-denied'
      ? '只有總召可以寄信給公關票持有人'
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

.guest-message-modal {
  width: min(100%, 560px);
}

.guest-message-modal .field + .field {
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

.message-to dt,
.message-to .aside {
  color: var(--text-3);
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
