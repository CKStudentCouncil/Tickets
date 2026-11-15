<template>
  <div class="admin-page scalper-page mcp-page">
    <div class="page-heading">
      <p class="eyebrow">後台管理</p>
      <h1>AI 資料連線</h1>
      <p class="panel-copy heading-copy">
        讓 Claude 等 AI 工具透過 MCP 讀取系統裡的所有資料：訂單、帳號、報帳、檢舉、問卷、雲端硬碟的檔案與後端紀錄，再用一般的話問它問題。只能讀，不能修改；只有舞會總副召和開發者能授權
      </p>
      <div class="heading-links">
        <router-link :to="{ name: 'admin' }" class="btn-outline">回後台管理</router-link>
      </div>
    </div>

    <!-- ---------- 連線網址 ---------- -->
    <section class="panel first-panel" aria-labelledby="url-title">
      <div class="panel-head">
        <h2 id="url-title">連線網址</h2>
        <button v-if="MCP_SERVER_URL" type="button" class="btn-outline" @click="copyUrl">{{ copied ? '已複製' : '複製' }}</button>
      </div>
      <p v-if="MCP_SERVER_URL" class="url mono">{{ MCP_SERVER_URL }}</p>
      <p v-else class="error-line">
        還沒設定：部署 mcp 函式後，把它的網址（結尾加 /mcp）填進 src/config/app.js 的 MCP_SERVER_URL 再部署網站（functions/README.md 的 MCP 一節）
      </p>
    </section>

    <!-- ---------- 怎麼連線 ---------- -->
    <section class="panel" aria-labelledby="how-title">
      <h2 id="how-title">怎麼連線</h2>
      <ol class="steps">
        <li>
          <strong>Claude 網頁版、桌面版、手機 App</strong>
          <span>設定 → 連接器 → 新增自訂連接器，貼上連線網址，按「連線」。瀏覽器會打開這個網站，用你的帳號登入後按「允許讀取」。在電腦上加一次，手機 App 也能用</span>
        </li>
        <li>
          <strong>Claude Code</strong>
          <span>在終端機執行下面的指令，再在 Claude Code 裡輸入 <span class="mono">/mcp</span> 選這個伺服器登入</span>
          <code class="command mono">claude mcp add --transport http cksc-tickets {{ MCP_SERVER_URL || '<連線網址>' }}</code>
        </li>
        <li>
          <strong>其他工具</strong>
          <span>支援遠端 MCP（Streamable HTTP）與 OAuth 的工具，例如 Cursor、VS Code，都是貼上連線網址後在瀏覽器登入</span>
        </li>
      </ol>
      <p class="panel-copy">
        連上後可以直接問，例如「今天賣了幾張、哪個票種快賣完」「這週的黃牛檢舉有沒有重複出現的賣家」「最近寄信失敗的原因」。每次讀取都記在 Cloud Logging，記錄是哪個帳號授權的
      </p>
    </section>

    <!-- ---------- 撤銷 ---------- -->
    <section class="panel" aria-labelledby="revoke-title">
      <div class="panel-head">
        <h2 id="revoke-title">撤銷授權</h2>
        <button type="button" class="btn-outline danger" :disabled="revoking || revokedAt === undefined" @click="revoke">
          {{ revoking ? '撤銷中…' : '撤銷我的所有授權' }}
        </button>
      </div>
      <p class="panel-copy">
        你在任何 AI 工具、任何裝置上給過的授權都會立刻失效，要用的話重新連線一次就好。裝置遺失或懷疑外流時用這個。帳號被降為舞會總副召以下時，授權也會立刻失效
      </p>
      <p v-if="loadError" class="error-line" role="alert">{{ loadError }}</p>
      <p v-else-if="revokedAt" class="stat">上次撤銷：{{ formatDateTime(revokedAt) }}</p>
      <p v-else-if="revokedAt === null" class="stat">還沒撤銷過</p>
    </section>
  </div>
</template>

<script setup>
import { askConfirm } from 'src/stores/confirm'
import { onMounted, ref } from 'vue'
import { useAuthStore } from 'src/stores/auth'
import { useToastStore } from 'src/stores/toast'
import { MCP_SERVER_URL } from 'src/config/app'
import { fetchMcpRevokedAt, revokeMcpGrants } from 'src/services/mcpService'
import { formatDateTime } from 'src/utils/datetime'

const auth = useAuthStore()
const toast = useToastStore()

const copied = ref(false)
// undefined while loading, null when never revoked
const revokedAt = ref(undefined)
const loadError = ref('')
const revoking = ref(false)

async function copyUrl() {
  try {
    await navigator.clipboard.writeText(MCP_SERVER_URL)
    copied.value = true
    setTimeout(() => { copied.value = false }, 2000)
  } catch {
    toast.error('無法複製，請手動選取網址')
  }
}

async function load() {
  loadError.value = ''
  try {
    revokedAt.value = await fetchMcpRevokedAt(auth.user.uid)
  } catch (error) {
    console.error('Load MCP access error:', error)
    loadError.value = '無法載入撤銷紀錄，請重新整理'
  }
}

async function revoke() {
  if (revoking.value || !(await askConfirm({ message: '撤銷後，所有 AI 工具都要重新連線授權。確定撤銷？', confirmLabel: '撤銷', destructive: true }))) return
  revoking.value = true
  try {
    await revokeMcpGrants(auth.user.uid, auth.user.uid)
    toast.show('已撤銷所有授權')
    await load()
  } catch (error) {
    console.error('Revoke MCP grants error:', error)
    toast.error('撤銷失敗，請稍後再試')
  } finally {
    revoking.value = false
  }
}

onMounted(load)
</script>

<style scoped>
@import 'src/css/admin-buttons.scss';
@import 'src/css/adminpage.scss';
@import 'src/css/scalperpage.scss';

.url {
  margin: 18px 0 0;
  padding: 14px 16px;
  border: 1px dashed var(--line);
  font-size: 14px;
  overflow-wrap: anywhere;
}

.steps {
  display: grid;
  gap: 18px;
  margin: 20px 0 22px;
  padding-left: 1.4em;
}

.steps li {
  display: grid;
  gap: 6px;
  line-height: 1.75;
}

.steps strong {
  font-size: 15px;
}

.steps span {
  color: rgba(242, 240, 233, 0.7);
  font-size: 14px;
}

.command {
  display: block;
  margin-top: 4px;
  padding: 12px 14px;
  background: var(--surface-soft);
  border: 1px solid var(--line-soft);
  font-size: 13px;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.stat {
  margin: 16px 0 0;
  font-size: 13px;
}
</style>
