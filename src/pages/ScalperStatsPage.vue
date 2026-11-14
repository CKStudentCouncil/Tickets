<template>
  <div class="stats-page">
    <header class="page-header">
      <p class="eyebrow"><span aria-hidden="true" /> CK PARTY NIGHT / SCALPERS</p>
      <h1>黃牛列表</h1>
      <p class="header-intro">
        依銷售條款，門票只能以原價轉售；加價轉售就是黃牛，班聯會得拒絕持票人入場，且不退還票款
      </p>
    </header>

    <!-- ---------- 抓到的黃牛票 ---------- -->
    <section class="count-card" aria-labelledby="count-title" :aria-busy="loading">
      <p id="count-title" class="count-label">抓到的黃牛票</p>
      <p class="count-value" aria-live="polite">
        <template v-if="stats">{{ number(stats.tickets) }}<span class="count-unit">張</span></template>
        <template v-else>—</template>
      </p>

      <!-- the ticket's tear line: 確認 and 疑似 add up to the total -->
      <dl v-if="stats" class="breakdown">
        <div v-for="part in parts" :key="part.key" class="part">
          <dt>{{ part.label }}</dt>
          <dd class="part-value">{{ number(part.value) }}<small>張</small></dd>
        </div>
      </dl>

      <p v-if="stats?.invalid" class="void-note">
        <span class="stamp">已失效</span>
        <span>其中 {{ number(stats.invalid) }} 張的訂單已作廢或取消，不能再領票</span>
      </p>

      <p v-if="error" class="count-meta bad" role="alert">
        載入失敗，請檢查網路連線
        <button type="button" class="retry-button" @click="start">重試</button>
      </p>
      <p v-else class="count-meta">{{ meta }}</p>
    </section>

    <div class="info-grid">
      <section class="card" aria-labelledby="how-title">
        <h2 id="how-title">怎麼算</h2>
        <ul class="facts">
          <li>收到檢舉、經班聯會查核後列為疑似或確認黃牛的票都算在內，同一張票只算一次</li>
          <li><strong>確認黃牛</strong>：查證屬實的票</li>
          <li><strong>疑似黃牛</strong>：還在查核、尚未確認的票</li>
          <li><strong>已失效</strong>：訂單已作廢或取消的票，不能再領票；確認或疑似的都可能失效</li>
          <li>只公開張數，不含任何訂單或個人資料；查核結果有變動時自動更新</li>
        </ul>
      </section>

      <section class="card report-card" aria-labelledby="report-title">
        <h2 id="report-title">看到黃牛？</h2>
        <p class="muted">
          附上貼文連結或對話截圖告訴我們；你的帳號只有總副召看得到，不會讓對方知道
        </p>
        <router-link to="/report" class="primary-button">
          <span>檢舉黃牛</span>
          <span aria-hidden="true">→</span>
        </router-link>
        <router-link to="/policy" class="text-link">
          <span>閱讀銷售條款</span>
          <span aria-hidden="true">→</span>
        </router-link>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { watchScalperStats } from 'src/services/scalperStatsService'
import { shortTime } from 'src/utils/invalidOrders'

// { tickets, confirmed, invalid, updatedAt }, or null while none were
// published (src/services/scalperStatsService.js)
const stats = ref(null)
const loading = ref(true)
const error = ref(false)
let unsubscribe = null

function start() {
  unsubscribe?.()
  loading.value = true
  error.value = false
  unsubscribe = watchScalperStats(
    (value) => {
      stats.value = value
      loading.value = false
      error.value = false
    },
    () => {
      loading.value = false
      error.value = true
    }
  )
}

onMounted(start)
onBeforeUnmount(() => unsubscribe?.())

const number = (value) => value.toLocaleString('zh-TW')

// every ticket counted is 確認 or 疑似; 已失效 cuts across both
const parts = computed(() => [
  { key: 'confirmed', label: '確認黃牛', value: stats.value.confirmed },
  { key: 'suspected', label: '疑似黃牛', value: Math.max(0, stats.value.tickets - stats.value.confirmed) }
])

// updatedAt moves only when a number changes; it is checked every 15
// minutes all the same (functions/lib/scalperStats.js)
const meta = computed(() => {
  if (loading.value) return '載入中…'
  if (!stats.value) return '統計中，請稍後再來看看'
  const time = shortTime(stats.value.updatedAt)
  return [
    !stats.value.tickets && '目前還沒有抓到黃牛票',
    time && `上次變動 ${time}`,
    '每 15 分鐘自動核對'
  ].filter(Boolean).join('・')
})
</script>

<style scoped>
@import 'src/css/scalperstatspage.scss';
</style>
