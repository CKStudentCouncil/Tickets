<template>
  <section class="panel history-panel" aria-labelledby="history-title">
    <div class="panel-head">
      <h2 id="history-title">訂單歷史</h2>
      <button type="button" class="btn-sm" :disabled="loading" @click="load">
        {{ loading ? '載入中…' : '重新整理' }}
      </button>
    </div>
    <p class="panel-copy">領票時每一個掃描、替代驗證，以及付款、領票、改票號等操作，都記在這裡</p>

    <p v-if="error" class="history-error" role="alert">{{ error }}</p>
    <p v-else-if="!loading && loaded && !lines.length" class="panel-copy">還沒有任何紀錄</p>

    <ol v-if="lines.length" class="history-list">
      <li v-for="line in lines" :key="line.id" class="history-item" :class="line.tone">
        <span class="history-dot" aria-hidden="true" />
        <div class="history-body">
          <p class="history-title">
            <strong>{{ line.actor || '系統' }}</strong>
            <span>{{ line.title }}</span>
          </p>
          <p v-if="line.detail" class="history-detail">{{ line.detail }}</p>
        </div>
        <time class="history-time num" :datetime="line.at ? line.at.toISOString() : undefined">{{ timeText(line.at) }}</time>
      </li>
    </ol>
  </section>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { fetchOrderHistory } from 'src/services/orderAdminService'
import { historyLines } from 'src/utils/orderHistory'

// 訂單歷史 (src/utils/orderHistory.js): the order's audit records for staff,
// read from the server when the page opens and whenever `refreshKey`
// changes (the page collected, paid or changed the order), or with 重新整理
const props = defineProps({
  orderId: { type: String, required: true },
  refreshKey: { type: String, default: '' }
})

const events = ref([])
const loading = ref(false)
const loaded = ref(false)
const error = ref('')
let sequence = 0

const lines = computed(() => historyLines(events.value))

const TIME = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
})
const timeText = (date) => (date ? TIME.format(date) : '—')

async function load() {
  const run = ++sequence
  const id = props.orderId
  loading.value = true
  error.value = ''
  try {
    const result = await fetchOrderHistory(id)
    if (run !== sequence) return
    events.value = result.events
    loaded.value = true
  } catch (failure) {
    if (run !== sequence) return
    console.error('Failed to load order history', failure)
    error.value = '訂單歷史載入失敗，請按重新整理再試一次'
  } finally {
    if (run === sequence) loading.value = false
  }
}

watch(() => [props.orderId, props.refreshKey], load, { immediate: true })

defineExpose({ load })
</script>

<style scoped>
/* the order page's panel look (src/css/orderdetailpage.scss is scoped to the page) */
.panel-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 20px;
}

.panel-head h2 {
  margin: 0;
  color: var(--off-white);
  font-family: 'Noto Sans TC', 'Manrope', sans-serif;
  font-size: 1.1rem;
  font-weight: 700;
  line-height: 1.5;
  letter-spacing: normal;
}

.panel-copy {
  margin: 9px 0 0;
  color: rgba(242, 240, 233, 0.45);
  font-size: 12.5px;
  line-height: 1.8;
}

.btn-sm {
  flex: none;
  padding: 6px 10px;
  border: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
  color: var(--lunar);
  font-family: 'Manrope', 'Noto Sans TC', sans-serif;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.btn-sm:hover:not(:disabled) {
  border-color: var(--ember);
  color: var(--ember);
}

.btn-sm:disabled {
  opacity: .4;
  cursor: not-allowed;
}

.num {
  font-variant-numeric: tabular-nums;
}

.history-error {
  margin: 12px 0 0;
  color: var(--danger);
  font-size: 13px;
}

.history-list {
  margin: 20px 0 0;
  padding: 0;
  list-style: none;
}

.history-item {
  position: relative;
  display: grid;
  grid-template-columns: 14px minmax(0, 1fr) auto;
  gap: 4px 12px;
  padding: 10px 0 12px;
  border-bottom: 1px solid var(--line-soft);
}

.history-dot {
  width: 9px;
  height: 9px;
  margin-top: 6px;
  border-radius: 50%;
  background: var(--lunar);
}

.history-item.step .history-dot { background: #77bf8b; }
.history-item.status .history-dot { background: var(--ember); }
.history-item.warn .history-dot { background: #e2c35b; }
.history-item.bad .history-dot { background: var(--danger); }

.history-body p {
  margin: 0;
}

.history-title {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  font-size: 14px;
  line-height: 1.55;
}

.history-title strong {
  color: var(--off-white);
  font-weight: 700;
}

.history-item.status .history-title span {
  color: var(--ember);
  font-weight: 700;
}

.history-detail {
  margin-top: 2px !important;
  color: rgba(242, 240, 233, 0.62);
  font-size: 12.5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.history-item.warn .history-detail { color: #e2c35b; }
.history-item.bad .history-detail { color: var(--danger); }

.history-time {
  color: var(--lunar);
  font-size: 12px;
  white-space: nowrap;
}

@media (max-width: 520px) {
  .history-item {
    grid-template-columns: 14px minmax(0, 1fr);
  }

  .history-time {
    grid-column: 2;
    grid-row: 1;
    justify-self: start;
  }

  .history-body {
    grid-column: 2;
  }
}
</style>
