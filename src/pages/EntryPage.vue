<template>
  <div class="entry-page">
    <main class="entry-content">
      <header class="page-heading">
        <div class="title-row">
          <div>
            <p class="eyebrow">入場驗票 <span>／ ENTRY</span></p>
            <h1>掃描紙本票號</h1>
          </div>
          <p class="count" :title="countError || '目前已入場的票數'">
            <strong>{{ count ?? '—' }}</strong>
            <span>張已入場</span>
          </p>
        </div>
      </header>

      <div class="entry-grid" :class="{ deciding: view !== 'scan' }">
        <section class="scan-column" aria-label="掃描票號">
          <TicketSerialScanner
            ref="scanner"
            :active="view === 'scan'"
            :device-id="savedCamera"
            :known="knownNumber"
            @read="onRead"
            @camera="saveCamera"
            @photo-failed="showError('這張照片讀不到票號，請重拍或直接輸入號碼', '')"
          />

          <form class="manual" novalidate @submit.prevent="submitTyped">
            <label for="entry-serial">讀不到時，輸入票號</label>
            <div class="manual-row">
              <span class="manual-no" aria-hidden="true">No.</span>
              <input
                id="entry-serial"
                v-model="typed"
                inputmode="numeric"
                autocomplete="off"
                autocapitalize="characters"
                spellcheck="false"
                enterkeyhint="search"
                placeholder="例如 0620"
                :maxlength="SERIAL_MAX + 4"
                :aria-invalid="!!typedError"
                :disabled="view === 'looking'"
                @input="typedError = ''"
              >
              <button type="submit" class="ghost-button" :disabled="view === 'looking'">查詢</button>
            </div>
            <p v-if="typedError" class="manual-error" role="alert">{{ typedError }}</p>
          </form>

          <!-- the page's own copy of the tickets: what a number is looked up in first -->
          <p class="index-line" :class="{ failed: !!indexError }" role="status">
            <template v-if="index">票號名單：{{ index.orders }} 筆訂單，{{ entryTime(index.at) }} 更新</template>
            <template v-else-if="indexError">{{ indexError }}</template>
            <template v-else><span class="spinner" aria-hidden="true" />票號名單下載中…</template>
            <button v-if="index || indexError" type="button" class="index-refresh" :disabled="indexLoading" @click="loadIndex">
              {{ indexLoading ? '更新中…' : '更新' }}
            </button>
          </p>
        </section>

        <section class="result-column" aria-live="polite">
          <!-- waiting for the next ticket -->
          <div v-if="view === 'scan'" class="waiting">
            <ScanLine :size="36" aria-hidden="true" />
            <p class="waiting-title">等待下一張票</p>
            <p class="waiting-text">把票上的紅色號碼對準相機，讀到就會查詢；放行前核對螢幕上的號碼與票種</p>
          </div>

          <div v-else-if="view === 'looking'" class="panel" role="status">
            <p class="panel-title"><span class="spinner" aria-hidden="true" />查詢 No. {{ asked.join('／') }}…</p>
          </div>

          <!-- both ways up are tickets: staff look -->
          <div v-else-if="view === 'numbers'" class="panel" role="dialog" aria-label="選擇號碼">
            <p class="panel-title">票上的號碼是哪一個？</p>
            <p class="panel-text">票可能拿反了，兩個號碼都是票；看手上的票選一個</p>
            <div class="choice-row">
              <button v-for="serial in resolved.serials" :key="serial" type="button" class="number-choice" @click="pickNumber(serial)">
                {{ serial }}
              </button>
            </div>
            <button type="button" class="ghost-button" @click="next">取消，重新掃描</button>
          </div>

          <!-- one number in several stacks: the ticket's type tells -->
          <div v-else-if="view === 'pick'" class="panel" role="dialog" aria-label="選擇票種">
            <p class="panel-title">No. {{ resolved.serial }} 有 {{ resolved.tickets.length }} 張票</p>
            <p class="panel-text">看票上印的票種，選相同的那一張</p>
            <div class="pick-list">
              <button v-for="ticket in resolved.tickets" :key="ticket.id" type="button" class="pick-row" :data-tone="statusOf(ticket).tone" @click="pickTicket(ticket)">
                <strong>{{ ticket.name || '票種不明' }}</strong>
                <span>{{ ticket.order?.customerName || '未登記' }}</span>
                <span class="pick-status">{{ statusOf(ticket).label }}</span>
              </button>
            </div>
            <button type="button" class="ghost-button" @click="next">取消，重新掃描</button>
          </div>

          <!-- the verdict -->
          <article v-else-if="view === 'ticket' && selected" class="verdict" :data-tone="verdict.tone" role="alert">
            <header class="verdict-band">
              <component :is="verdictIcon" :size="30" :stroke-width="2.5" aria-hidden="true" />
              <h2>{{ verdict.label }}</h2>
            </header>
            <div class="verdict-body">
              <p class="verdict-number">
                <span class="verdict-type">{{ selected.name || '票種不明' }}</span>
                <span class="verdict-no">No.</span>
                <strong>{{ selected.serial }}</strong>
              </p>
              <p v-if="selected.scalper" class="flag stop">{{ SCALPER_LABELS[selected.scalper] }}</p>
              <p v-if="selected.entry?.active" class="flag stop">{{ enteredText(selected.entry) }}</p>

              <dl v-if="selected.order" class="buyer">
                <div><dt>購票人</dt><dd>{{ selected.order.customerName || '（未填姓名）' }}</dd></div>
                <div v-if="selected.order.school"><dt>學校</dt><dd>{{ selected.order.school }}</dd></div>
                <div><dt>訂單</dt><dd>{{ itemsText(selected.order) }}<span v-if="selected.order.complimentary" class="tag">公關票</span><span v-if="selected.order.streetSale" class="tag">路宣</span></dd></div>
                <div>
                  <dt>編號</dt>
                  <dd><router-link :to="{ name: 'admin-order-detail', params: { id: selected.order.id } }" class="order-link">{{ selected.order.id }}</router-link></dd>
                </div>
              </dl>
              <p class="verdict-note">{{ verdict.note }}</p>
              <p v-if="checking" class="check-line" role="status"><span class="spinner" aria-hidden="true" />與伺服器核對中…</p>
              <p v-else-if="checkFailed" class="check-line failed" role="alert">
                連不上伺服器，這是 {{ entryTime(index?.at) }} 的名單；放行時會再檢查一次
              </p>
              <p v-if="resolved?.others?.length" class="verdict-note">
                票拿反了？
                <button v-for="serial in resolved.others" :key="serial" type="button" class="chip" @click="lookup([serial])">查 No. {{ serial }}</button>
              </p>
              <p v-if="actionError" class="action-error" role="alert">{{ actionError }}</p>
            </div>
            <footer class="verdict-actions">
              <template v-if="selected.status === 'ok'">
                <button type="button" class="enter-button" :disabled="busy" @click="enter">{{ busy ? '處理中…' : '確認入場' }}</button>
                <button type="button" class="ghost-button" :disabled="busy" @click="next">取消</button>
              </template>
              <template v-else-if="selected.status === 'unregistered'">
                <button v-if="!confirmLoose" type="button" class="warn-button" @click="confirmLoose = true">仍要入場</button>
                <button v-else type="button" class="enter-button" :disabled="busy" @click="enter">{{ busy ? '處理中…' : '確定票是真的，放行' }}</button>
                <button type="button" class="ghost-button" :disabled="busy" @click="next">不放行</button>
              </template>
              <template v-else>
                <button type="button" class="next-button" @click="next">下一張</button>
                <button v-if="selected.entry?.active && canUndo(selected.entry)" type="button" class="ghost-button" :disabled="busy" @click="undoFromVerdict">撤銷這筆入場</button>
              </template>
            </footer>
          </article>

          <article v-else-if="view === 'done'" class="verdict" data-tone="ok" role="status">
            <header class="verdict-band">
              <Check :size="30" :stroke-width="3" aria-hidden="true" />
              <h2>已入場</h2>
            </header>
            <div class="verdict-body">
              <p class="verdict-number">
                <span class="verdict-type">{{ selected?.name || '票種不明' }}</span>
                <span class="verdict-no">No.</span>
                <strong>{{ selected?.serial }}</strong>
              </p>
              <p v-if="selected?.order" class="verdict-note">{{ selected.order.customerName }}</p>
            </div>
            <footer class="verdict-actions">
              <button type="button" class="next-button" @click="next">下一張</button>
            </footer>
          </article>

          <div v-else-if="view === 'error'" class="panel error" role="alert">
            <p class="panel-title">{{ errorText }}</p>
            <div class="choice-row">
              <button v-if="asked.length" type="button" class="next-button" @click="lookup(asked)">再查一次</button>
              <button type="button" class="ghost-button" @click="next">重新掃描</button>
            </div>
          </div>

          <!-- the last entries, at every door -->
          <section class="recent" aria-label="最近入場">
            <h2>最近入場</h2>
            <p v-if="recentError" class="recent-error" role="alert">{{ recentError }}</p>
            <p v-else-if="!recent.length" class="recent-empty">還沒有人入場</p>
            <ul v-else>
              <li v-for="entry in recent" :key="entry.id" :class="{ undone: !entry.active }">
                <div class="recent-main">
                  <span class="recent-serial">No. {{ entry.serial }}</span>
                  <span class="recent-name">{{ entry.customerName || (entry.unregistered ? '未登記票號' : '') }}</span>
                  <span class="recent-meta">
                    {{ entry.name || '票種不明' }}・{{ entryTime(entry.enteredAt) }} {{ entry.enteredByName }}
                    <template v-if="!entry.active">・已撤銷（{{ entry.undoneByName }}）</template>
                  </span>
                </div>
                <template v-if="entry.active && canUndo(entry)">
                  <button v-if="undoing !== entry.id" type="button" class="undo-button" @click="startUndo(entry)">撤銷</button>
                  <form v-else class="undo-form" @submit.prevent="confirmUndo(entry)">
                    <input v-model="undoReason" :maxlength="REASON_MAX" placeholder="原因（選填）" aria-label="撤銷原因">
                    <button type="submit" class="undo-confirm" :disabled="busy">確定撤銷</button>
                    <button type="button" class="undo-button" @click="undoing = ''">取消</button>
                  </form>
                </template>
              </li>
            </ul>
          </section>
        </section>
      </div>
    </main>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { Ban, Check, CircleAlert, ScanLine, TriangleAlert } from 'lucide-vue-next'
import TicketSerialScanner from 'src/components/TicketSerialScanner.vue'
import { countEntered, enterTicket, fetchEntryIndex, lookupTickets, undoTicketEntry, watchActiveEntries, watchRecentEntries } from 'src/services/ticketEntryService'
import { useAuthStore } from 'src/stores/auth'
import { DEFAULT_RANGES_TEXT } from 'src/utils/serialStock'
import { SERIAL_MAX, cleanSerial } from 'src/utils/ticketSerials'
import {
  REASON_MAX,
  SCALPER_LABELS,
  createEntryIndex,
  enteredText,
  entryTime,
  itemsText,
  lookupSerials,
  resolveLookup,
  sameLookup,
  statusOf
} from 'src/utils/ticketEntries'

// 入場驗票: door staff read the number off each paper ticket (or type it),
// see whose it is and whether it may come in, and let it in. A ticket that
// came in already, has a 黃牛紀錄, or whose order was cancelled, made
// invalid or never paid is refused (functions/lib/ticketEntries.js).
//
// A number is looked up at once in the page's own copy of the tickets
// (ticketEntryIndex, with the entries it listens to), and the functions are
// asked as well: their answer takes the copy's place where it differs. With
// no copy yet, the page waits for the functions as it used to.
const auth = useAuthStore()

const CAMERA_KEY = 'cksc.entryCamera'
// the copy of the tickets is fetched again this often, and when the page
// comes back into view with one older than INDEX_STALE_MS
const INDEX_EVERY_MS = 5 * 60000
const INDEX_STALE_MS = 60000
// how long 已入場 stays before the camera reads the next ticket
const DONE_MS = 1600

const scanner = ref(null)
// scan | looking | numbers | pick | ticket | done | error
const view = ref('scan')
const asked = ref([])
const resolved = ref(null)
const selected = ref(null)
const busy = ref(false)
const actionError = ref('')
const errorText = ref('')
const confirmLoose = ref(false)
const typed = ref('')
const typedError = ref('')

// the page's own copy of the tickets (createEntryIndex), and who is in now
const index = shallowRef(null)
const indexError = ref('')
const indexLoading = ref(false)
let activeEntries = null
// the functions are being asked about the lookup shown; they could not be
const checking = ref(false)
const checkFailed = ref(false)

const count = ref(null)
const countError = ref('')
const recent = ref([])
const recentError = ref('')
const undoing = ref('')
const undoReason = ref('')

const verdict = computed(() => statusOf(selected.value))
const verdictIcon = computed(() => ({ ok: Check, warn: TriangleAlert, stop: selected.value?.status === 'entered' ? CircleAlert : Ban })[verdict.value.tone])

const canUndo = (entry) => auth.isAdmin || (!!entry?.enteredByUid && entry.enteredByUid === auth.user?.uid)

function readStored(key) {
  try {
    return localStorage.getItem(key) || ''
  } catch {
    return ''
  }
}
const savedCamera = readStored(CAMERA_KEY)
function saveCamera(deviceId) {
  try {
    if (deviceId) localStorage.setItem(CAMERA_KEY, deviceId)
    else localStorage.removeItem(CAMERA_KEY)
  } catch {
    // remembered until the page is closed
  }
}

const buzz = (tone) => navigator.vibrate?.(tone === 'ok' ? 60 : tone === 'warn' ? [80, 60, 80] : [220, 90, 220])

function errorMessage(error, fallback) {
  const code = String(error?.code || '').replace('functions/', '')
  if (code === 'unavailable' || code === 'deadline-exceeded' || !navigator.onLine) return '網路不穩，請再試一次'
  if (code === 'permission-denied') return error?.message || '權限不足'
  if (code === 'internal' || code === 'unknown') return fallback
  return error?.message || fallback
}

function showError(text, ...serials) {
  errorText.value = text
  asked.value = serials.filter(Boolean)
  view.value = 'error'
}

// ---------- looking up ----------

function onRead(read) {
  lookup(lookupSerials(read))
}

function submitTyped() {
  const serial = cleanSerial(typed.value)
  if (!serial) {
    typedError.value = `請輸入票上的號碼，最多 ${SERIAL_MAX} 個英數字`
    return
  }
  typed.value = ''
  document.activeElement?.blur?.()
  lookup([serial])
}

// what the copy knows of a number, for the camera: a number that is no
// ticket takes a frame more to be believed
const knownNumber = (serial) => (index.value ? index.value.known(serial) : true)

let lookupRun = 0

// `ask`: the functions alone, as the copy is behind what the page just did
async function lookup(serials, { ask = false } = {}) {
  const run = ++lookupRun
  asked.value = serials
  selected.value = null
  resolved.value = null
  actionError.value = ''
  confirmLoose.value = false
  checkFailed.value = false
  // at once, from the page's own copy
  const local = !ask && index.value && activeEntries ? index.value.lookup(serials, activeEntries) : null
  if (local && show(local)) checking.value = true
  else view.value = 'looking'
  try {
    const results = await lookupTickets(serials)
    if (run !== lookupRun) return
    // staff went on with the copy's answer: markTicketEntry has checked it
    if (checking.value && (busy.value || view.value === 'done')) return
    if (checking.value && sameLookup(local, results)) return
    if (!show(results)) throw new Error('empty lookup')
  } catch (error) {
    if (run !== lookupRun) return
    console.error('Ticket lookup failed', error)
    if (checking.value) checkFailed.value = true
    else showError(errorMessage(error, '查詢失敗，請再試一次'), ...serials)
  } finally {
    if (run === lookupRun) checking.value = false
  }
}

// a lookup's answer on the page; false when it has nothing to show
function show(results) {
  const shown = resolveLookup(results)
  if (!shown) return false
  resolved.value = shown
  confirmLoose.value = false
  if (shown.kind === 'numbers') {
    selected.value = null
    view.value = 'numbers'
    buzz('warn')
  } else if (shown.tickets.length > 1) {
    selected.value = null
    view.value = 'pick'
    buzz('warn')
  } else {
    pickTicket(shown.tickets[0])
  }
  return true
}

async function pickNumber(serial) {
  await lookup([serial])
}

function pickTicket(ticket) {
  selected.value = ticket
  view.value = 'ticket'
  buzz(statusOf(ticket).tone)
}

// ---------- letting in ----------

let doneTimer = 0

async function enter() {
  const ticket = selected.value
  if (!ticket || busy.value) return
  busy.value = true
  actionError.value = ''
  try {
    const entry = await enterTicket({
      serial: ticket.serial,
      stack: ticket.stack,
      orderId: ticket.order?.id || '',
      unregistered: ticket.status === 'unregistered'
    })
    admitted(ticket, entry)
  } catch (error) {
    const code = String(error?.code || '').replace('functions/', '')
    const details = error?.details || {}
    if (code === 'already-exists' && details.entry) {
      // this page's own entry, whose answer was lost: it went through
      const mine = details.entry.enteredByUid === auth.user?.uid && Date.now() - Date.parse(details.entry.enteredAt) < 120000
      if (mine) return admitted(ticket, details.entry)
      selected.value = { ...ticket, status: 'entered', entry: details.entry }
      buzz('stop')
    } else if (code === 'failed-precondition' && details.status) {
      selected.value = { ...ticket, status: details.status, scalper: details.scalper || ticket.scalper }
      buzz('stop')
    } else {
      console.error('Entering the ticket failed', error)
      actionError.value = errorMessage(error, '沒有放行成功，請再試一次')
    }
  } finally {
    busy.value = false
  }
}

function admitted(ticket, entry) {
  selected.value = { ...ticket, entry }
  view.value = 'done'
  buzz('ok')
  refreshCount()
  clearTimeout(doneTimer)
  doneTimer = setTimeout(() => {
    if (view.value === 'done') next()
  }, DONE_MS)
}

// back to the camera; the ticket just dealt with is not read again at once
function next() {
  clearTimeout(doneTimer)
  // an answer still on its way is for a ticket no longer shown
  lookupRun++
  checking.value = false
  checkFailed.value = false
  const serial = selected.value?.serial || asked.value[0]
  if (serial) scanner.value?.skip(serial)
  view.value = 'scan'
  selected.value = null
  resolved.value = null
  actionError.value = ''
  confirmLoose.value = false
}

// ---------- undoing ----------

function startUndo(entry) {
  undoing.value = entry.id
  undoReason.value = ''
}

async function undo(id, reason) {
  busy.value = true
  try {
    await undoTicketEntry(id, reason)
    refreshCount()
    return true
  } catch (error) {
    console.error('Undoing the entry failed', error)
    actionError.value = errorMessage(error, '撤銷失敗，請再試一次')
    recentError.value = view.value === 'ticket' ? '' : actionError.value
    return false
  } finally {
    busy.value = false
  }
}

async function confirmUndo(entry) {
  if (await undo(entry.id, undoReason.value.trim())) undoing.value = ''
}

async function undoFromVerdict() {
  const ticket = selected.value
  if (ticket?.entry && (await undo(ticket.entry.id, '入場驗票畫面撤銷'))) lookup([ticket.serial], { ask: true })
}

// ---------- the count and the list ----------

async function refreshCount() {
  try {
    count.value = await countEntered()
    countError.value = ''
  } catch (error) {
    console.error('Counting entries failed', error)
    countError.value = '入場人數讀取失敗'
  }
}

// ---------- the page's own copy of the tickets ----------

async function loadIndex() {
  if (indexLoading.value) return
  indexLoading.value = true
  try {
    index.value = createEntryIndex(await fetchEntryIndex(), { defaultRanges: DEFAULT_RANGES_TEXT })
    indexError.value = ''
  } catch (error) {
    console.error('The ticket list failed to load', error)
    // the copy from before, if any, is still good to look up in first
    indexError.value = index.value ? '' : '票號名單下載失敗，改為逐張向伺服器查詢'
  } finally {
    indexLoading.value = false
  }
}

function onVisible() {
  if (document.hidden) return
  const age = Date.now() - Date.parse(index.value?.at || 0)
  if (!index.value || age > INDEX_STALE_MS) loadIndex()
}

let stopRecent = null
let stopActive = null
let countTimer = 0
let indexTimer = 0

onMounted(() => {
  refreshCount()
  countTimer = setInterval(refreshCount, 30000)
  loadIndex()
  indexTimer = setInterval(() => {
    if (!document.hidden) loadIndex()
  }, INDEX_EVERY_MS)
  document.addEventListener('visibilitychange', onVisible)
  stopActive = watchActiveEntries(
    (entries) => { activeEntries = entries },
    (error) => {
      // without who is in, the copy cannot say 已入場過: the functions are asked alone
      console.error('Active entries failed', error)
      activeEntries = null
    }
  )
  stopRecent = watchRecentEntries(
    (entries) => {
      recent.value = entries
      recentError.value = ''
    },
    (error) => {
      console.error('Recent entries failed', error)
      recentError.value = '最近入場讀取失敗，請重新整理'
    }
  )
})

onBeforeUnmount(() => {
  clearTimeout(doneTimer)
  clearInterval(countTimer)
  clearInterval(indexTimer)
  document.removeEventListener('visibilitychange', onVisible)
  stopRecent?.()
  stopActive?.()
})
</script>

<style scoped>
.entry-page {
  --void: #050608;
  --surface-soft: #11151b;
  --lunar: #9aa3ac;
  --off-white: #f2f0e9;
  --ember: #e4a468;
  --ok: #77bf8b;
  --warn: #e2c35b;
  --stop: #e07f7f;
  --line: rgba(242, 240, 233, .14);
  --line-soft: rgba(242, 240, 233, .08);

  min-height: 100vh;
  padding: 96px 16px 80px;
  background:
    radial-gradient(ellipse 60% 40% at 90% 0%, rgba(228, 164, 104, .07), transparent 65%),
    var(--void);
  color: var(--off-white);
  font-family: 'Manrope', 'Noto Sans TC', sans-serif;
  -webkit-font-smoothing: antialiased;
}

.entry-content {
  width: min(100%, 1120px);
  margin: 0 auto;
}

.page-heading {
  margin-bottom: 16px;
  padding: 14px 0;
  border-top: 1px solid var(--line-soft);
  border-bottom: 1px solid var(--line-soft);
}

.title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.eyebrow {
  margin: 0 0 4px;
  color: var(--ember);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .28em;
}

.eyebrow span {
  color: rgba(242, 240, 233, .55);
  letter-spacing: .12em;
}

h1 {
  margin: 0;
  font-family: 'Noto Sans TC', 'Manrope', sans-serif;
  font-size: clamp(1.5rem, 5vw, 2rem);
  font-weight: 800;
  line-height: 1.3;
}

.count {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  margin: 0;
  color: var(--lunar);
  font-size: 12px;
}

.count strong {
  color: var(--off-white);
  font: 800 clamp(1.6rem, 6vw, 2.2rem) / 1 'JetBrains Mono', ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
}

.entry-grid {
  display: grid;
  gap: 16px;
}

/* a phone: the verdict comes first, right under the heading */
.entry-grid.deciding .result-column {
  order: -1;
}

@media (min-width: 900px) {
  .entry-grid {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: start;
  }

  .entry-grid.deciding .result-column {
    order: 0;
  }
}

.scan-column,
.result-column {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.manual {
  padding: 14px;
  border: 1px solid var(--line-soft);
  background: rgba(255, 255, 255, .02);
}

.manual label {
  display: block;
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 700;
}

.manual-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.manual-no {
  color: var(--lunar);
  font: 700 15px 'JetBrains Mono', ui-monospace, monospace;
}

.manual-row input {
  flex: 1;
  min-width: 0;
  height: 48px;
  padding: 0 12px;
  border: 1px solid rgba(242, 240, 233, .28);
  border-radius: 0;
  background: rgba(0, 0, 0, .25);
  color: var(--off-white);
  /* !important: larger than app.scss's 16px floor for fields on touch screens */
  font: 800 22px 'JetBrains Mono', ui-monospace, monospace !important;
  letter-spacing: .06em;
}

.manual-row input::placeholder {
  color: var(--lunar);
  font: 400 15px 'Manrope', 'Noto Sans TC', sans-serif;
  letter-spacing: 0;
}

.manual-row input:focus {
  outline: 2px solid var(--ember);
  outline-offset: 1px;
}

.index-line,
.check-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
  color: var(--lunar);
  font-size: 12px;
  line-height: 1.6;
}

.index-line.failed,
.check-line.failed {
  color: var(--warn);
}

.index-refresh {
  padding: 2px 8px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--off-white);
  font: inherit;
  cursor: pointer;
}

.index-refresh:hover:not(:disabled) {
  border-color: var(--ember);
  color: var(--ember);
}

.index-refresh:disabled {
  opacity: .5;
  cursor: default;
}

.manual-error,
.action-error,
.recent-error {
  margin: 8px 0 0;
  color: var(--stop);
  font-size: 13px;
  line-height: 1.5;
}

.ghost-button,
.next-button,
.enter-button,
.warn-button,
.chip {
  min-height: 44px;
  padding: 0 18px;
  border: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
  color: var(--off-white);
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}

.ghost-button:hover:not(:disabled),
.chip:hover {
  border-color: rgba(242, 240, 233, .4);
  background: var(--surface-soft);
}

.next-button {
  border-color: var(--ember);
  background: var(--ember);
  color: #120b04;
}

.enter-button {
  flex: 1;
  min-height: 56px;
  border-color: var(--ok);
  background: var(--ok);
  color: #07130b;
  font-size: 18px;
}

.warn-button {
  flex: 1;
  min-height: 56px;
  border-color: var(--warn);
  color: var(--warn);
  font-size: 16px;
}

button:disabled {
  opacity: .55;
  cursor: progress;
}

.chip {
  min-height: 34px;
  margin-left: 6px;
  padding: 0 12px;
  font-size: 13px;
}

.waiting,
.panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 28px 20px;
  border: 1px solid var(--line);
  background: rgba(255, 255, 255, .03);
  text-align: center;
}

.waiting {
  color: var(--lunar);
}

.waiting-title,
.panel-title {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  color: var(--off-white);
  font-size: 18px;
  font-weight: 800;
}

.waiting-text,
.panel-text {
  margin: 0;
  color: var(--lunar);
  font-size: 14px;
  line-height: 1.6;
}

.panel.error {
  border-color: rgba(224, 127, 127, .5);
}

.choice-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
}

.number-choice {
  min-width: 132px;
  min-height: 72px;
  border: 2px solid var(--ember);
  background: rgba(228, 164, 104, .08);
  color: var(--off-white);
  font: 800 34px 'JetBrains Mono', ui-monospace, monospace;
  letter-spacing: .04em;
  cursor: pointer;
}

.pick-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.pick-row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 2px 12px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-left: 4px solid var(--ok);
  background: transparent;
  color: var(--off-white);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.pick-row[data-tone='warn'] { border-left-color: var(--warn); }
.pick-row[data-tone='stop'] { border-left-color: var(--stop); }

.pick-row strong {
  font-size: 16px;
}

.pick-row span {
  color: var(--lunar);
  font-size: 13px;
}

.pick-status {
  grid-row: 1 / span 2;
  grid-column: 2;
  align-self: center;
  color: var(--off-white) !important;
  font-weight: 700;
}

/* the verdict: its colour says it before anything is read */
.verdict {
  --tone: var(--ok);

  border: 2px solid var(--tone);
  background: rgba(255, 255, 255, .03);
}

.verdict[data-tone='warn'] { --tone: var(--warn); }
.verdict[data-tone='stop'] { --tone: var(--stop); }

.verdict-band {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 18px;
  background: var(--tone);
  color: #0b0b0c;
}

.verdict-band h2 {
  margin: 0;
  font-family: 'Noto Sans TC', 'Manrope', sans-serif;
  font-size: clamp(1.4rem, 6vw, 1.9rem);
  font-weight: 900;
  line-height: 1.2;
}

.verdict-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 18px 6px;
}

.verdict-body p {
  margin: 0;
}

.verdict-number {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 10px;
}

.verdict-type {
  width: 100%;
  color: var(--lunar);
  font-size: 14px;
  font-weight: 700;
}

.verdict-no {
  color: var(--lunar);
  font: 700 16px 'JetBrains Mono', ui-monospace, monospace;
}

.verdict-number strong {
  font: 800 clamp(2.6rem, 12vw, 3.6rem) / 1 'JetBrains Mono', ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
  letter-spacing: .03em;
}

.flag {
  padding: 8px 12px;
  border-left: 3px solid var(--tone);
  background: rgba(224, 127, 127, .1);
  font-size: 15px;
  font-weight: 800;
}

.buyer {
  display: grid;
  gap: 6px;
  margin: 0;
}

.buyer div {
  display: grid;
  grid-template-columns: 4.5em 1fr;
  gap: 10px;
}

.buyer dt {
  color: var(--lunar);
  font-size: 13px;
}

.buyer dd {
  margin: 0;
  font-size: 15px;
  overflow-wrap: anywhere;
}

.buyer div:first-child dd {
  font-size: 20px;
  font-weight: 800;
}

.tag {
  margin-left: 8px;
  padding: 1px 8px;
  border: 1px solid var(--line);
  color: var(--ember);
  font-size: 12px;
}

.order-link {
  color: var(--lunar);
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 13px;
}

.verdict-note {
  color: var(--lunar);
  font-size: 14px;
  line-height: 1.6;
}

.verdict-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding: 14px 18px 18px;
}

.spinner {
  width: 16px;
  height: 16px;
  border: 2px solid rgba(242, 240, 233, .3);
  border-top-color: var(--off-white);
  border-radius: 50%;
  animation: spin .8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.recent {
  padding: 14px;
  border: 1px solid var(--line-soft);
}

.recent h2 {
  margin: 0 0 10px;
  color: var(--lunar);
  font-size: 13px;
  /* Quasar's h2 is 60px tall */
  line-height: 1.4;
  font-weight: 700;
  letter-spacing: .08em;
}

.recent-empty {
  margin: 0;
  color: var(--lunar);
  font-size: 13px;
}

.recent ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.recent li {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 10px 0;
  border-top: 1px solid var(--line-soft);
}

.recent-main {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 2px 12px;
  flex: 1;
  min-width: 0;
}

.recent-serial {
  font: 800 16px 'JetBrains Mono', ui-monospace, monospace;
}

.recent-name {
  font-size: 15px;
  font-weight: 700;
  overflow-wrap: anywhere;
}

.recent-meta {
  grid-column: 1 / -1;
  color: var(--lunar);
  font-size: 12px;
}

.recent li.undone .recent-serial,
.recent li.undone .recent-name {
  color: var(--lunar);
  text-decoration: line-through;
}

.undo-button,
.undo-confirm {
  min-height: 34px;
  padding: 0 12px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--lunar);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.undo-confirm {
  border-color: var(--stop);
  color: var(--stop);
}

.undo-form {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  width: 100%;
}

.undo-form input {
  flex: 1 1 140px;
  min-width: 0;
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
  color: var(--off-white);
  font-size: 14px;
}

@media (prefers-reduced-motion: reduce) {
  .spinner { animation: none; }
}
</style>
