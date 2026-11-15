<template>
  <div class="admin-page serial-page">
    <div class="page-heading">
      <p class="eyebrow">後台管理</p>
      <h1>票號清點</h1>
      <p class="panel-copy heading-copy">
        輸入每一段紙本票號，對照領票時記下的號碼：哪些還沒發出、記在誰的訂單、哪些記錯了；只有舞會總副召與開發者看得到
      </p>
      <div class="heading-links">
        <router-link :to="{ name: 'admin' }" class="btn-outline">回後台管理</router-link>
        <router-link :to="{ name: 'super-admin-scalpers' }" class="btn-outline">黃牛紀錄</router-link>
      </div>
    </div>

    <!-- ---------- 總覽 ---------- -->
    <section class="summary-card" aria-labelledby="summary-title">
      <div class="summary-head">
        <h2 id="summary-title" class="summary-title">
          <template v-if="!ready">總覽</template>
          <template v-else-if="problems.length">
            <template v-for="problem in problems" :key="problem.key">
              <a v-if="problem.target" :href="`#${problem.target}`" class="problem" @click.prevent="jumpTo(problem.target)">
                <span class="problem-label">{{ problem.label }}</span> <span class="num">{{ problem.count.toLocaleString() }}</span> 張
              </a>
              <span v-else class="problem">
                {{ problem.label }} <span class="num">{{ problem.count.toLocaleString() }}</span> 張
              </span>
            </template>
          </template>
          <template v-else>沒有要處理的票號</template>
        </h2>
        <p class="summary-meta">
          <span>{{ stock.sections.length }} 段共 {{ stock.totals.size.toLocaleString() }} 張</span>
          <span v-if="loadLine">{{ loadLine }}</span>
          <button type="button" class="btn-sm" :disabled="loading" @click="loadOrders">重新整理</button>
        </p>
        <span class="sr-only" role="status">{{ loadAnnouncement }}</span>
      </div>
      <p v-if="loadError" class="error-line" role="alert">{{ loadError }}</p>
      <template v-else-if="ready">
        <div class="state-bar" role="img" :aria-label="barLabel(stock.totals)">
          <span
            v-for="state in barParts(stock.totals)"
            :key="state"
            class="state-part"
            :class="state"
            :style="{ flexGrow: stock.totals[state] }"
          />
        </div>
        <ul class="state-legend">
          <li v-for="(label, state) in SERIAL_STATES" :key="state">
            <span class="state-dot" :class="state" aria-hidden="true" />
            {{ label }}
            <strong class="num" :class="{ zero: !stock.totals[state] }">{{ stock.totals[state] }}</strong>
            <span v-if="state === 'left' && stock.totals.unrecorded" class="legend-note">
              （含已領沒記票號 {{ stock.totals.unrecorded }} 張）
            </span>
          </li>
        </ul>
        <p class="panel-copy legend-copy">
          訂單無效：票發出去了，但訂單已取消或成為無效訂單；待確認：號碼記在兩筆以上的訂單，或記到別的票種、學校的訂單
        </p>
        <ul v-if="stock.sections.length" class="overview" aria-label="每一段">
          <li v-for="section in stock.sections" :key="section.line">
            <a :href="`#range-${section.line}`" class="overview-name" @click.prevent="jumpTo(`range-${section.line}`)">
              {{ sectionName(section) }}
            </a>
            <div class="state-bar overview-bar" aria-hidden="true">
              <span
                v-for="state in barParts(section.counts)"
                :key="state"
                class="state-part"
                :class="state"
                :style="{ flexGrow: section.counts[state] }"
              />
            </div>
            <span class="overview-count">未發出 <strong class="num" :class="{ zero: !section.counts.left }">{{ section.counts.left }}</strong></span>
            <span class="overview-count" :class="{ bad: section.counts.check }">
              待確認 <strong class="num" :class="{ zero: !section.counts.check }">{{ section.counts.check }}</strong>
            </span>
          </li>
        </ul>
      </template>
    </section>

    <!-- ---------- 查票號 ---------- -->
    <section class="panel first-panel" aria-labelledby="lookup-title">
      <h2 id="lookup-title">查票號</h2>
      <label class="field lookup-field">
        <span>票號</span>
        <input
          v-model="lookupText"
          type="text"
          inputmode="numeric"
          autocomplete="off"
          spellcheck="false"
          placeholder="0302"
        >
      </label>
      <div v-if="lookup" class="lookup-box" role="status">
        <p v-if="lookup.invalid" class="hint bad">票號是票上印的號碼，例如 0302</p>
        <p v-else-if="!ready" class="empty">訂單還在讀取</p>
        <template v-else>
          <p class="lookup-head">
            <span class="state-chip" :class="lookup.state">{{ SERIAL_STATES[lookup.state] }}</span>
            <span class="mono">No. {{ lookup.number ?? lookup.serial }}</span>
            <span class="lookup-where">{{ lookup.section ? sectionName(lookup.section) : '不在任何一段' }}</span>
          </p>
          <p v-for="reason in lookup.reasons" :key="reason" class="hint bad">{{ reason }}</p>
          <SerialRecords v-if="lookup.records.length" :records="lookup.records" />
          <p v-else class="empty">沒有訂單記著這個號碼</p>
        </template>
      </div>
    </section>

    <!-- ---------- 票號範圍 ---------- -->
    <section class="panel" aria-labelledby="ranges-title">
      <div class="panel-head">
        <h2 id="ranges-title">票號範圍</h2>
        <span v-if="dirty" class="tag warn"><TriangleAlert class="warn-icon" aria-hidden="true" />尚未存檔</span>
      </div>
      <div v-if="!showEditor" class="ranges-folded">
        <p class="hint">{{ rangesLoaded ? `${stock.sections.length} 段・${savedLine}` : '讀取範圍中…' }}</p>
        <button v-if="rangesLoaded" type="button" class="btn-outline" @click="editing = true">編輯範圍</button>
      </div>
      <template v-else>
      <p class="panel-copy">
        一行一段，寫號碼和名稱，例如「301-500 早鳥」「北一 1153～1256」；名稱寫了票種（早鳥、一售、二售）或學校（北一、中山…），就會檢查號碼有沒有記到別的票種或學校的訂單
      </p>
      <label class="field ranges-field">
        <span>每段票號</span>
        <textarea
          v-model="rangesText"
          :rows="rangeRows"
          spellcheck="false"
          :maxlength="RANGE_TEXT_MAX"
          aria-describedby="ranges-preview"
        />
      </label>
      <ul id="ranges-preview" class="range-preview">
        <li v-for="section in stock.sections" :key="section.line">
          <span class="preview-line">第 {{ section.line }} 行</span>
          <strong>{{ section.label || '（沒有名稱）' }}</strong>
          <span class="mono">No. {{ section.from }}–{{ section.to }}</span>
          <span>{{ section.size }} 張</span>
          <span v-if="ticketTypes.length" class="preview-targets">{{ targetsText(section.targets) }}</span>
        </li>
        <li v-for="error in parsed.errors" :key="`error-${error.line}`" class="bad">
          <span class="preview-line">第 {{ error.line }} 行</span>
          「{{ error.text }}」{{ error.message }}
        </li>
      </ul>
      <p v-if="rangesError" class="hint bad">{{ rangesError }}</p>
      <div class="form-actions">
        <button type="button" class="btn" :disabled="!canSave" @click="saveRanges">
          {{ saving ? '存檔中…' : '存檔' }}
        </button>
        <button v-if="dirty || !saved" type="button" class="btn-outline" :disabled="saving || !dirty" @click="revertRanges">還原</button>
        <button v-else type="button" class="btn-outline" @click="editing = false">收起</button>
        <span class="hint saved-line">{{ savedLine }}</span>
      </div>
      </template>
    </section>

    <!-- ---------- 每一段 ---------- -->
    <p v-if="!ready && !loadError" class="empty sections-wait">讀取訂單中…</p>
    <template v-else-if="ready">
      <section
        v-for="section in stock.sections"
        :key="section.line"
        class="panel range-panel"
        :aria-labelledby="`range-${section.line}`"
      >
        <div class="panel-head">
          <h2 :id="`range-${section.line}`" tabindex="-1">
            {{ section.label || `No. ${section.from}–${section.to}` }}
            <span v-if="section.label" class="range-span mono">No. {{ section.from }}–{{ section.to }}</span>
          </h2>
          <p class="range-ratio">
            未發出 <strong class="num">{{ section.counts.left }}</strong> / {{ section.size }}
          </p>
        </div>
        <p class="panel-copy">{{ targetsText(section.targets) }}</p>

        <div class="state-bar" role="img" :aria-label="barLabel(section.counts)">
          <span
            v-for="state in barParts(section.counts)"
            :key="state"
            class="state-part"
            :class="state"
            :style="{ flexGrow: section.counts[state] }"
          />
        </div>
        <ul class="state-legend">
          <li v-for="(label, state) in SERIAL_STATES" :key="state">
            <span class="state-dot" :class="state" aria-hidden="true" />
            {{ label }}
            <strong class="num" :class="{ zero: !section.counts[state] }">{{ section.counts[state] }}</strong>
          </li>
        </ul>

        <div v-if="section.sales" class="sales-box">
          <p class="block-title">這段的訂單</p>
          <ul class="sales-stats">
            <li>售出 <strong class="num" :class="{ zero: !section.sales.sold }">{{ section.sales.sold }}</strong></li>
            <li>已領 <strong class="num" :class="{ zero: !section.sales.delivered }">{{ section.sales.delivered }}</strong></li>
            <li>未領 <strong class="num" :class="{ zero: !section.sales.waiting }">{{ section.sales.waiting }}</strong></li>
            <li v-if="section.sales.blocked">無效訂單未領 <strong class="num">{{ section.sales.blocked }}</strong></li>
            <li :class="{ warn: section.sales.unrecordedTickets }">
              <TriangleAlert v-if="section.sales.unrecordedTickets" class="warn-icon" aria-hidden="true" />
              已領沒記票號 <strong class="num" :class="{ zero: !section.sales.unrecordedTickets }">{{ section.sales.unrecordedTickets }}</strong>
            </li>
          </ul>
          <p v-if="section.sales.sold > section.size" class="hint warn">
            <TriangleAlert class="warn-icon" aria-hidden="true" />{{ sizeNote(section) }}
          </p>
          <p v-if="leftBreakdown(section)?.length" class="breakdown">
            <span class="term">未發出 <strong class="num">{{ section.left.length }}</strong> ＝</span>
            <span v-for="(term, index) in leftBreakdown(section)" :key="term.key" class="term">
              {{ termSign(term, index) }}{{ term.label }} <strong class="num">{{ term.count }}</strong>
            </span>
          </p>
        </div>

        <div class="block">
          <div class="block-head">
            <p class="block-title">未發出的票號（{{ section.left.length }}）</p>
            <button v-if="section.left.length" type="button" class="btn-sm" @click="copyLeft(section)">複製</button>
          </div>
          <p v-if="section.left.length" class="numbers mono">{{ numbersText(section.left) }}</p>
          <p v-else class="empty">全部發出了</p>
        </div>

        <div v-if="section.voided.length" class="block">
          <p class="block-title">訂單無效的票號（{{ section.voided.length }}）</p>
          <p class="panel-copy">票已發出，但訂單已取消或成為無效訂單；入場時看到這些號碼要攔下</p>
          <p class="numbers mono">{{ numbersText(section.voided) }}</p>
        </div>

        <div v-if="section.checks.length" class="block">
          <p :id="`checks-${section.line}`" class="block-title bad jump-target" tabindex="-1">待確認（{{ section.checks.length }}）</p>
          <ul class="check-list">
            <li v-for="check in shown(section.checks, `check-${section.line}`)" :key="check.number">
              <p class="check-head">
                <span class="mono">No. {{ check.number }}</span>
                <span class="bad">{{ check.reasons.join('；') }}</span>
              </p>
              <SerialRecords :records="check.records" />
            </li>
          </ul>
          <button v-if="section.checks.length > LIST_LIMIT" type="button" class="btn-sm show-all" @click="toggle(`check-${section.line}`)">
            {{ expanded[`check-${section.line}`] ? '收起' : `顯示全部 ${section.checks.length} 筆` }}
          </button>
        </div>

        <div v-if="section.sales?.unrecorded.length" class="block">
          <p :id="`unrecorded-${section.line}`" class="block-title warn jump-target" tabindex="-1">
            <TriangleAlert class="warn-icon" aria-hidden="true" />已領沒記票號（{{ section.sales.unrecordedTickets }} 張，{{ section.sales.unrecorded.length }} 筆訂單）
          </p>
          <p class="panel-copy">這些票的號碼不知道是哪幾張，所以會算在未發出裡；到訂單頁補記票號就會對上</p>
          <ul class="plain-list">
            <li v-for="entry in shown(section.sales.unrecorded, `unrecorded-${section.line}`)" :key="entry.order.id">
              <router-link class="mono" :to="{ name: 'admin-order-detail', params: { id: entry.order.id } }" target="_blank">
                {{ entry.order.id }}
              </router-link>
              <span>{{ entry.order.customerName || '—' }}</span>
              <span class="muted">{{ unrecordedText(entry) }}</span>
            </li>
          </ul>
          <button v-if="section.sales.unrecorded.length > LIST_LIMIT" type="button" class="btn-sm show-all" @click="toggle(`unrecorded-${section.line}`)">
            {{ expanded[`unrecorded-${section.line}`] ? '收起' : `顯示全部 ${section.sales.unrecorded.length} 筆` }}
          </button>
        </div>

        <details class="grid-details" @toggle="openGrids[section.line] = $event.target.open">
          <summary><ChevronRight class="chevron" aria-hidden="true" />看每一張（{{ section.size }}）</summary>
          <template v-if="openGrids[section.line]">
            <div
              :id="`grid-${section.line}`"
              class="serial-grid"
              role="group"
              :aria-label="`${sectionName(section)} 每一張，用方向鍵移動`"
              @keydown="gridKey($event, section)"
            >
              <button
                v-for="(state, index) in section.states"
                :key="index"
                type="button"
                class="cell mono"
                :class="[state, { picked: picked === section.from + index }]"
                :data-index="index"
                :tabindex="index === gridIndex(section) ? 0 : -1"
                :aria-label="`No. ${section.from + index} ${SERIAL_STATES[state]}`"
                :aria-pressed="picked === section.from + index"
                @focus="gridFocus[section.line] = index"
                @click="pick(section.from + index)"
              >
                {{ section.from + index }}
              </button>
            </div>
            <div v-if="pickedIn(section)" class="lookup-box picked-box" role="status">
              <p class="lookup-head">
                <span class="state-chip" :class="pickedState(section).state">{{ SERIAL_STATES[pickedState(section).state] }}</span>
                <span class="mono">No. {{ picked }}</span>
                <button type="button" class="btn-sm picked-close" @click="closePicked(section)">關閉</button>
              </p>
              <p v-for="reason in pickedState(section).reasons" :key="reason" class="hint bad">{{ reason }}</p>
              <SerialRecords v-if="pickedRecords.length" :records="pickedRecords" />
              <p v-else class="empty">沒有訂單記著這個號碼</p>
            </div>
          </template>
        </details>
      </section>

      <!-- ---------- 不在任何一段 ---------- -->
      <section v-if="outsideCount" class="panel" aria-labelledby="outside-title">
        <h2 id="outside-title" class="jump-target" tabindex="-1">不在任何一段的票號（{{ outsideCount }}）</h2>
        <p class="panel-copy">訂單上記了，但不在上面的範圍裡：可能打錯號碼，或是還沒加進範圍的一疊票</p>
        <p v-if="stock.outside.length > 1" class="numbers mono">{{ numbersText(stock.outside.map((entry) => entry.number)) }}</p>
        <ul class="check-list">
          <li v-for="entry in shown(outsideEntries, 'outside')" :key="entry.key">
            <p class="check-head"><span class="mono">No. {{ entry.label }}</span></p>
            <SerialRecords :records="entry.records" />
          </li>
        </ul>
        <button v-if="outsideEntries.length > LIST_LIMIT" type="button" class="btn-sm show-all" @click="toggle('outside')">
          {{ expanded.outside ? '收起' : `顯示全部 ${outsideEntries.length} 筆` }}
        </button>
      </section>
    </template>
  </div>
</template>

<script setup>
import { askConfirm } from 'src/stores/confirm'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { ChevronRight, TriangleAlert } from 'lucide-vue-next'
import SerialRecords from 'src/components/admin/SerialRecords.vue'
import { fetchCancelledOrders, fetchEveryOrder } from 'src/services/orderAdminService'
import { PARTY_YEAR } from 'src/services/partySurveyService'
import { DEFAULT_RANGES_TEXT, fetchSerialRanges, saveSerialRanges } from 'src/services/serialRangeService'
import { fetchTicketTypes } from 'src/services/ticketTypeService'
import { useAuthStore } from 'src/stores/auth'
import { useToastStore } from 'src/stores/toast'
import { shortTime } from 'src/utils/invalidOrders'
import { cleanSerial } from 'src/utils/ticketSerials'
import {
  RANGE_TEXT_MAX,
  SERIAL_STATES,
  leftBreakdown,
  numberState,
  numbersText,
  parseSerialRanges,
  sectionOf,
  serialNumber,
  serialStock,
  targetsText
} from 'src/utils/serialStock'

// 票號清點 (/super_admin/serialstock): the paper tickets' number ranges against
// the numbers recorded at the desk (src/utils/serialStock.js). Every order is
// read once when the page opens (one read each) and again on 重新整理.

const auth = useAuthStore()
const toast = useToastStore()

const NO_TARGETS = { stacks: [], schools: [] }
const LIST_LIMIT = 20

// the states with any numbers, for the bar
const barParts = (counts) => Object.keys(SERIAL_STATES).filter((state) => counts[state])
const barLabel = (counts) => barParts(counts).map((state) => `${SERIAL_STATES[state]} ${counts[state]} 張`).join('、')

const expanded = reactive({})
const shown = (list, name) => (expanded[name] ? list : list.slice(0, LIST_LIMIT))
const toggle = (name) => {
  expanded[name] = !expanded[name]
}

/* ---------- 票號範圍 ---------- */

const saved = ref(null)
const rangesText = ref(DEFAULT_RANGES_TEXT)
const rangesError = ref('')
const saving = ref(false)
const rangesLoaded = ref(false)
// the editor is folded once a list is saved; open while one is being made
// or fixed
const editing = ref(false)

const savedText = computed(() => saved.value?.text ?? DEFAULT_RANGES_TEXT)
const dirty = computed(() => rangesText.value !== savedText.value)
const parsed = computed(() => parseSerialRanges(rangesText.value))
// every line in sight, up to 20
const rangeRows = computed(() => Math.min(20, Math.max(8, rangesText.value.split('\n').length + 1)))
const showEditor = computed(
  () => rangesLoaded.value && (editing.value || !saved.value || dirty.value || parsed.value.errors.length > 0)
)
const canSave = computed(() => !saving.value && !parsed.value.errors.length && (dirty.value || !saved.value))

const savedLine = computed(() => {
  if (parsed.value.errors.length) return `有 ${parsed.value.errors.length} 行看不懂，改好才能存檔`
  if (!saved.value) return '還沒存檔：這是預設的範圍'
  const at = shortTime(saved.value.updatedAt)
  return at ? `上次存檔 ${at}` : '已存檔'
})

async function loadRanges() {
  try {
    const found = await fetchSerialRanges()
    saved.value = found
    // what was typed meanwhile stays
    if (found && rangesText.value === DEFAULT_RANGES_TEXT) rangesText.value = found.text
  } catch {
    rangesError.value = '讀不到存檔的範圍，先用預設的'
  } finally {
    rangesLoaded.value = true
  }
}

async function saveRanges() {
  if (!canSave.value) return
  saving.value = true
  rangesError.value = ''
  const text = rangesText.value
  try {
    await saveSerialRanges(text, auth.user?.uid)
    saved.value = { text, updatedAt: new Date() }
    editing.value = false
    toast.show('已存檔票號範圍')
  } catch (error) {
    rangesError.value = error?.code === 'permission-denied' ? '沒有權限存檔' : '存檔失敗，請檢查網路後重試'
  } finally {
    saving.value = false
  }
}

function revertRanges() {
  rangesText.value = savedText.value
  editing.value = false
}

/* ---------- 訂單 ---------- */

const orders = shallowRef([])
const ticketTypes = shallowRef([])
const loading = ref(false)
const loadedCount = ref(0)
const loadedAt = ref(null)
const loadError = ref('')
const ready = computed(() => !!loadedAt.value)

async function loadOrders() {
  loading.value = true
  loadError.value = ''
  loadedCount.value = 0
  try {
    const [live, cancelled, types] = await Promise.all([
      fetchEveryOrder({ onProgress: (count) => { loadedCount.value = count } }),
      fetchCancelledOrders(PARTY_YEAR),
      fetchTicketTypes()
    ])
    orders.value = [...live, ...cancelled.map((order) => ({ ...order, cancelled: true }))]
    ticketTypes.value = types
    loadedAt.value = new Date()
  } catch (error) {
    loadError.value = error?.code === 'permission-denied' ? '沒有權限讀取訂單' : '訂單載入失敗，請檢查網路後重試'
  } finally {
    loading.value = false
  }
}

const loadLine = computed(() => {
  if (loading.value) return `讀取訂單中…（${loadedCount.value} 筆）`
  if (!loadedAt.value) return ''
  return `訂單資料 ${shortTime(loadedAt.value)} 讀取，共 ${orders.value.length.toLocaleString()} 筆`
})

// read out once when a load starts and once when it ends, not on every batch
const loadAnnouncement = computed(() => {
  if (loading.value) return '讀取訂單中'
  return loadError.value ? '' : loadLine.value
})

// typed ranges are not lost by leaving the page
const leaveMessage = '票號範圍還沒存檔，確定離開？'
onBeforeRouteLeave(async () => !dirty.value || (await askConfirm({ message: leaveMessage, confirmLabel: '離開', destructive: true, cancelLabel: '留在這頁' })))
function warnUnsaved(event) {
  if (!dirty.value) return
  event.preventDefault()
  event.returnValue = leaveMessage
}

onMounted(() => {
  window.addEventListener('beforeunload', warnUnsaved)
  loadRanges()
  loadOrders()
})

onBeforeUnmount(() => window.removeEventListener('beforeunload', warnUnsaved))

/* ---------- 清點 ---------- */

const stock = computed(() => serialStock(parsed.value.ranges, orders.value, ticketTypes.value))

// the heading or block takes focus too, so the keyboard carries on from
// there
async function jumpTo(id) {
  await nextTick()
  const target = document.getElementById(id)
  target?.scrollIntoView({ block: 'start' })
  target?.focus({ preventScroll: true })
}

// where the headline's problems are: the first range that has each
const checkTarget = computed(() => {
  const section = stock.value.sections.find((entry) => entry.checks.length)
  return section ? `checks-${section.line}` : null
})
const unrecordedTarget = computed(() => {
  const section = stock.value.sections.find((entry) => entry.sales?.unrecorded.length)
  return section ? `unrecorded-${section.line}` : null
})

// the sign in front of a term of 未發出 ＝ …: none on the first unless it
// takes away
const termSign = (term, index) => (term.sign < 0 ? '− ' : index ? '＋ ' : '')

// what needs someone's attention, the summary's headline
const problems = computed(() =>
  [
    { key: 'check', label: '待確認', count: stock.value.totals.check, target: checkTarget.value },
    { key: 'unrecorded', label: '已領沒記票號', count: stock.value.totals.unrecorded, target: unrecordedTarget.value },
    { key: 'outside', label: '不在任何一段', count: outsideCount.value, target: 'outside-title' }
  ].filter((problem) => problem.count > 0)
)

const sectionName = (section) => section.label || `No. ${section.from}–${section.to}`

// only when its orders hold more than the range: fewer is 沒賣出 in the
// breakdown
const sizeNote = (section) =>
  `訂單共 ${section.sales.sold} 張，比這段的 ${section.size} 張多 ${section.sales.sold - section.size} 張`

const unrecordedText = (entry) =>
  entry.recorded ? `${entry.count} 張只記了 ${entry.recorded} 個票號` : `${entry.count} 張都沒記票號`

async function copyLeft(section) {
  try {
    await navigator.clipboard.writeText(`${sectionName(section)} 未發出：${numbersText(section.left)}`)
    toast.show('已複製未發出的票號')
  } catch {
    toast.error('複製失敗，請直接選取文字')
  }
}

const outsideEntries = computed(() => [
  ...stock.value.outside.map((entry) => ({ key: `n${entry.number}`, label: entry.number, records: entry.records })),
  ...stock.value.lettered.map((record, index) => ({ key: `l${index}`, label: record.serial, records: [record] }))
])
const outsideCount = computed(() => outsideEntries.value.length)

/* ---------- 查票號 ---------- */

const lookupText = ref('')

const lookup = computed(() => {
  const typed = lookupText.value.trim()
  if (!typed) return null
  const serial = cleanSerial(typed)
  if (!serial) return { invalid: true }
  const number = serialNumber(serial)
  const section = number === null ? null : sectionOf(stock.value, number)
  const records = number === null
    ? stock.value.lettered.filter((record) => record.serial === serial)
    : stock.value.records.get(number) || []
  return { serial, number, section, records, ...numberState(records, section?.targets || NO_TARGETS) }
})

/* ---------- 看每一張 ---------- */

// the ranges whose grid is open: only those are drawn
const openGrids = reactive({})
const picked = ref(null)

function pick(number) {
  picked.value = picked.value === number ? null : number
}

const pickedIn = (section) => picked.value !== null && picked.value >= section.from && picked.value <= section.to
const pickedRecords = computed(() => (picked.value === null ? [] : stock.value.records.get(picked.value) || []))
const pickedState = (section) => numberState(pickedRecords.value, section.targets)

// one tab stop per grid: arrows move between numbers (roving tabindex)
const gridFocus = reactive({})
const gridIndex = (section) => gridFocus[section.line] ?? (pickedIn(section) ? picked.value - section.from : 0)

function gridKey(event, section) {
  const grid = event.currentTarget
  const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns, Home: -section.size, End: section.size }[event.key]
  if (step === undefined || event.target.dataset.index === undefined) return
  event.preventDefault()
  const next = Math.min(section.size - 1, Math.max(0, Number(event.target.dataset.index) + step))
  gridFocus[section.line] = next
  grid.children[next]?.focus()
}

// back to the number that was open
function closePicked(section) {
  const index = picked.value - section.from
  picked.value = null
  gridFocus[section.line] = index
  document.querySelector(`#grid-${section.line} [data-index="${index}"]`)?.focus()
}
</script>

<style scoped>
@import 'src/css/admin-buttons.scss';
@import 'src/css/adminpage.scss';
@import 'src/css/serialstockpage.scss';
</style>
