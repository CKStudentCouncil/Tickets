<template>
  <section class="serial-box" :class="{ saved, compact, centered, busy }" :aria-busy="busy" :aria-label="title">
    <p v-if="title" class="serial-title">
      <Ticket :size="compact ? 14 : 16" aria-hidden="true" />
      <span>{{ title }}</span>
    </p>

    <div v-for="row in rows" :key="row.stack" class="serial-row">
      <p class="serial-stack">
        <span>{{ row.name }}</span>
        <span v-if="row.count > 1" class="serial-count">{{ row.count }} 張</span>
      </p>

      <!-- typing: the first number; the rest follow it unless 不連號 -->
      <form v-if="formOpen(row) && drafts[row.stack]" class="serial-form" novalidate @submit.prevent="submit(row)">
        <!-- the camera first: the number read off the ticket; typing below
             when it cannot be read -->
        <div v-if="scannerFor === row.stack" class="serial-scan">
          <div v-if="choices[row.stack]" class="serial-choose" role="group" aria-label="選擇號碼">
            <p>票可能拿反了，看手上的票：號碼是？</p>
            <div class="serial-choices">
              <button v-for="serial in choices[row.stack]" :key="serial" type="button" class="serial-choice" @click="takeSerial(row, serial)">{{ serial }}</button>
              <button type="button" class="serial-plain" @click="rescan(row)">都不是，重掃</button>
            </div>
          </div>
          <TicketSerialScanner
            compact
            :active="!busy && !choices[row.stack]"
            :hint="row.count > 1 ? '把要交付的第一張票的紅色號碼對準相機' : '把要交付的票的紅色號碼對準相機'"
            @read="onScanRead(row, $event)"
            @photo-failed="scanNotes[row.stack] = '照片讀不到號碼，請重拍或直接輸入'"
          />
          <p class="serial-hint" :class="{ bad: scanNotes[row.stack] }">{{ scanNotes[row.stack] || '讀不到就直接在下面輸入號碼' }}</p>
        </div>

        <div v-if="!drafts[row.stack]?.each" class="serial-entry">
          <span class="serial-no" aria-hidden="true">No.</span>
          <input
            :ref="(element) => setInput(row.stack, element)"
            v-model="drafts[row.stack].values[0]"
            class="serial-input"
            :inputmode="letters ? 'text' : 'numeric'"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            enterkeyhint="done"
            :maxlength="SERIAL_MAX + 4"
            :placeholder="row.count > 1 ? '第一張的號碼' : '票上的號碼'"
            :aria-label="`${row.name}${row.count > 1 ? '第一張' : ''}的票號`"
            :aria-invalid="!!draftError(row)"
            :disabled="busy"
            @focus="begin(row)"
            @blur="blurred(row, $event)"
            @keydown.esc.stop.prevent="cancel(row)"
          >
        </div>
        <div v-else class="serial-each">
          <label v-for="index in row.count" :key="index">
            <span>第 {{ index }} 張</span>
            <input
              :ref="(element) => index === 1 && setInput(row.stack, element)"
              v-model="drafts[row.stack].values[index - 1]"
              class="serial-input"
              :inputmode="letters ? 'text' : 'numeric'"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
              :maxlength="SERIAL_MAX + 4"
              :disabled="busy"
              @keydown.esc.stop.prevent="cancel(row)"
            >
          </label>
        </div>

        <template v-if="editing === row.stack">
          <p v-if="draftError(row)" class="serial-hint bad" role="alert">{{ draftError(row) }}</p>
          <p v-else-if="row.count > 1 && !drafts[row.stack].each && draftSerials(row).length" class="serial-hint">
            共 {{ draftSerials(row).length }} 張：No. {{ serialsText(draftSerials(row)) }}
          </p>
          <div class="serial-actions">
            <button type="submit" class="serial-save" :disabled="busy || !canSubmit(row)">{{ saved ? '儲存' : '確定' }}</button>
            <button v-if="row.serials.length" type="button" class="serial-plain" :disabled="busy" @click="cancel(row)">取消</button>
            <button v-if="row.count > 1 && !drafts[row.stack].each" type="button" class="serial-plain" :disabled="busy" @click="splitDraft(row)">不連號</button>
            <button type="button" class="serial-plain" :disabled="busy" :aria-pressed="letters" title="票號有英文字母時按這個" @click="toggleLetters(row)">ABC</button>
            <button v-if="scan && scannerFor !== row.stack" type="button" class="serial-plain" :disabled="busy" @click="openScanner(row)">
              <Camera :size="14" aria-hidden="true" />掃描
            </button>
            <button v-else-if="scannerFor === row.stack" type="button" class="serial-plain" :disabled="busy" @click="closeScanner(row)">改用輸入</button>
            <button v-if="row.serials.length && !required" type="button" class="serial-plain skip" :disabled="busy" @click="skip(row)">{{ saved ? '清除票號' : '這筆不記' }}</button>
          </div>
        </template>
        <div v-else class="serial-idle">
          <p class="serial-hint">{{ emptyHint }}</p>
          <button v-if="scan && scannerFor !== row.stack" type="button" class="serial-plain" :disabled="busy" @click="openScanner(row)">
            <Camera :size="14" aria-hidden="true" />掃描票號
          </button>
          <button v-else-if="scannerFor === row.stack" type="button" class="serial-plain" :disabled="busy" @click="closeScanner(row)">不用相機</button>
        </div>
      </form>

      <!-- the number, as large as anything on the screen -->
      <p v-else-if="!row.serials.length" class="serial-hint">未記錄</p>
      <template v-else>
        <component
          :is="editable ? 'button' : 'div'"
          class="serial-number"
          :type="editable ? 'button' : undefined"
          :disabled="editable ? busy : undefined"
          :title="editable ? '號碼不對？點這裡改' : undefined"
          @click="editable && edit(row)"
        >
          <span class="serial-no" aria-hidden="true">No.</span>
          <span class="sr-only">票號</span>
          <span class="serial-digits">{{ serialsText(row.serials) }}</span>
          <span v-if="editable" class="serial-edit"><Pencil :size="compact ? 13 : 15" aria-hidden="true" />改</span>
        </component>
        <p v-if="note(row)" class="serial-hint">{{ note(row) }}</p>
      </template>
    </div>

    <p v-if="warning" class="serial-warning" role="alert">
      <TriangleAlert :size="16" aria-hidden="true" />
      <span>{{ warning }}</span>
    </p>
    <p v-if="error" class="serial-error" role="alert">{{ error }}</p>
  </section>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { Camera, Pencil, Ticket, TriangleAlert } from 'lucide-vue-next'
import TicketSerialScanner from 'src/components/TicketSerialScanner.vue'
import { chooseSerial } from 'src/utils/ticketSerialOcr'
import { SERIAL_MAX, cleanSerial, serialRun, serialsText } from 'src/utils/ticketSerials'

// 紙本票號: the numbers of the paper tickets to hand over, one row per
// stack (src/utils/ticketSerials.js). A row shows its number large, since
// staff compare it with the ticket in their hand; pressing it (or, at a
// computer, just typing digits) changes it. A row without a number is an
// input already; `required` (領票) has every ticket recorded.
const props = defineProps({
  // [{ stack, name, count, serials, source }]; source: next (offered from
  // the stack) | typed | none | saved
  rows: { type: Array, required: true },
  title: { type: String, default: '' },
  // the numbers are on the order already: changes are saved at once
  saved: { type: Boolean, default: false },
  editable: { type: Boolean, default: true },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
  // a number that is on another order too
  warning: { type: String, default: '' },
  // under a row that has no number yet
  emptyHint: { type: String, default: '選填：記下後，下一位會自動接著排' },
  // every ticket needs its number (領票): no 這筆不記 or 清除票號, and a
  // 不連號 row is sent with all of them
  required: { type: Boolean, default: false },
  // smaller, for a line of settings
  compact: { type: Boolean, default: false },
  centered: { type: Boolean, default: false },
  // the camera reads the number off the ticket (TicketSerialScanner.vue):
  // `scan` offers it, `scanFirst` opens it for a row that needs a number and
  // for one being changed, typing being the way when it cannot read one
  scan: { type: Boolean, default: false },
  scanFirst: { type: Boolean, default: false }
})
// change({ stack, name, serials }): the row's numbers as typed or read; []
// records none
// editing(boolean): staff are typing, or the camera waits for a ticket (the
// station holds its automatic collect)
const emit = defineEmits(['change', 'editing'])

// the row being typed in, and what is typed in each row: values[0] alone,
// the others following it, until 不連號 gives each ticket its own input
const editing = ref('')
const drafts = reactive({})
// a keyboard with letters, for numbers printed with a prefix
const letters = ref(false)
const inputs = new Map()

function setInput(stack, element) {
  if (element) inputs.set(stack, element)
  else inputs.delete(stack)
}

const blankDraft = () => ({ values: [''], each: false })

// a row with no number is its own input; editing one opens it too
const formOpen = (row) => editing.value === row.stack || (props.editable && !row.serials.length)

// ---------- the camera ----------

// rows whose camera staff closed (typing instead), and one they opened
const closedScan = reactive(new Set())
const openedScan = ref('')
// a read that may be either of these numbers (the ticket upside down):
// staff pick, by stack
const choices = reactive({})
const scanNotes = reactive({})

// the row whose camera is open: one staff opened, else (scanFirst) the
// row being changed or the first that has no number
const scannerFor = computed(() => {
  if (!props.scan || !props.editable || props.compact) return ''
  const open = (stack) => props.rows.some((row) => row.stack === stack && formOpen(row))
  if (openedScan.value && open(openedScan.value)) return openedScan.value
  if (!props.scanFirst) return ''
  if (editing.value && !closedScan.has(editing.value)) return editing.value
  return props.rows.find((row) => !row.serials.length && !closedScan.has(row.stack))?.stack || ''
})

function openScanner(row) {
  closedScan.delete(row.stack)
  delete scanNotes[row.stack]
  openedScan.value = row.stack
  if (row.serials.length && editing.value !== row.stack) begin(row, row.serials)
}

function rescan(row) {
  delete choices[row.stack]
}

function closeScanner(row) {
  closedScan.add(row.stack)
  delete choices[row.stack]
  if (openedScan.value === row.stack) openedScan.value = ''
  nextTick(() => inputs.get(row.stack)?.focus())
}

// a number read off the ticket: taken when it can only be one number, or
// when one of them is next to the number the stack was at; else staff pick
function onScanRead(row, read) {
  const candidates = [...new Set([read.serial, ...(read.alternatives || [])].map(cleanSerial).filter(Boolean))]
  const serial = chooseSerial(candidates, row.serials[0] || '')
  if (serial) takeSerial(row, serial)
  else if (candidates.length) choices[row.stack] = candidates.slice(0, 3)
}

// Into the row: the first of a run (the rest follow it), or the next blank
// of 不連號. Saved straight away, except a change to numbers already
// recorded, which waits for 儲存
function takeSerial(row, serial) {
  delete choices[row.stack]
  delete scanNotes[row.stack]
  const draft = drafts[row.stack] || (drafts[row.stack] = blankDraft())
  editing.value = row.stack
  if (draft.each) {
    const blank = draft.values.findIndex((value) => !String(value || '').trim())
    if (blank >= 0) draft.values[blank] = serial
    return
  }
  draft.values[0] = serial
  if (props.saved && row.serials.length) return
  if (openedScan.value === row.stack) openedScan.value = ''
  submit(row)
}

// ---------- typing ----------

// focus on a row's input: its buttons appear. `values`: what the form
// starts from, when it replaces a number shown
function begin(row, values = null) {
  if (values) {
    const each = values.length > 1 && serialRun(values[0], values.length).join() !== values.join()
    drafts[row.stack] = {
      each,
      values: each ? Array.from({ length: row.count }, (_, index) => values[index] || '') : [values[0] || '']
    }
    if (values.some((serial) => /[^0-9]/.test(serial))) letters.value = true
  }
  editing.value = row.stack
}

// `text`: what was typed to start it (a computer's keyboard), replacing
// the number shown
async function edit(row, text = null) {
  if (!props.editable || props.busy) return
  begin(row, text === null ? row.serials : [text])
  // the camera opens for it: a phone's keyboard would cover it
  if (text === null && scannerFor.value === row.stack) return
  await nextTick()
  const input = inputs.get(row.stack)
  if (!input) return
  input.focus()
  if (text === null) input.select()
}

function splitDraft(row) {
  const run = draftSerials(row)
  drafts[row.stack] = { each: true, values: Array.from({ length: row.count }, (_, index) => run[index] || '') }
}

// the numbers the draft stands for; blanks left out
function draftSerials(row) {
  const draft = drafts[row.stack]
  if (!draft) return []
  if (draft.each) return draft.values.map(cleanSerial).filter(Boolean)
  return serialRun(draft.values[0], row.count)
}

function draftError(row) {
  const draft = drafts[row.stack]
  const typed = (draft?.values || []).map((value) => String(value || '').trim()).filter(Boolean)
  if (!typed.length) return ''
  if (typed.some((value) => !cleanSerial(value))) return `票號是票上印的號碼，最多 ${SERIAL_MAX} 個英數字`
  const serials = draftSerials(row)
  if (new Set(serials).size !== serials.length) return '同一疊的票號不能重複'
  if (!draft.each && row.count > 1 && serials.length < row.count) return '這個號碼沒辦法往下數，請按「不連號」逐張輸入'
  if (props.required && serials.length < row.count) return '每一張票都要輸入票號'
  return ''
}

const canSubmit = (row) => !draftError(row) && draftSerials(row).length > 0

// back to the numbers shown; empty rows are inputs again
function reset() {
  editing.value = ''
  for (const stack of Object.keys(drafts)) delete drafts[stack]
  for (const row of props.rows) drafts[row.stack] = blankDraft()
}

function leave(row) {
  inputs.get(row.stack)?.blur()
  drafts[row.stack] = blankDraft()
  if (editing.value === row.stack) editing.value = ''
}

function submit(row) {
  if (props.busy || !canSubmit(row)) return
  const serials = draftSerials(row)
  leave(row)
  if (serials.join() !== row.serials.join()) emit('change', { stack: row.stack, name: row.name, serials })
}

const cancel = leave

// an empty row left empty is not being typed in any more (the station's
// automatic collect goes on); a number half changed waits for 確定 or 取消
function blurred(row, event) {
  const form = event.target.closest('form')
  setTimeout(() => {
    if (editing.value !== row.stack || row.serials.length || form?.contains(document.activeElement)) return
    if (!(drafts[row.stack]?.values || []).some((value) => String(value || '').trim())) editing.value = ''
  }, 250)
}

function toggleLetters(row) {
  letters.value = !letters.value
  inputs.get(row.stack)?.focus()
}

function skip(row) {
  leave(row)
  emit('change', { stack: row.stack, name: row.name, serials: [] })
}

function note(row) {
  if (props.saved) return ''
  if (row.source === 'next') return '接著這疊的上一張；和手上的票不一樣就點號碼改'
  return row.source === 'typed' ? '已改成你輸入的號碼' : ''
}

// another order, or the numbers changed under the form: start over
watch(() => props.rows.map((row) => `${row.stack}:${row.count}:${row.serials.join()}`).join('|'), reset, { immediate: true })
const holding = computed(() => !!editing.value || !!scannerFor.value)
watch(holding, (value) => emit('editing', value), { immediate: true })

onBeforeUnmount(() => {
  if (holding.value) emit('editing', false)
})

const editableRow = computed(() => props.rows[0] || null)
defineExpose({
  // digits typed at a computer go straight into the first row
  type: (text) => (editableRow.value && props.editable && !editing.value ? edit(editableRow.value, text) : null),
  isEditing: () => !!editing.value
})
</script>

<style scoped>
.serial-box {
  --ok: #77bf8b;
  --warn: #e2c35b;
  --bad: #e07f7f;
  --wait: #e4a468;
  --ink: #f2f0e9;
  --quiet: #9aa3ac;
  --line: rgba(242, 240, 233, .14);

  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--line);
  border-left: 3px solid var(--wait);
  background: rgba(255, 255, 255, .03);
  color: var(--ink);
  text-align: left;
}

.serial-box.saved {
  border-left-color: var(--ok);
}

.serial-box.busy {
  opacity: .7;
}

.serial-box p {
  margin: 0;
}

.serial-title {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--quiet);
  font-size: 13px;
  font-weight: 700;
  letter-spacing: .06em;
}

.serial-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.serial-row + .serial-row {
  padding-top: 10px;
  border-top: 1px dashed var(--line);
}

.serial-stack {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 15px;
  font-weight: 700;
}

.serial-count {
  color: var(--wait);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.serial-number {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 10px;
  width: 100%;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  text-align: left;
}

button.serial-number {
  cursor: pointer;
}

button.serial-number:disabled {
  cursor: progress;
}

.serial-no {
  color: var(--quiet);
  font: 700 15px 'JetBrains Mono', ui-monospace, monospace;
}

.serial-digits {
  font: 800 clamp(2.1rem, 8vw, 3.1rem) / 1.1 'JetBrains Mono', ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
  letter-spacing: .02em;
  overflow-wrap: anywhere;
}

.serial-edit {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  align-self: center;
  margin-left: auto;
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--line);
  color: var(--ink);
  font-size: 13px;
  white-space: nowrap;
}

button.serial-number:hover:not(:disabled) .serial-edit,
button.serial-number:focus-visible .serial-edit {
  border-color: var(--wait);
  color: var(--wait);
}

.serial-hint {
  color: var(--quiet);
  font-size: 13px;
  line-height: 1.5;
}

.serial-hint.bad {
  color: var(--bad);
}

.serial-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.serial-scan {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.serial-choose {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid rgba(226, 195, 91, .6);
  background: rgba(226, 195, 91, .1);
}

.serial-choose p {
  color: var(--warn);
  font-size: 14px;
  font-weight: 700;
}

.serial-choices {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.serial-choice {
  min-width: 108px;
  min-height: 52px;
  border: 2px solid var(--wait);
  background: transparent;
  color: var(--ink);
  font: 800 26px 'JetBrains Mono', ui-monospace, monospace;
  letter-spacing: .04em;
  cursor: pointer;
}

.serial-choice:hover {
  background: rgba(228, 164, 104, .12);
}

.serial-idle {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}

.serial-idle .serial-hint {
  flex: 1 1 180px;
}

.serial-plain {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.serial-entry {
  display: flex;
  align-items: center;
  gap: 10px;
}

.serial-input {
  flex: 1;
  min-width: 0;
  height: 56px;
  padding: 0 12px;
  border: 1px solid rgba(242, 240, 233, .28);
  background: rgba(0, 0, 0, .25);
  color: var(--ink);
  font: 800 28px 'JetBrains Mono', ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
  letter-spacing: .04em;
}

.serial-input::placeholder {
  color: var(--quiet);
  font: 400 15px 'Manrope', 'Noto Sans TC', sans-serif;
  letter-spacing: 0;
}

.serial-input:focus {
  outline: 2px solid var(--wait);
  outline-offset: 1px;
  border-color: var(--wait);
}

.serial-each {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: 8px;
}

.serial-each label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--quiet);
  font-size: 12px;
}

.serial-each .serial-input {
  height: 44px;
  font-size: 20px;
}

.serial-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.serial-save,
.serial-plain {
  min-height: 40px;
  padding: 0 14px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}

.serial-save {
  border-color: var(--wait);
  background: var(--wait);
  color: #120b04;
}

.serial-save:disabled {
  border-color: var(--line);
  background: transparent;
  color: var(--quiet);
  cursor: not-allowed;
}

.serial-plain:hover:not(:disabled),
.serial-plain[aria-pressed='true'] {
  border-color: var(--wait);
  color: var(--wait);
}

.serial-plain.skip {
  margin-left: auto;
  color: var(--quiet);
}

.serial-warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid rgba(226, 195, 91, .6);
  background: rgba(226, 195, 91, .1);
  color: var(--warn);
  font-size: 14px;
  font-weight: 700;
  line-height: 1.55;
}

.serial-warning svg {
  flex: none;
  margin-top: 3px;
}

.serial-error {
  color: var(--bad);
  font-size: 14px;
  line-height: 1.5;
}

/* 已領票: the number sits in the middle, under the buyer's name */
.serial-box.centered {
  align-items: stretch;
}

.serial-box.centered .serial-title,
.serial-box.centered .serial-stack,
.serial-box.centered .serial-number {
  justify-content: center;
}

.serial-box.centered .serial-hint {
  text-align: center;
}

.serial-box.centered .serial-edit {
  margin-left: 0;
}

/* a line of settings: the desk's next numbers */
.serial-box.compact {
  gap: 8px;
  padding: 10px 12px;
  border-left-width: 1px;
  border-left-color: var(--line);
  background: transparent;
}

.serial-box.compact .serial-stack {
  font-size: 13px;
  color: var(--quiet);
}

.serial-box.compact .serial-digits {
  font-size: 22px;
}

.serial-box.compact .serial-no {
  font-size: 12px;
}

.serial-box.compact .serial-edit {
  min-height: 30px;
  padding: 0 10px;
}

.serial-box.compact .serial-input {
  height: 42px;
  font-size: 20px;
}

.serial-box.compact .serial-row + .serial-row {
  padding-top: 8px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
