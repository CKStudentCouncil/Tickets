<template>
  <div class="station" :class="[{ 'with-camera': camera, 'one-order': fixed }, flash ? `flash-${flash}` : '']">
    <div v-if="camera" class="station-camera">
      <StudentCardScanner
        ref="scanner"
        :device-id="savedCamera()"
        :card="readsStudentCards || readsAnyIdCard"
        :qr="readsQr"
        :student-cards="readsStudentCards"
        :lookup="false"
        title="QR Code、學生證、身分證和健保卡都可以掃"
        compact
        :expect="expectedCard"
        :scanned="scannedOne"
        :id-card="readsAnyIdCard ? expectedIdCard : null"
        :id-cards="readsAnyIdCard && readsIdCards"
        any-card
        @read="({ studentId }) => handleCard(studentId)"
        @id-card="handleIdCard"
        @id-card-found="handleIdCardFound"
        @qr="handleQr"
        @camera="saveCamera"
      />
      <slot name="camera-extra" />
    </div>

    <div class="station-main">
      <p v-if="notice" class="station-notice" :class="notice.tone" role="status" aria-live="polite">{{ notice.text }}</p>

      <!-- another buyer's scan while this one is half done: ask first -->
      <div v-if="prompt?.kind === 'switch'" class="station-prompt" role="alert">
        <p class="prompt-title">{{ prompt.title }}</p>
        <p class="prompt-text">{{ prompt.text }}</p>
        <div class="prompt-actions">
          <button type="button" class="prompt-primary" @click="acceptSwitch">切換到 {{ prompt.name }}</button>
          <button type="button" class="prompt-secondary" @click="prompt = null">留在 {{ current?.order.customerName || '這筆' }}</button>
        </div>
      </div>

      <!-- a 學號 with several orders -->
      <div v-else-if="prompt?.kind === 'choose'" class="station-prompt" role="dialog" aria-label="選擇訂單">
        <p class="prompt-title">{{ prompt.title }}</p>
        <p class="prompt-text">點選要領的那一筆，或直接掃那一筆的 QR Code{{ prompt.scans?.studentId ? '；學生證不用再掃，每一筆掃 QR Code 就好' : prompt.scans?.idCard ? '；證件不用再掃' : '' }}</p>
        <div class="choose-list">
          <button v-for="item in prompt.orders" :key="item.id" type="button" class="choose-row" @click="choose(item)">
            <strong>{{ item.customerName || '（未填姓名）' }}</strong>
            <span>{{ [item.school, itemsOf(item)].filter(Boolean).join('・') }}</span>
            <span class="choose-state" :class="{ done: item.delivered }">{{ item.delivered ? '已領票' : '未領票' }}{{ item.paid ? '' : '・未付款' }}</span>
          </button>
        </div>
        <button type="button" class="prompt-secondary" @click="dismissChoice">取消</button>
      </div>

      <PickupPanel
        v-if="current"
        ref="panel"
        :order="current.order"
        :checks="checks"
        :scans="current.scans"
        :is-admin="auth.canOverridePickup"
        :busy="busy"
        :error="panelError"
        :clearable="!fixed"
        :detail-link="!fixed"
        :keyboard="keyboard"
        :auto-ms="autoMs"
        :serial-rows="panelSerialRows"
        :serial-editable="!current.order.delivered || canEditSerials(current.order)"
        :serial-busy="serialBusy"
        :serial-error="serialError"
        :serial-warning="duplicatesText(current.duplicates)"
        serial-scan
        :serial-scan-first="camera"
        :same-person="current.samePerson || samePersonIds(current.order).map((id) => ({ id }))"
        @serials="onSerials"
        @serial-editing="serialEditing = $event"
        @collect="collect()"
        @force="collect"
        @clear="clear"
        @exception="setException"
        @undo="undoException"
        @stop-auto="stopAuto"
      />

      <!-- stays until the next scan -->
      <div v-else-if="done" class="station-done" role="status">
        <p class="done-title"><Check :size="28" :stroke-width="3" aria-hidden="true" /> 已領票</p>
        <p class="done-name">{{ done.name }}</p>
        <ul class="done-tickets" aria-label="交付的票">
          <li v-for="(item, index) in done.tickets" :key="index">
            <span>{{ item.name }}</span>
            <strong>× {{ item.quantity }}</strong>
          </li>
        </ul>
        <p class="done-money" :class="done.money.kind">
          <span>{{ done.money.label }}</span>
          <strong v-if="done.money.amount">{{ done.money.amount }}</strong>
        </p>
        <!-- the paper tickets to hand over now; a wrong number is put right here -->
        <TicketSerialBox
          v-if="doneSerialRows.length"
          ref="doneSerialBox"
          :key="done.order.id"
          class="done-serials"
          title="請交付紙本票"
          :rows="doneSerialRows"
          saved
          centered
          :busy="serialBusy"
          :error="serialError"
          :warning="duplicatesText(done.duplicates)"
          scan
          :scan-first="camera"
          required
          empty-hint="掃描或輸入剛交付的號碼，下一位會自動接著排"
          @change="saveSerials(done.order, $event)"
        />
        <p v-else class="done-meta">請交付紙本票券</p>
        <slot v-if="!fixed" name="idle-extra" />
      </div>

      <div v-else-if="loading" class="station-idle" role="status">
        <p class="idle-title">載入訂單中…</p>
      </div>

      <div v-else-if="!fixed" class="station-idle">
        <ScanLine class="idle-icon" :size="40" aria-hidden="true" />
        <p class="idle-title">{{ idleTitle }}</p>
        <p class="idle-text">{{ idleText }}</p>
        <slot name="idle-extra" />
      </div>

      <!-- 紙本票號: what this desk hands out next from each stack -->
      <div v-if="!fixed && !current" class="stacks">
        <details class="stacks-details">
          <summary>
            <span class="stacks-label">各疊下一張</span>
            <span v-if="knownStacks.length" class="stacks-next">
              <span v-for="row in knownStacks" :key="row.stack">{{ row.name }} <strong>No. {{ row.serials[0] }}</strong></span>
            </span>
            <span v-else class="stacks-empty">還沒有號碼：領票時輸入交付的票號就會開始</span>
          </summary>
          <p class="stacks-note">每一疊各自接著排（名稱有「二售票」的票種共用一疊）。換一疊新的票、或號碼亂掉時，在這裡或領票畫面改成最上面那張的號碼。</p>
          <TicketSerialBox compact :rows="stackRows" empty-hint="" @change="setStackNext" />
        </details>
      </div>

      <!-- 最近掃描: kept on this device (src/utils/recentScans.js) -->
      <div v-if="!fixed && !current && recent.length" class="recent">
        <div class="recent-head">
          <p class="recent-title">最近掃描</p>
          <button type="button" class="recent-clear" @click="clearRecent">清除紀錄</button>
        </div>
        <ul>
          <li v-for="item in recent.slice(0, recentShown)" :key="item.id">
            <button type="button" @click="load(item.id)">
              <span class="recent-name">{{ item.name || item.id }}</span>
              <span class="recent-meta" :class="item.status">{{ recentTime(item.at) }}・{{ recentStatusText(item) }}</span>
            </button>
          </li>
        </ul>
        <button v-if="recent.length > recentShown" type="button" class="recent-more" @click="recentShown += RECENT_MORE">
          顯示更多（還有 {{ recent.length - recentShown }} 筆）
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { askConfirm } from 'src/stores/confirm'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Check, ScanLine } from 'lucide-vue-next'
import PickupPanel from 'src/components/PickupPanel.vue'
import StudentCardScanner from 'src/components/StudentCardScanner.vue'
import TicketSerialBox from 'src/components/TicketSerialBox.vue'
import { SITE_URL } from 'src/config/app'
import { accountStudentId, cleanStudentId } from 'src/data/schools'
import { isTimeout, withTimeout } from 'src/utils/withTimeout'
import { fetchCancelledOrder, fetchOrder } from 'src/services/orderService'
import { findStudentOrders, logPickupStep, lookupOrders, updateOrderDelivery, updateOrderSerials } from 'src/services/orderAdminService'
import { fetchTicketTypes } from 'src/services/ticketTypeService'
import { useAuthStore } from 'src/stores/auth'
import { amountText, cardMatches, pickupChecks, serialsMissingText } from 'src/utils/pickupChecks'
import { lineHasName } from 'src/utils/idCardOcr'
import { scanReads } from 'src/data/scanModes'
import { SEARCH_HINT, choices, classifySearch, notFoundText, pickOrder, searchLabel } from 'src/utils/pickupSearch'
import { parseTicketQr } from 'src/utils/ticketQr'
import { RECENT_KEY, RECENT_MORE, RECENT_SHOWN, addRecent, cleanRecent, recentStatusText, recentTime } from 'src/utils/recentScans'
import { isInvalidOrder } from 'src/utils/invalidOrders'
import { duplicatesText, nextSerial, orderStacks, plannedSerials, recordedSerials, recordedSerialsText, savedSerialRows, serialsRequest, stackOf } from 'src/utils/ticketSerials'

// The check-in station: one buyer at a time, never leaving the page. Every
// scan (this camera, a paired phone, a typed order number) goes to
// receive(); it ticks a row of the order shown, opens the buyer's order, or
// asks before replacing a half-checked one. Once every check is done the
// order is collected by itself after a short countdown, which staff can
// stop (pickupChecks' `auto`); otherwise staff press the one button at the
// end. 已領票 then stays on screen until the next buyer's scan.
//
// 領票步驟紀錄 (functions/lib/pickupSteps.js): every scan and choice made
// for the order shown (its QR code, the student card, 酷課雲 or another way
// of checking who it is, …) is written to the order's history as it
// happens, so a buyer checked and never collected is still on record. The
// screen never waits for those writes (logStep).
//
// 紙本票號 (src/utils/ticketSerials.js): the station shows which paper
// tickets to hand over, the ones after the last it gave out from each
// stack, and sends them with the collect. Every ticket needs its number:
// staff type or scan one when the stack has none or says otherwise.
const props = defineProps({
  // this device's camera (StudentCardScanner); off at a computer a phone scans for
  camera: { type: Boolean, default: true },
  // Enter collects, Esc clears (a computer)
  keyboard: { type: Boolean, default: false },
  // one order only (its order page): no idle screen, no switching
  fixed: { type: Boolean, default: false },
  initialOrderId: { type: String, default: '' },
  // the order already loaded by the page (skips fetching it again)
  initialOrder: { type: Object, default: null },
  initialScans: { type: Object, default: () => ({}) },
  // what this device's camera reads: a key of SCAN_MODES (src/data/scanModes.js)
  cameraMode: { type: String, default: 'auto' },
  // QR codes the page handles itself (a phone's pairing code): return true
  qrFilter: { type: Function, default: null },
  // shown while waiting, e.g. 手機掃描後會出現在這裡
  idleHint: { type: String, default: '' }
})
// need({ orderId, name, qr, card } | null): what a paired phone should scan
// collected(order): an order was just collected
// updated(order): the order shown changed otherwise (its ticket numbers)
const emit = defineEmits(['need', 'collected', 'updated'])

const auth = useAuthStore()
const origins = [...new Set([new URL(SITE_URL).origin, window.location.origin])]

// The buyer's QR code or card stays in view for a while: each counts once
// until it has been out of view this long
const REPEAT_GAP_MS = 3000
const NOTICE_MS = 4500
// QR Code and student card both match: collected this long after, unless
// staff stop it
const AUTO_MS = 2000
// a student card read counts for that student's other orders (several
// orders, one card) while they keep coming: this long after the last one
const CARD_KEEP_MS = 60000
const CAMERA_KEY = 'cksc.scanCamera'
// this desk's stacks of paper tickets, kept on the device:
// { stacks: { [stack]: { name, next } } }. Every ticket handed over is
// recorded (there was a switch to stop recording; an older saved `on: false`
// is ignored)
const SERIAL_KEY = 'cksc.ticketSerials'

const ticketTypes = ref([])
// { order, scans: { code, studentId }, exceptions: { qr, id, idcard },
//   serials: { [stack]: numbers typed for this order }, duplicates }
const current = ref(null)
const loading = ref(false)
const busy = ref(false)
const panelError = ref('')
const panel = ref(null)
const scanner = ref(null)
// the 學號 on the order shown, still to be scanned: the camera takes it on
// the first reading
// one of QR Code and card scanned, the other still wanted
const scannedOne = computed(() => (current.value && !current.value.order.delivered ? checks.value?.need?.done || '' : ''))
const expectedCard = computed(() => {
  const entry = current.value
  if (!entry || entry.order.delivered || entry.scans.studentId) return ''
  return accountStudentId(entry.order.customerEmail)
})
// { kind: 'switch', title, text, name, orderId, order, scans } | { kind: 'choose', title, orders, scans }
const prompt = ref(null)
const notice = ref(null)
// 已領票: which tickets to hand over and the money; stays until the next
// scan. { name, tickets, money, order, duplicates }
const done = ref(null)
// 最近掃描, newest first: this device's, shared by its tabs
const recent = ref(readRecent())
const recentShown = ref(RECENT_SHOWN)
const flash = ref('')
// the countdown running (AUTO_MS) or 0; autoSkip: the order staff stopped
// it for, or whose automatic collect failed (back to the button)
const autoMs = ref(0)
const autoSkip = ref('')
let autoTimer = 0

// ---------- 最近掃描 ----------
function readRecent() {
  try {
    return cleanRecent(JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'))
  } catch {
    return []
  }
}

// this order on top of the list; read again first, so another tab's rows stay
function remember(row) {
  if (props.fixed) return
  const saved = readRecent()
  recent.value = addRecent(saved.length ? saved : recent.value, { at: Date.now(), ...row })
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent.value))
  } catch {
    // kept until the page is closed
  }
}

async function clearRecent() {
  if (!(await askConfirm({ message: '確定要清除這台裝置的最近掃描紀錄嗎？', confirmLabel: '清除紀錄', destructive: true }))) return
  recent.value = []
  recentShown.value = RECENT_SHOWN
  try {
    localStorage.removeItem(RECENT_KEY)
  } catch {
    // nothing kept
  }
}

// another tab on this device scanned or cleared
function onStorage(event) {
  if (event.key === RECENT_KEY || event.key === null) recent.value = readRecent()
}

// ---------- 紙本票號 ----------
function readSerialStore() {
  try {
    const saved = JSON.parse(localStorage.getItem(SERIAL_KEY) || 'null')
    const stacks = {}
    for (const [stack, entry] of Object.entries(saved?.stacks || {})) {
      if (typeof entry?.next === 'string' && entry.next) stacks[stack] = { name: String(entry.name || stack), next: entry.next }
    }
    return { stacks }
  } catch {
    return { stacks: {} }
  }
}
const serialStore = reactive(readSerialStore())
watch(serialStore, (value) => {
  try {
    localStorage.setItem(SERIAL_KEY, JSON.stringify(value))
  } catch {
    // kept until the page is closed
  }
}, { deep: true })

const nextByStack = computed(() => Object.fromEntries(Object.entries(serialStore.stacks).map(([stack, entry]) => [stack, entry.next])))
const doneSerialBox = ref(null)
const serialBusy = ref(false)
const serialError = ref('')
// staff are typing a number: the automatic collect waits
const serialEditing = ref(false)
// the order whose tickets were handed over last: correcting its numbers
// moves the stack on from the corrected one
let lastCollected = ''

// the numbers to hand over for the order shown; once collected, the ones
// recorded
const panelSerialRows = computed(() => {
  const entry = current.value
  if (!entry) return []
  if (entry.order.delivered) return savedSerialRows(entry.order)
  return plannedSerials(entry.order, nextByStack.value, entry.serials)
})
const doneSerialRows = computed(() => (done.value ? savedSerialRows(done.value.order) : []))

// the stacks this desk has a number for, then those of the other ticket types
const stackRows = computed(() => {
  const rows = new Map()
  for (const [stack, entry] of Object.entries(serialStore.stacks)) {
    rows.set(stack, { stack, name: entry.name, count: 1, serials: [entry.next], source: 'next' })
  }
  for (const type of ticketTypes.value) {
    const entry = stackOf({ ticketTypeId: type.id, name: type.name })
    if (!rows.has(entry.stack)) rows.set(entry.stack, { ...entry, count: 1, serials: [], source: 'none' })
  }
  return [...rows.values()]
})
const knownStacks = computed(() => stackRows.value.filter((row) => row.serials.length))

function setStackNext({ stack, name, serials }) {
  if (serials.length) serialStore.stacks[stack] = { name, next: serials[0] }
  else delete serialStore.stacks[stack]
}

// each stack goes on from the last number handed over
function advanceStacks(groups) {
  for (const group of groups) {
    const next = nextSerial(group.serials.at(-1) || '')
    if (next) serialStore.stacks[group.stack] = { name: group.name || group.stack, next }
  }
}

// door staff correct the orders they collected; admins any (updateOrderSerials)
const canEditSerials = (order) => auth.isAdmin || (!!order.deliveryUpdatedByUid && order.deliveryUpdatedByUid === auth.user?.uid)

function onSerials(change) {
  const entry = current.value
  if (!entry) return
  if (entry.order.delivered) saveSerials(entry.order, change)
  else {
    entry.serials = { ...entry.serials, [change.stack]: change.serials }
    logStep(entry.order, 'serials', { ticketSerials: [{ stack: change.stack, serials: change.serials }] })
  }
}

function serialErrorText(error) {
  const code = String(error?.code || '').replace('functions/', '')
  if (code === 'unavailable' || code === 'deadline-exceeded' || !navigator.onLine) return '網路不穩，票號沒有存到；請再試一次'
  if (code === 'not-found' || code === 'internal') return '票號沒有存到，請再試一次'
  return error?.message || '票號沒有存到，請再試一次'
}

function applySerials(orderId, ticketSerials, duplicates) {
  for (const holder of [current.value, done.value]) {
    if (holder?.order.id !== orderId) continue
    const { ticketSerials: _old, ...order } = holder.order
    holder.order = ticketSerials.length ? { ...order, ticketSerials } : order
    holder.duplicates = duplicates
  }
  if (current.value?.order.id === orderId) emit('updated', current.value.order)
}

// 改票號 on an order already collected: one stack's numbers, the others as
// they are
async function saveSerials(order, { stack, name, serials }) {
  if (serialBusy.value) return
  serialBusy.value = true
  serialError.value = ''
  const before = recordedSerials(order)
  const wanted = orderStacks(order)
    .map((entry) => ({ stack: entry.stack, serials: entry.stack === stack ? serials : before.find((group) => group.stack === entry.stack)?.serials || [] }))
    .filter((group) => group.serials.length)
  try {
    const result = await updateOrderSerials(order.id, wanted, before)
    applySerials(order.id, result.ticketSerials || [], result.serialDuplicates || [])
    if (serials.length && order.id === lastCollected) advanceStacks([{ stack, name, serials }])
  } catch (error) {
    console.error('Saving ticket numbers failed', error)
    serialError.value = serialErrorText(error)
    if (Array.isArray(error?.details?.ticketSerials)) applySerials(order.id, error.details.ticketSerials, [])
  } finally {
    serialBusy.value = false
  }
}

// what the camera reads, from cameraMode: 自動辨識 reads all three
const cameraReads = computed(() => scanReads(props.cameraMode))
const readsQr = computed(() => cameraReads.value.qr)
const readsStudentCards = computed(() => cameraReads.value.student)
const readsAnyIdCard = computed(() => cameraReads.value.idCard)

const checks = computed(() => current.value && pickupChecks(current.value.order, {
  ticketTypes: ticketTypes.value,
  scans: current.value.scans,
  exceptions: current.value.exceptions,
  isAdmin: auth.canOverridePickup,
  idCardCamera: props.camera && readsAnyIdCard.value,
  serials: current.value.order.delivered ? null : panelSerialRows.value
}))

// ---------- 領票步驟紀錄 ----------
// one thing staff did for an order not yet collected, kept in its history
// (logPickupStep): sent and not waited for
function logStep(order, step, details = {}) {
  if (!order?.id || order.delivered) return
  logPickupStep(order.id, step, details)
}

// 身分證／健保卡: the name and birthday the camera looks for on the card held
// up, until it has read both or staff looked at the card themselves
const expectedIdCard = computed(() => {
  const entry = current.value
  if (!entry || entry.order.delivered || !checks.value?.needsIdCard) return null
  const checked = entry.exceptions.idcard
  if (checked && checked.read !== 'birthday') return null
  return { name: entry.order.customerName || '', birthday: entry.order.customerBirthday || '' }
})

// the camera read the order's name or birthday off the card: the row is
// ticked, and a later frame with the name too says so
function handleIdCard({ read }) {
  const entry = current.value
  if (!entry || !expectedIdCard.value || panel.value?.dialogOpen?.()) return
  const first = !entry.exceptions.idcard
  entry.exceptions = { ...entry.exceptions, idcard: { checked: true, read } }
  panelError.value = ''
  if (first) {
    feedback('ok')
    logStep(entry.order, 'id_card', { read })
  }
}

// some ticket type is collected with an ID card or NHI card (票種管理): this
// desk's camera reads them too
// (unless the server cannot look orders up by birthday: findsByIdCard)
const readsIdCards = computed(() => props.camera && findsByIdCard.value && ticketTypes.value.some((type) => type?.requireIdCard === true))
const IDLE_TITLES = {
  'qr-student': '掃 QR Code 或學生證開始',
  'qr-idcard': '掃 QR Code 或身分證、健保卡開始',
  qr: '掃 QR Code 開始',
  student: '掃學生證開始',
  idcard: '掃身分證或健保卡開始'
}
const idleTitle = computed(() => (props.camera ? IDLE_TITLES[props.cameraMode] || '掃 QR Code 或證件開始' : '等待掃描'))
// a card scanned before the QR code finds its order only when readsIdCards;
// otherwise an ID card or NHI card is checked after it
const idleText = computed(() => {
  if (props.idleHint) return props.idleHint
  const { qr, student, idCard } = cameraReads.value
  const findsById = idCard && readsIdCards.value
  if (qr && student && idCard) {
    return findsById
      ? '學生證、身分證、健保卡都可以掃；先掃哪一個都可以，相機會一直開著，等你掃下一樣'
      : 'QR Code 和學生證先掃哪一個都可以；身分證、健保卡請在掃完 QR Code 後再放進框內'
  }
  if (qr && student) return '相機讀 QR Code 和學生證，不讀身分證、健保卡；先掃哪一個都可以，相機會一直開著，等你掃下一樣'
  if (qr && idCard) {
    return findsById
      ? '相機讀 QR Code、身分證和健保卡，不讀學生證；先掃哪一個都可以，相機會一直開著，等你掃下一樣'
      : '相機讀 QR Code、身分證和健保卡，不讀學生證；請先掃 QR Code，再把證件放進框內核對'
  }
  if (qr) return '相機只讀 QR Code；學生證、身分證、健保卡請在上方切換掃描方式，或在下方輸入學號'
  if (student) return '相機只讀學生證；學號會找到訂單，相機會一直開著，等你掃下一位'
  return findsById
    ? '相機只讀身分證和健保卡；上面的姓名和生日會找到訂單，相機會一直開著，等你掃下一位'
    : '相機只讀身分證和健保卡；請先在下方查詢訂單，再把證件放進框內核對'
})

let loadSequence = 0
// the order load in progress: a card or a search waits for it, so neither
// cancels it and leaves 載入訂單中… on screen
let loadingNow = null
// a read that takes this long is asked again once (a phone's connection
// may have dropped meanwhile), then given up on
const LOAD_TIMEOUT_MS = [8000, 12000]
async function afterLoad() {
  while (loadingNow) await loadingNow
}
let noticeTimer = 0
let flashTimer = 0
const seen = new Map()

function isNew(key) {
  const now = Date.now()
  const last = seen.get(key) || 0
  seen.set(key, now)
  return now - last > REPEAT_GAP_MS
}

// 一人一帳號: the orders other accounts placed under this order's name and
// birthday, marked at checkout (functions/lib/orders.js)
function samePersonIds(order) {
  return Array.isArray(order?.samePersonOrderIds) ? order.samePersonOrderIds.filter((id) => typeof id === 'string' && id) : []
}

// Reads them, for the warning on the panel; a cancelled one has left
// `orders` and is not shown. Unread (a slow connection), they are shown by
// order number only
async function loadSamePerson(entry, sequence) {
  const ids = samePersonIds(entry.order)
  if (!ids.length) return
  const orders = await Promise.all(ids.map((id) =>
    withTimeout(fetchOrder(id), LOAD_TIMEOUT_MS[0])
      .then((order) => (order ? { ...order, loaded: true } : null))
      .catch(() => ({ id }))))
  if (sequence !== loadSequence || current.value?.order.id !== entry.order.id) return
  current.value.samePerson = orders.filter(Boolean)
}

function itemsOf(order) {
  return (order?.items || []).map((item) => `${item.name} × ${item.quantity}`).join('、')
}

// the done screen's money line: 收款 (taken at the desk just now), 已付款
// (paid before) or 免付款 (guests)
function moneyOf(order, paidHere) {
  const amount = amountText(order).trim()
  if (paidHere) return { kind: 'collect', label: amount ? '收款' : '已收款', amount }
  if (order.complimentary) return { kind: 'free', label: '免付款', amount: '' }
  return { kind: 'paid', label: '已付款', amount }
}

function savedCamera() {
  try {
    return localStorage.getItem(CAMERA_KEY) || ''
  } catch {
    return ''
  }
}
function saveCamera(deviceId) {
  try {
    localStorage.setItem(CAMERA_KEY, deviceId)
  } catch {
    // ignore
  }
}

// ---------- feedback: a vibration, a beep and a flash, so staff know without looking ----------
let audio = null
function beep(ok) {
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)()
    if (audio.state === 'suspended') audio.resume()
    const tone = audio.createOscillator()
    const gain = audio.createGain()
    tone.frequency.value = ok ? 1046 : 220
    tone.type = ok ? 'sine' : 'square'
    gain.gain.setValueAtTime(0.08, audio.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + (ok ? 0.12 : 0.3))
    tone.connect(gain).connect(audio.destination)
    tone.start()
    tone.stop(audio.currentTime + (ok ? 0.12 : 0.3))
  } catch {
    // no sound here; the flash and the text still say it
  }
}
function feedback(kind) {
  navigator.vibrate?.(kind === 'ok' ? 60 : [80, 60, 80])
  beep(kind === 'ok')
  flash.value = kind
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => { flash.value = '' }, 700)
}

function say(text, tone = 'bad', duration = NOTICE_MS) {
  notice.value = { text, tone }
  clearTimeout(noticeTimer)
  if (duration) noticeTimer = setTimeout(() => { notice.value = null }, duration)
}

// ---------- scans ----------
// a card carried over from the student's last order is not work done here
const hasProgress = (entry) => !!(entry && (entry.scans.code || (entry.scans.studentId && !entry.scans.cardCarried) || entry.exceptions.qr || entry.exceptions.id || entry.exceptions.idcard))
const blank = () => ({ code: '', studentId: '', cardCarried: false })

// { studentId, at }: the last student card read at this station
let cardOnFile = null
function rememberCard(studentId) {
  cardOnFile = { studentId, at: Date.now() }
}
// the card for an order just opened: the student's own, read lately; an
// order of anyone else means the student has gone
function carriedCard(order) {
  if (!cardOnFile) return ''
  if (Date.now() - cardOnFile.at > CARD_KEEP_MS || !cardMatches(order, cardOnFile.studentId)) {
    cardOnFile = null
    return ''
  }
  cardOnFile.at = Date.now()
  return cardOnFile.studentId
}

function handleQr(text) {
  if (panel.value?.dialogOpen?.()) return
  if (props.qrFilter?.(text)) return
  const ticket = parseTicketQr(text, origins)
  if (!ticket) {
    if (isNew(`bad:${text}`)) {
      feedback('bad')
      say('這不是本系統的票券 QR Code')
    }
    return
  }
  if (!isNew(`qr:${text}`)) return
  route(ticket.orderId, { code: ticket.ticketCode, via: 'camera' })
}

// `via`: camera (this device) | phone (a paired phone), for the history
async function handleCard(value, hintOrderId = '', via = 'camera') {
  if (panel.value?.dialogOpen?.()) return
  const studentId = cleanStudentId(value)
  if (!studentId || !isNew(`card:${studentId}`)) return
  done.value = null
  rememberCard(studentId)
  await afterLoad()
  const shown = current.value
  if (shown && !shown.order.delivered && cardMatches(shown.order, studentId)) {
    addScans({ studentId, via })
    return
  }
  const sequence = ++loadSequence
  say(`查詢學號 ${studentId} 的訂單…`, 'info', 0)
  let found
  try {
    found = await findStudentOrders(studentId)
  } catch (error) {
    if (sequence !== loadSequence) return
    console.error('Student order lookup failed', error)
    feedback('bad')
    say(lookupError(error))
    return
  }
  if (sequence !== loadSequence) return
  notice.value = null
  const orders = found.orders || []
  const notTheirs = shown && !shown.order.delivered ? `這張學生證（學號 ${studentId}）不是 ${shown.order.customerName || '這筆訂單'} 的` : ''
  if (!orders.length) {
    feedback('bad')
    say(notTheirs ? `${notTheirs}，也查不到它的訂單` : `學號 ${studentId} 沒有訂單：請核對學號，或請對方出示 QR Code`, 'bad', 6000)
    return
  }
  const waiting = orders.filter((order) => !order.delivered)
  const pick = orders.find((order) => order.id === hintOrderId) || (waiting.length === 1 ? waiting[0] : orders.length === 1 ? orders[0] : null)
  if (pick) {
    route(pick.id, { studentId, via }, notTheirs)
    return
  }
  feedback('ok')
  const list = waiting.length ? waiting : orders
  prompt.value = { kind: 'choose', title: `學號 ${studentId} 有 ${list.length} 筆訂單`, orders: list, scans: { studentId, via } }
}

// An ID card or NHI card with no order waiting for one. The camera sends
// every frame's dates and text while the card is in view: the orders of
// buyers born on those dates are asked for once, and the one whose name the
// frames have is opened with its 身分證／健保卡 row ticked (the QR code is
// still scanned). A name is not always read at once, so only a card held up
// for ID_CARD_GIVE_UP_MS without one is said to have no order
const ID_CARD_VIEW_MS = 5000
const ID_CARD_GIVE_UP_MS = 4000
const BIRTHDAY_KEEP_MS = 30000
// 民國 date → { at, orders: Promise<[order summaries]> }
const bornOn = new Map()
// false once findStudentOrders refused a lookup by birthday: the functions
// deployed are older than this page. A card then only ticks the row of the
// order shown, after its QR code
const findsByIdCard = ref(true)

function idCardLookupError(error) {
  const code = String(error?.code || '').replace('functions/', '')
  if (code === 'permission-denied') return '這個帳號不能查訂單，請用工作人員帳號登入'
  if (code === 'unavailable' || code === 'deadline-exceeded' || !navigator.onLine) return '網路不穩，證件查不到訂單；請再掃一次，或改掃 QR Code'
  return `用證件查訂單失敗（${code || 'unknown'}）；請改掃 QR Code`
}
// the card in view: { since, at, lines } of its frames so far
let cardInView = null

function ordersBornOn(dates) {
  const now = Date.now()
  const missing = dates.filter((date) => !(bornOn.get(date)?.at > now - BIRTHDAY_KEEP_MS))
  if (missing.length) {
    const asked = lookupOrders({ kind: 'birthdays', birthdays: missing }).then((found) => found.orders || [])
    // a failed lookup is asked again with the next frame
    asked.catch(() => missing.forEach((date) => bornOn.delete(date)))
    missing.forEach((date) => bornOn.set(date, { at: now, orders: asked.then((orders) => orders.filter((order) => order.customerBirthday === date)) }))
  }
  return Promise.all(dates.map((date) => bornOn.get(date).orders)).then((lists) => lists.flat())
}

async function handleIdCardFound({ dates, lines }) {
  if (panel.value?.dialogOpen?.() || !dates?.length || !findsByIdCard.value) return
  const now = Date.now()
  if (!cardInView || now - cardInView.at > ID_CARD_VIEW_MS) cardInView = { since: now, at: now, lines: [] }
  const card = cardInView
  card.at = now
  card.lines.push(...lines)
  const named = (order) => card.lines.some((line) => lineHasName(line, order.customerName))
  // the buyer shown, whose card is still in view
  const shown = current.value
  if (shown && !shown.order.delivered && dates.includes(shown.order.customerBirthday) && named(shown.order)) return
  if (loading.value || prompt.value) return

  let born
  try {
    born = await ordersBornOn(dates)
  } catch (error) {
    console.error('ID card order lookup failed', error)
    // functions from before the lookup by birthday take it for a bad 學號
    if (String(error?.code || '').includes('invalid-argument')) {
      findsByIdCard.value = false
      feedback('bad')
      say('身分證、健保卡還不能用來找訂單（伺服器尚未更新）：請先掃 QR Code，再把證件放進框內核對', 'bad', 8000)
    } else if (card === cardInView && isNew('idcard:failed')) {
      feedback('bad')
      say(idCardLookupError(error))
    }
    return
  }
  // an earlier frame of this card opened its order meanwhile
  if (card !== cardInView || loading.value || prompt.value) return
  const orders = born.filter(named)
  if (!orders.length) {
    if (now - card.since < ID_CARD_GIVE_UP_MS) {
      say('讀到身分證或健保卡，核對姓名中…', 'info', 2000)
    } else if (isNew(`idcard:none:${dates.join(',')}`)) {
      feedback('bad')
      say('這張證件的姓名和生日找不到訂單：請對方出示 QR Code，或用姓名查詢', 'bad', 6000)
    }
    return
  }
  const scans = { idCard: 'name_birthday', via: 'camera' }
  const waiting = orders.filter((order) => !order.delivered)
  const pick = waiting.length === 1 ? waiting[0] : orders.length === 1 ? orders[0] : null
  // a card left in view counts once, like a student card: not again for the
  // order just collected or cleared from the list
  if (!isNew(`idcard:${pick ? pick.id : dates.join(',')}`)) return
  cardInView = null
  done.value = null
  notice.value = null
  if (pick) {
    route(pick.id, scans)
    return
  }
  feedback('ok')
  const list = waiting.length ? waiting : orders
  prompt.value = { kind: 'choose', title: `${list[0].customerName} 有 ${list.length} 筆訂單`, orders: list, scans }
}

function searchError(error) {
  const code = String(error?.code || '').replace('functions/', '')
  if (code === 'permission-denied') return '這個帳號不能查訂單，請用工作人員帳號登入'
  if (code === 'invalid-argument') return `請輸入完整的${SEARCH_HINT}`
  if (code === 'unavailable' || !navigator.onLine) return '網路不穩，查詢失敗；請再試一次'
  return `查詢失敗（${code || 'unknown'}）`
}

function lookupError(error) {
  const code = String(error?.code || '').replace('functions/', '')
  if (code === 'permission-denied') return '這個帳號不能查學號，請用工作人員帳號登入'
  if (code === 'unavailable' || !navigator.onLine) return '網路不穩，學號查詢失敗；請再掃一次，或改掃 QR Code'
  return `學號查詢失敗（${code || 'unknown'}）；請改掃 QR Code`
}

// one order's scan: ticks it when shown, else opens it (asking first when
// the one shown is half done)
async function route(orderId, scans, why = '') {
  done.value = null
  await afterLoad()
  const shown = current.value
  if (shown?.order.id === orderId) {
    addScans(scans)
    return
  }
  if (props.fixed) {
    feedback('bad')
    say(`這是另一筆訂單（${orderId}），不是這一筆`)
    return
  }
  if (shown && hasProgress(shown) && !shown.order.delivered) {
    // read the other order first: one that can't be read is not offered,
    // so the half-checked buyer stays on screen
    const sequence = ++loadSequence
    let order
    try {
      order = await withTimeout(fetchOrder(orderId), LOAD_TIMEOUT_MS[0])
    } catch (error) {
      if (sequence !== loadSequence) return
      console.error('Failed to read the other order', error)
      feedback('bad')
      say('網路不穩，讀不到剛掃的訂單；請再掃一次')
      return
    }
    if (sequence !== loadSequence) return
    feedback('bad')
    if (!order) {
      const cancelled = await withTimeout(fetchCancelledOrder(orderId), LOAD_TIMEOUT_MS[0]).catch(() => null)
      if (sequence !== loadSequence) return
      say(goneText(orderId, cancelled), 'bad', 8000)
      return
    }
    const name = order.customerName || '（未填姓名）'
    prompt.value = {
      kind: 'switch',
      title: why || `掃到另一筆訂單：${name}`,
      text: `${shown.order.customerName || '目前這筆'}還沒領完。要換成 ${name} 嗎？`,
      name,
      orderId,
      order,
      scans
    }
    return
  }
  await load(orderId, scans)
}

function acceptSwitch() {
  const next = prompt.value
  prompt.value = null
  if (next) load(next.orderId, next.scans, next.order)
}

function choose(order) {
  const scans = prompt.value?.scans || {}
  prompt.value = null
  load(order.id, scans)
}

function addScans(scans) {
  const entry = current.value
  if (!entry) return
  const next = { ...entry.scans }
  const via = scans.via ? { via: scans.via } : {}
  let changed = false
  if (scans.code && scans.code !== next.code) {
    next.code = scans.code
    changed = true
    logStep(entry.order, 'qr', { ticketCode: scans.code, ...via })
  }
  if (scans.studentId && (scans.studentId !== next.studentId || next.cardCarried)) {
    next.studentId = scans.studentId
    next.cardCarried = false
    changed = true
    logStep(entry.order, 'student_card', { studentId: scans.studentId, ...via })
  }
  // the buyer's ID card or NHI card, read for the order already shown
  if (scans.idCard && !entry.exceptions.idcard) {
    entry.exceptions = { ...entry.exceptions, idcard: { checked: true, read: scans.idCard } }
    changed = true
    logStep(entry.order, 'id_card', { read: scans.idCard })
  }
  if (!changed) return
  entry.scans = next
  panelError.value = ''
  const qrBad = scans.code && scans.code !== entry.order.ticketCode
  feedback(qrBad ? 'bad' : 'ok')
}

// an order that is not there: cancelled (from cancelledOrders) or never was
function goneText(orderId, cancelled) {
  if (!cancelled) return `找不到訂單 ${orderId}`
  return `訂單 ${orderId}${cancelled.customerName ? `（${cancelled.customerName}）` : ''}已取消，不得領票`
}

function load(orderId, scans = {}, known = null) {
  const run = loadOrder(orderId, scans, known).finally(() => {
    if (loadingNow === run) loadingNow = null
  })
  loadingNow = run
  return run
}

async function loadOrder(orderId, scans, known) {
  const sequence = ++loadSequence
  done.value = null
  prompt.value = null
  notice.value = null
  panelError.value = ''
  serialError.value = ''
  autoSkip.value = ''
  loading.value = true
  try {
    let order = known
    for (const [attempt, ms] of LOAD_TIMEOUT_MS.entries()) {
      if (order) break
      try {
        order = await withTimeout(fetchOrder(orderId), ms)
        break
      } catch (error) {
        if (!isTimeout(error) || attempt === LOAD_TIMEOUT_MS.length - 1 || sequence !== loadSequence) throw error
        say('網路較慢，再試一次…', 'info', 0)
      }
    }
    if (sequence !== loadSequence) return
    if (!order) {
      const cancelled = await withTimeout(fetchCancelledOrder(orderId), LOAD_TIMEOUT_MS[0]).catch(() => null)
      if (sequence !== loadSequence) return
      current.value = null
      remember({ id: orderId, name: cancelled?.customerName || '', status: 'gone', how: cancelled ? '已取消' : '找不到' })
      feedback('bad')
      say(goneText(orderId, cancelled), 'bad', 8000)
      return
    }
    const carried = !scans.studentId && !order.delivered ? carriedCard(order) : ''
    // found by the buyer's ID card or NHI card: its row is ticked already
    const { idCard = '', via = '', ...scanned } = scans
    current.value = {
      order: { ...order, delivered: !!order.delivered },
      scans: { ...blank(), ...scanned, ...(carried ? { studentId: carried, cardCarried: true } : {}) },
      exceptions: { qr: null, id: null, idcard: idCard ? { checked: true, read: idCard } : null },
      serials: {},
      duplicates: [],
      // 一人一帳號: null while the other accounts' orders are read
      samePerson: samePersonIds(order).length ? null : []
    }
    loadSamePerson(current.value, sequence)
    // what opened it, in its history
    const how = via ? { via } : {}
    if (scanned.code) logStep(order, 'qr', { ticketCode: scanned.code, ...how })
    if (scanned.studentId) logStep(order, 'student_card', { studentId: scanned.studentId, ...how })
    else if (carried) logStep(order, 'student_card', { studentId: carried, carried: true })
    if (idCard) logStep(order, 'id_card', { read: idCard })
    // 無效訂單: listed like a cancelled one, and it sounds wrong
    const invalid = isInvalidOrder(order) && !order.delivered
    remember(invalid
      ? { id: order.id, name: order.customerName || '', status: 'gone', how: '無效訂單' }
      : { id: order.id, name: order.customerName || '', status: order.delivered ? 'delivered' : 'open' })
    notice.value = null
    const qrBad = scans.code && scans.code !== order.ticketCode
    // an order page opening by itself makes no sound
    if (!(props.fixed && known)) feedback(order.delivered || qrBad || invalid ? 'bad' : 'ok')
  } catch (error) {
    if (sequence !== loadSequence) return
    console.error('Failed to load order', error)
    feedback('bad')
    say('網路不穩，訂單載入失敗；請再掃一次')
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}

// back to waiting: whatever is still in front of the camera counts again at
// once. Before, a card or QR code kept in view (or shown again within 3 s)
// after 取消 was taken for the same scan and ignored, for good
function clear() {
  loadSequence++
  current.value = null
  prompt.value = null
  panelError.value = ''
  loading.value = false
  rescanAll()
}

function rescanAll() {
  seen.clear()
  scanner.value?.forget()
}

// 取消 on a 學號's list of orders: the card can be scanned again at once
function dismissChoice() {
  prompt.value = null
  rescanAll()
}

function setException({ key, value }) {
  const entry = current.value
  if (!entry) return
  entry.exceptions = { ...entry.exceptions, [key]: value }
  if (key === 'qr') logStep(entry.order, 'qr_skipped', value.byCard ? { byCard: true } : { reason: value.reason || '' })
  else if (key === 'id') logStep(entry.order, 'id_check', { method: value.method, note: value.note || '' })
  else if (key === 'idcard') logStep(entry.order, 'id_card', { read: value.read || 'checked' })
}

// 撤銷 on either exception starts the order's checks over: the QR Code and
// the student card are both scanned again, and both exceptions are dropped.
// A card carried from the student's last order does not come back either
function undoException(key) {
  const entry = current.value
  if (!entry) return
  logStep(entry.order, 'undo', { key })
  // 已核對證件 is taken back alone: nothing was scanned for it
  if (key === 'idcard') {
    entry.exceptions = { ...entry.exceptions, idcard: null }
    return
  }
  entry.scans = blank()
  entry.exceptions = { qr: null, id: null, idcard: null }
  cardOnFile = null
  autoSkip.value = ''
  panelError.value = ''
  rescanAll()
}

// ---------- the one action ----------
async function collect(forceReason = '') {
  const entry = current.value
  const state = checks.value
  if (!entry || busy.value || entry.order.delivered) return
  if (!forceReason && !state?.canCollect) return
  // 紙本票號: even an admin's 強制領票 records every ticket handed over
  if (state?.serialsMissing?.length) {
    panelError.value = `請先登記紙本票號：${serialsMissingText(state.serialsMissing)}`
    return
  }
  busy.value = true
  panelError.value = ''
  serialError.value = ''
  const { order } = entry
  try {
    const { ticketSerials = [], serialDuplicates = [], ...patch } = await updateOrderDelivery(order.id, true, {
      ...state.request,
      ...(forceReason ? { overrideReason: forceReason } : {}),
      ticketSerials: serialsRequest(plannedSerials(order, nextByStack.value, entry.serials))
    })
    const collected = { ...order, ...patch, delivered: true, ...(ticketSerials.length ? { ticketSerials } : {}) }
    // the next buyer's tickets are the ones after these
    advanceStacks(recordedSerials(collected))
    lastCollected = order.id
    emit('collected', collected)
    // the same student's next order takes the card from here
    if (state.cardOk) rememberCard(state.request.studentId)
    // an ID card finds this buyer's orders as they are now
    bornOn.clear()
    feedback('ok')
    // paid at the desk in the same step (an admin's 強制領票 too)
    const paidHere = !!state.request.markPaid
    const numbers = recordedSerialsText(collected)
    const way = forceReason
      ? '管理員強制領票'
      : state.rows.some((row) => row.state === 'excepted') ? '例外處理' : state.cardOk ? 'QR＋學生證' : state.needsIdCard ? (state.request.idCardRead ? 'QR＋掃描證件' : 'QR＋證件') : 'QR Code'
    // collected by itself (every check done) or with the button
    const auto = !forceReason && autoCollecting
    const how = `${way}${auto ? '・自動領票' : ''}${paidHere ? `・現場收款${state.money}` : ''}${numbers ? `・No. ${numbers}` : ''}`
    remember({ id: order.id, name: order.customerName || '', status: 'delivered', how })
    if (props.fixed) {
      entry.order = collected
      entry.duplicates = serialDuplicates
      return
    }
    current.value = null
    done.value = {
      name: order.customerName || order.id,
      tickets: (order.items || []).map((item) => ({ name: item.name, quantity: item.quantity })),
      money: moneyOf(order, paidHere),
      order: collected,
      duplicates: serialDuplicates
    }
  } catch (error) {
    console.error('Collect failed', error)
    feedback('bad')
    // no automatic retry: staff press the button
    autoSkip.value = order.id
    panelError.value = error.message || '領票失敗，請再按一次'
    if (error?.details?.delivered === true || /已領票/.test(error.message || '')) {
      entry.order = { ...entry.order, ...(error.details || {}), delivered: true }
    }
  } finally {
    busy.value = false
  }
}

// ---------- 都掃不到: an order number, a name, an email or a 學號, typed ----------
// A typed 學號 only finds the orders: it does not tick the student card.
// Returns '' or what was wrong with the text
async function search(text) {
  const query = classifySearch(text)
  if (!query) return `請輸入${SEARCH_HINT}`
  done.value = null
  if (query.kind === 'order') {
    await route(query.orderId, {})
    return ''
  }
  const label = searchLabel(query)
  await afterLoad()
  const sequence = ++loadSequence
  say(`查詢 ${label} 的訂單…`, 'info', 0)
  let found
  try {
    found = await lookupOrders(query)
  } catch (error) {
    if (sequence !== loadSequence) return ''
    notice.value = null
    console.error('Order lookup failed', error)
    return searchError(error)
  }
  if (sequence !== loadSequence) return ''
  notice.value = null
  const orders = found.orders || []
  if (!orders.length) return notFoundText(query)
  const pick = pickOrder(orders)
  if (pick) {
    await route(pick.id, {})
    return ''
  }
  const list = choices(orders)
  prompt.value = { kind: 'choose', title: `${label} 有 ${list.length} 筆訂單`, orders: list, scans: {} }
  return ''
}

// ---------- outside scans (a paired phone, a typed order number) ----------
// { orderId, ticketCode?, studentId? }
function receive(scan) {
  if (!scan?.orderId) return
  if (scan.ticketCode) {
    if (isNew(`remote:${scan.orderId}:${scan.ticketCode}`)) route(scan.orderId, { code: scan.ticketCode, via: 'phone' })
  } else if (scan.studentId) {
    handleCard(scan.studentId, scan.orderId, 'phone')
  } else {
    route(scan.orderId, {})
  }
}

// ---------- keyboard ----------
// another dialog (e.g. the guide) is open; one fading out no longer counts,
// so Enter works right after an exception is chosen
const dialogShown = () => [...document.querySelectorAll('.q-dialog__inner')]
  .some((element) => ![...element.classList].some((name) => name.endsWith('-leave-active')))

function onKey(event) {
  if (!props.keyboard || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
  const target = event.target
  if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
  if (panel.value?.dialogOpen?.() || dialogShown()) return
  // a focused button does its own thing on Enter, except one in a dialog
  // that is closing (pressed just now)
  const ownButton = target?.tagName === 'BUTTON' && !target.closest('.q-dialog__inner')
  // digits are a ticket number: the one shown is replaced by what is typed
  if (/^[0-9]$/.test(event.key) && !prompt.value) {
    const typing = current.value ? panel.value?.typeSerial?.(event.key) : done.value ? doneSerialBox.value?.type(event.key) : null
    if (typing) {
      event.preventDefault()
      return
    }
  }
  if (event.key === 'Enter' && current.value && checks.value?.canCollect && !ownButton) {
    event.preventDefault()
    collect()
  } else if (event.key === 'Escape') {
    if (prompt.value?.kind === 'choose') dismissChoice()
    else if (prompt.value) prompt.value = null
    else if (current.value && !props.fixed) clear()
    else if (done.value) done.value = null
  }
}

// ---------- every check done: collect by itself ----------
// held while staff have a question or a dialog open, are typing a ticket
// number, or are already sending
// the collect running is the automatic one (for 最近掃描)
let autoCollecting = false
watch(
  () => {
    const entry = current.value
    if (!entry || !checks.value?.auto || busy.value || prompt.value || serialEditing.value || panel.value?.dialogOpen?.()) return ''
    if (entry.order.id === autoSkip.value) return ''
    // 一人一帳號: staff read the other accounts' orders and press the button
    if (entry.samePerson === null || entry.samePerson?.length) return ''
    // a new countdown when what would be sent changes
    return JSON.stringify([entry.order.id, checks.value.request, serialsRequest(panelSerialRows.value)])
  },
  (key) => {
    clearTimeout(autoTimer)
    autoMs.value = key ? AUTO_MS : 0
    if (!key) return
    autoTimer = setTimeout(async () => {
      autoMs.value = 0
      autoCollecting = true
      try {
        await collect()
      } finally {
        autoCollecting = false
      }
    }, AUTO_MS)
  }
)

function stopAuto() {
  const entry = current.value
  if (!entry) return
  autoSkip.value = entry.order.id
  logStep(entry.order, 'auto_stopped')
}

// what a paired phone should scan for the order shown
watch(
  () => {
    const entry = current.value
    const need = checks.value?.need
    if (!entry || entry.order.delivered || !need || (!need.qr && !need.card)) return null
    return JSON.stringify({ orderId: entry.order.id, name: entry.order.customerName || '', qr: need.qr, card: need.card, done: need.done })
  },
  (value) => emit('need', value ? JSON.parse(value) : null),
  { immediate: true }
)

onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('storage', onStorage)
  fetchTicketTypes().then((types) => { ticketTypes.value = types }).catch((error) => console.error('Failed to load ticket types', error))
  if (props.initialOrderId) {
    const known = props.initialOrder?.id === props.initialOrderId ? props.initialOrder : null
    load(props.initialOrderId, props.initialScans, known)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('storage', onStorage)
  clearTimeout(noticeTimer)
  clearTimeout(flashTimer)
  clearTimeout(autoTimer)
  audio?.close?.()
})

defineExpose({ receive, search, load, clear, current })
</script>

<style scoped>
.station {
  --ok: #77bf8b;
  --bad: #e46868;
  --wait: #e4a468;
  --ink: #f2f0e9;
  --quiet: #9aa3ac;

  display: grid;
  gap: 20px;
  color: var(--ink);
}

@media (min-width: 900px) {
  .station.with-camera {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: start;
  }

  .station.with-camera .station-camera {
    position: sticky;
    top: 88px;
  }
}

.station-camera {
  display: flex;
  flex-direction: column;
  gap: 10px;
  transition: box-shadow .2s;
}

.flash-ok .station-camera :deep(.viewfinder) {
  box-shadow: 0 0 0 4px var(--ok);
}

.flash-bad .station-camera :deep(.viewfinder) {
  box-shadow: 0 0 0 4px var(--bad);
}

.station-main {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.station-notice {
  margin: 0;
  padding: 12px 14px;
  border-left: 3px solid var(--bad);
  background: rgba(228, 104, 104, .09);
  color: var(--ink);
  font-size: 15px;
  line-height: 1.6;
}

.station-notice.info {
  border-left-color: var(--wait);
  background: rgba(228, 164, 104, .08);
}

.station-prompt {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border: 1px solid var(--wait);
  background: rgba(228, 164, 104, .08);
}

.station-prompt p {
  margin: 0;
}

.prompt-title {
  font-size: 17px;
  font-weight: 800;
}

.prompt-text {
  color: rgba(242, 240, 233, .82);
  font-size: 14px;
  line-height: 1.6;
}

.prompt-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.prompt-primary,
.prompt-secondary {
  min-height: 44px;
  padding: 0 16px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
}

.prompt-primary {
  border-color: var(--wait);
  background: var(--wait);
  color: #120b04;
}

.prompt-secondary {
  align-self: flex-start;
}

.choose-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.choose-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 2px 12px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  background: rgba(255, 255, 255, .03);
  color: var(--ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.choose-row:hover {
  border-color: var(--wait);
}

.choose-row strong {
  font-size: 16px;
}

.choose-row span {
  color: var(--quiet);
  font-size: 13px;
}

.choose-state {
  grid-column: 2;
  grid-row: 1;
  color: var(--wait) !important;
}

.choose-state.done {
  color: var(--quiet) !important;
}

.station-done {
  padding: 28px 20px;
  border: 1px solid var(--ok);
  background: rgba(119, 191, 139, .1);
  text-align: center;
}

.station-done p {
  margin: 0;
}

.done-title {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--ok);
  font-size: 28px;
  font-weight: 800;
}

.done-name {
  margin-top: 8px !important;
  font-size: 22px;
  font-weight: 700;
}

.done-tickets {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 16px 0 0;
  padding: 0;
  list-style: none;
}

.done-tickets li {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 12px;
  font-size: clamp(1.5rem, 4vw, 2rem);
  font-weight: 800;
  line-height: 1.25;
}

.done-tickets strong {
  font-variant-numeric: tabular-nums;
}

.done-money {
  display: inline-flex;
  align-items: baseline;
  justify-content: center;
  gap: 10px;
  margin: 14px auto 0 !important;
  padding: 8px 16px;
  border: 1px solid var(--line);
  color: rgba(242, 240, 233, .8);
  font-size: 17px;
  font-weight: 700;
}

.done-money strong {
  font-size: clamp(1.5rem, 4vw, 2rem);
  font-variant-numeric: tabular-nums;
}

/* cash taken at the desk: the number staff act on */
.done-money.collect {
  border-color: var(--wait);
  background: rgba(228, 164, 104, .14);
  color: var(--wait);
}

.done-meta {
  margin-top: 12px !important;
  color: rgba(242, 240, 233, .8);
  font-size: 15px;
}

.done-serials {
  max-width: 460px;
  margin: 16px auto 0;
}

.station-done :deep(.order-entry) {
  margin-top: 18px;
  text-align: left;
}

.station-idle {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 36px 20px;
  border: 1px dashed var(--line);
  text-align: center;
}

.station-idle p {
  margin: 0;
}

.idle-icon {
  color: var(--wait);
}

.idle-title {
  font-size: 22px;
  font-weight: 800;
}

.idle-text {
  max-width: 34em;
  color: var(--quiet);
  font-size: 14px;
  line-height: 1.6;
}

.stacks {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.stacks-details {
  border: 1px solid var(--line);
}

.stacks-details summary {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
  padding: 10px 12px;
  cursor: pointer;
  font-size: 14px;
}

.stacks-label {
  color: var(--quiet);
  font-size: 12px;
  letter-spacing: .08em;
}

.stacks-next {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 16px;
}

.stacks-next strong {
  font: 800 16px 'JetBrains Mono', ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
}

.stacks-empty,
.stacks-note {
  color: var(--quiet);
  font-size: 13px;
  line-height: 1.6;
}

.stacks-note {
  margin: 0;
  padding: 0 12px 4px;
}

.stacks-details :deep(.serial-box) {
  border: 0;
}

.recent-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin: 0 0 6px;
}

.recent-clear,
.recent-more {
  padding: 4px 0;
  border: 0;
  background: transparent;
  color: var(--quiet);
  font: inherit;
  font-size: 12px;
  text-decoration: underline;
  cursor: pointer;
}

.recent-more {
  display: block;
  width: 100%;
  margin-top: 6px;
  padding: 8px 10px;
  border: 1px dashed var(--line);
  font-size: 13px;
  text-decoration: none;
}

.recent-title {
  margin: 0;
  color: var(--quiet);
  font-size: 12px;
  letter-spacing: .08em;
}

.recent ul {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.recent li button {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 14px;
  cursor: pointer;
}

.recent-name {
  flex: 0 0 auto;
  max-width: 45%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-meta {
  flex: 0 1 auto;
  min-width: 0;
  color: var(--quiet);
  font-size: 13px;
  text-align: right;
}

.recent-meta.open {
  color: var(--wait);
}

.recent-meta.gone {
  color: var(--bad);
}

/* a phone: the one button, once it can be pressed, stays under the thumb */
@media (max-width: 899px) {
  .station-main :deep(.collect-button.ready) {
    position: sticky;
    bottom: 12px;
    z-index: 2;
    box-shadow: 0 10px 30px rgba(0, 0, 0, .45);
  }
}
</style>
