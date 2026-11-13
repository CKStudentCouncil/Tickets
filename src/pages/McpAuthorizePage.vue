<template>
  <div class="guest-page mcp-authorize">
    <header class="page-header">
      <p class="eyebrow"><span /> CK TICKETS / MCP</p>
      <h1>授權<em> AI 工具</em></h1>
      <p class="header-intro">有個 AI 工具想用你的帳號連線到 CK Tickets。允許後，它就能讀取系統裡的資料來回答你的問題</p>
    </header>

    <div v-if="state === 'loading'" class="empty-state" role="status">
      載入中…
    </div>

    <div v-else-if="state === 'error'" class="empty-state" role="alert">
      <h2>{{ errorTitle }}</h2>
      <p class="muted">{{ errorText }}</p>
      <button v-if="canRetry" type="button" class="primary-button retry" @click="load">
        <span>重新載入</span>
        <span aria-hidden="true">→</span>
      </button>
    </div>

    <div v-else-if="state === 'leaving'" class="empty-state" role="status">
      <h2>{{ approved ? '已授權' : '已拒絕' }}</h2>
      <p class="muted">正在回到 AI 工具…如果沒有自動跳轉，可以關閉這個分頁</p>
    </div>

    <section v-else class="status-card consent" aria-labelledby="consent-title">
      <h2 id="consent-title">「{{ request.clientName }}」想讀取 CK Tickets 的資料</h2>

      <dl class="consent-list">
        <div>
          <dt>能讀取</dt>
          <dd>系統裡的全部資料：訂單與買家資料、取消與退款、帳號、報帳、檢舉、問卷、雲端硬碟的發票與截圖、後端紀錄</dd>
        </div>
        <div>
          <dt>不能修改</dt>
          <dd>只能讀，不能新增、修改或刪除任何東西</dd>
        </div>
        <div>
          <dt>你的帳號</dt>
          <dd class="email">{{ auth.email }}<span class="sub">每次讀取都會記錄是由這個帳號授權</span></dd>
        </div>
        <div>
          <dt>有效期限</dt>
          <dd>持續使用時自動延長，最長 90 天；隨時可在「AI 資料連線」頁撤銷</dd>
        </div>
        <div>
          <dt>授權後前往</dt>
          <dd class="mono">{{ request.redirectTo }}</dd>
        </div>
      </dl>

      <p class="warning">
        讀到的資料會傳給這個 AI 工具的服務商。只在你信任的工具和裝置上授權；如果你沒有在 AI 工具裡要求連線，請按「拒絕」
      </p>

      <p v-if="answerError" class="error" role="alert">{{ answerError }}</p>

      <div class="form-actions">
        <button type="button" class="primary-button" :disabled="!!answering" @click="answer(true)">
          <span>{{ answering === 'approve' ? '授權中…' : '允許讀取' }}</span>
          <span aria-hidden="true">→</span>
        </button>
        <button type="button" class="secondary-button" :disabled="!!answering" @click="answer(false)">
          {{ answering === 'deny' ? '處理中…' : '拒絕' }}
        </button>
      </div>
    </section>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from 'src/stores/auth'
import { answerMcpRequest, describeMcpRequest } from 'src/services/mcpService'

const auth = useAuthStore()
const route = useRoute()
const requestToken = String(route.query.request || '')

// loading | error | ready | leaving
const state = ref('loading')
const errorCode = ref('')
const errorMessage = ref('')
const request = ref(null)
const answering = ref('')
const answerError = ref('')
const approved = ref(false)

const canRetry = computed(() => !['denied', 'expired', 'missing'].includes(errorCode.value))
const errorTitle = computed(() => ({
  denied: '這個帳號不能授權',
  expired: '這個授權連結已失效',
  missing: '連結不完整'
})[errorCode.value] || '目前無法載入')
const errorText = computed(() => ({
  denied: `只有舞會總副召和開發者能讓 AI 工具讀取資料。你現在登入的是 ${auth.email}；如果用錯帳號，請登出後換帳號再從 AI 工具重新連線`,
  expired: errorMessage.value || '請回到 AI 工具重新連線',
  missing: '請回到 AI 工具重新連線，不要手動複製這個網址'
})[errorCode.value] || '連線可能暫時中斷，請重試')

function fail(error) {
  console.error('MCP authorization error:', error)
  const code = error?.code
  errorCode.value = code === 'functions/permission-denied' ? 'denied' : code === 'functions/failed-precondition' ? 'expired' : ''
  errorMessage.value = error?.message || ''
  state.value = 'error'
}

async function load() {
  if (!requestToken) {
    errorCode.value = 'missing'
    state.value = 'error'
    return
  }
  state.value = 'loading'
  try {
    request.value = await describeMcpRequest(requestToken)
    state.value = 'ready'
  } catch (error) {
    fail(error)
  }
}

async function answer(approve) {
  if (answering.value) return
  answering.value = approve ? 'approve' : 'deny'
  answerError.value = ''
  try {
    const target = await answerMcpRequest(requestToken, approve)
    approved.value = approve
    state.value = 'leaving'
    window.location.assign(target)
  } catch (error) {
    if (error?.code === 'functions/permission-denied' || error?.code === 'functions/failed-precondition') fail(error)
    else answerError.value = '處理失敗，請稍後再試'
  } finally {
    answering.value = ''
  }
}

onMounted(load)
</script>

<style scoped>
@import 'src/css/guestpage.scss';

.consent {
  max-width: 720px;
}

.consent h2 {
  margin-bottom: 26px;
  overflow-wrap: anywhere;
}

.consent-list {
  display: grid;
  gap: 0;
  margin: 0 0 26px;
  border-top: 1px solid var(--line);
}

.consent-list > div {
  display: grid;
  grid-template-columns: 7.5em minmax(0, 1fr);
  gap: 16px;
  padding: 14px 0;
  border-bottom: 1px solid var(--line);
}

.consent-list dt {
  color: var(--lunar);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: .04em;
}

.consent-list dd {
  margin: 0;
  font-size: 15px;
  line-height: 1.75;
}

.consent-list .sub {
  display: block;
  color: var(--lunar);
  font-size: 13px;
}

.mono {
  font-family: ui-monospace, 'SFMono-Regular', Menlo, monospace;
  overflow-wrap: anywhere;
}

.warning {
  margin: 0 0 26px;
  padding: 14px 16px;
  border-left: 2px solid var(--ember);
  background: rgba(228, 164, 104, .07);
  font-size: 14px;
  line-height: 1.8;
}

.consent .form-actions {
  align-items: stretch;
}

.consent .form-actions > button {
  height: 54px;
  min-height: 54px;
  margin-top: 0;
}

.retry {
  align-self: flex-start;
  min-width: 200px;
}

@media (max-width: 480px) {
  .consent-list > div {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
}
</style>
