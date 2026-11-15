<template>
  <section class="script-panel" aria-labelledby="order-script-title">
    <div class="script-head">
      <h3 id="order-script-title">程式搜尋</h3>
      <label class="script-toggle">
        <input name="order-script-enabled" type="checkbox" :checked="enabled" @change="emit('update:enabled', $event.target.checked)">
        <span>使用程式搜尋</span>
      </label>
    </div>
    <label v-if="enabled" class="script-language">
      <span>程式語言</span>
      <select
        :value="language"
        name="order-script-language"
        @change="emit('update:language', $event.target.value)"
      >
        <option value="javascript">JavaScript</option>
        <option value="python">Python</option>
      </select>
    </label>
    <p class="script-hint">
      用 {{ language === 'python' ? 'Python' : 'JavaScript' }} 細篩「目前篩選＋搜尋＋狀態分頁」的訂單，說明在預設程式的註解裡。程式在隔離的環境執行，不能連網，也不能修改任何資料。
      按「搜尋」或 <kbd>Ctrl</kbd>+<kbd>Enter</kbd> 執行；<kbd>Tab</kbd> 縮排，先按 <kbd>Esc</kbd> 再按 <kbd>Tab</kbd> 可離開程式框。
    </p>

    <template v-if="enabled">
      <textarea
        ref="editor"
        class="script-editor"
        name="order-script-code"
        :value="modelValue"
        aria-label="程式碼"
        spellcheck="false"
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        wrap="off"
        @input="emit('update:modelValue', $event.target.value)"
        @keydown="onKeydown"
      />
      <div class="script-actions">
        <button type="button" class="btn-sm" :disabled="modelValue === defaultScript" @click="resetCode">還原預設程式</button>
        <button v-if="state.running" type="button" class="btn-sm" @click="emit('stop')">停止執行</button>
      </div>
    </template>

    <p v-if="statusText" class="script-status" role="status">{{ statusText }}</p>
    <p v-if="errorText" class="script-error" role="alert">{{ errorText }}</p>
    <div v-if="state.output.length" class="script-output">
      <span class="output-label">輸出</span>
      <pre>{{ outputText }}</pre>
    </div>
  </section>
</template>

<script setup>
import { askConfirm } from 'src/stores/confirm'
// 程式搜尋's editor and what the last run did (useOrderScript). The code is
// a draft like the other filters: 搜尋 applies it (`run`).
import { computed, ref } from 'vue'
import { DEFAULT_ORDER_SCRIPT } from 'src/utils/orderScript'
import { DEFAULT_PYTHON_ORDER_SCRIPT } from 'src/utils/orderPython'

const props = defineProps({
  modelValue: { type: String, required: true },
  enabled: { type: Boolean, default: false },
  language: { type: String, default: 'javascript' },
  // the code that is applied, not the draft
  applied: { type: Boolean, default: false },
  // useOrderScript's state
  state: { type: Object, required: true }
})

const emit = defineEmits(['update:modelValue', 'update:enabled', 'update:language', 'run', 'stop', 'reset'])

const editor = ref(null)
let leaving = false

const statusText = computed(() => {
  const { state } = props
  if (!props.applied && !state.error) return ''
  const reads = state.historyOrders
    ? `讀了 ${state.historyOrders.toLocaleString()} 筆訂單的 history（約 ${state.historyReads.toLocaleString()} 次讀取）`
    : '沒有讀 history'
  if (state.running) return `執行中…已跑 ${state.done.toLocaleString()} / ${state.total.toLocaleString()} 筆，${reads}`
  if (state.stopped) return `已停止，${reads}。按「搜尋」重新執行。`
  if (state.error) return `已停止，${reads}。`
  return `完成，${reads}。`
})

const defaultScript = computed(() => props.language === 'python' ? DEFAULT_PYTHON_ORDER_SCRIPT : DEFAULT_ORDER_SCRIPT)

const errorText = computed(() => {
  const error = props.state.error
  if (!error) return ''
  const where = error.compile
    ? '程式有語法錯誤'
    : error.orderId ? `訂單 ${error.orderId}${error.line ? ` 執行到第 ${error.line} 行` : ''}出錯` : '執行出錯'
  return `${where}：${error.message}。改好後按「搜尋」重新執行。`
})

const outputText = computed(() => {
  const { output, outputDropped } = props.state
  return outputDropped ? `${output.join('\n')}\n…還有 ${outputDropped.toLocaleString()} 行沒有顯示` : output.join('\n')
})

async function resetCode() {
  if (!(await askConfirm({ message: '要把程式換回預設內容嗎？目前的程式會被取代。', confirmLabel: '換回預設', destructive: true }))) return
  emit('reset')
}

// Tab indents (Esc first lets Tab move on); Ctrl / ⌘ + Enter runs
function onKeydown(event) {
  if (event.key === 'Escape') {
    leaving = true
    return
  }
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    emit('run')
    return
  }
  if (event.key !== 'Tab' || leaving || event.altKey || event.ctrlKey || event.metaKey) {
    leaving = false
    return
  }
  event.preventDefault()
  const textarea = editor.value
  const { selectionStart: start, selectionEnd: end, value } = textarea
  const lineStart = value.lastIndexOf('\n', start - 1) + 1
  if (event.shiftKey) {
    // outdent the selected lines by up to two spaces
    const block = value.slice(lineStart, end)
    const outdented = block.replace(/^ {1,2}/gm, '')
    if (outdented === block) return
    textarea.setSelectionRange(lineStart, end)
    insert(textarea, outdented)
    textarea.setSelectionRange(lineStart, lineStart + outdented.length)
  } else if (start !== end && value.slice(start, end).includes('\n')) {
    const block = value.slice(lineStart, end)
    const indented = block.replace(/^/gm, '  ')
    textarea.setSelectionRange(lineStart, end)
    insert(textarea, indented)
    textarea.setSelectionRange(start + 2, lineStart + indented.length)
  } else {
    insert(textarea, '  ')
  }
}

// keeps the browser's undo working where it can
function insert(textarea, text) {
  let done = false
  try {
    done = document.execCommand('insertText', false, text)
  } catch {
    done = false
  }
  if (!done) {
    textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, 'end')
    emit('update:modelValue', textarea.value)
  }
}
</script>

<style scoped>
.script-panel {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--line-soft);
}

.script-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
}

.script-head h3 {
  margin: 0;
  color: var(--off-white);
  font-size: 14px;
  font-weight: 600;
}

.script-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  color: rgba(242, 240, 233, 0.8);
  font-size: 13px;
  cursor: pointer;
}

.script-toggle input {
  width: 16px;
  height: 16px;
  accent-color: var(--ember);
}

.script-language {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  color: rgba(242, 240, 233, 0.8);
  font-size: 13px;
}

.script-language select {
  min-height: 32px;
  padding: 4px 28px 4px 8px;
  border: 1px solid var(--line);
  border-radius: 0;
  background: var(--surface);
  color: var(--off-white);
}

.script-hint {
  margin: 6px 0 0;
  color: rgba(242, 240, 233, 0.6);
  font-size: 12.5px;
  line-height: 1.8;
}

.script-hint kbd {
  padding: 0 4px;
  border: 1px solid var(--line);
  color: var(--off-white);
  font-family: 'SFMono-Regular', Menlo, Consolas, monospace;
  font-size: 11.5px;
}

.script-editor {
  box-sizing: border-box;
  display: block;
  width: 100%;
  min-height: 360px;
  margin-top: 12px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 0;
  background: var(--surface);
  color: var(--off-white);
  font-family: 'SFMono-Regular', Menlo, Consolas, 'Noto Sans Mono CJK TC', monospace;
  font-size: 12.5px;
  line-height: 1.6;
  tab-size: 2;
  white-space: pre;
  overflow: auto;
  resize: vertical;
  color-scheme: dark;
}

.script-editor:focus {
  outline: none;
  border-color: var(--ember);
}

.script-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}

.script-status {
  margin: 12px 0 0;
  color: var(--lunar);
  font-size: 12.5px;
}

.script-error {
  margin: 8px 0 0;
  padding: 10px 12px;
  border: 1px solid rgba(228, 104, 104, 0.45);
  background: rgba(228, 104, 104, 0.08);
  color: #f0b0b0;
  font-size: 12.5px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.script-output {
  margin-top: 12px;
}

.output-label {
  color: rgba(242, 240, 233, 0.55);
  font-size: 12px;
  font-weight: 600;
}

.script-output pre {
  max-height: 280px;
  margin: 6px 0 0;
  padding: 10px 12px;
  border: 1px solid var(--line-soft);
  background: rgba(255, 255, 255, 0.02);
  color: rgba(242, 240, 233, 0.85);
  font-family: 'SFMono-Regular', Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  overflow: auto;
}
</style>
