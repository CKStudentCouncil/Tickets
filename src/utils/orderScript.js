// 程式搜尋 on the admin order list (src/composables/useOrderScript.js): a
// super admin's own JavaScript, run once per order of the current filters, to
// pick the orders the filters can't express.
//
// It runs in a Web Worker inside a sandboxed iframe (srcdoc, no
// allow-same-origin). That is an opaque origin: no login, no Firebase, no
// IndexedDB token. The iframe's CSP has no connect-src, so nothing can be
// sent anywhere, and the worker drops the network APIs on top of that. The
// code gets copies of the orders and asks this page for an order's history
// through history(); it can't write anything.
//
// Pure, so tests/orderScript.test.js runs the runtime with node.

// A run that gives no sign of life this long, while not waiting for a
// history read, is stopped: an endless loop or an await that never ends
export const SCRIPT_IDLE_LIMIT_MS = 10_000
// More orders' history than this in one search asks first (Firestore reads)
export const HISTORY_CONFIRM_AT = 500
// what the 輸出 box keeps
export const OUTPUT_LINE_LIMIT = 1000

export const DEFAULT_ORDER_SCRIPT = `// ── 程式搜尋 ─────────────────────────────────────────
// 這段是 async 函式的內容，會對「目前篩選＋搜尋結果」的每筆訂單各跑一次。
//
// 參數
//   order        這筆訂單（欄位見下）。時間欄位都已轉成 Date
//   history()    讀這筆訂單的紀錄，回傳陣列（由舊到新），要 await
//                每筆訂單第一次讀至少花 1 次讀取，之後有快取
//   ticketTypes  票種設定：{ [票種 id]: { name, price, ... } }
//   console.log  印到下方「輸出」區
//
// 回傳
//   true / false  列出 / 不列出
//   字串           列出，並把字串顯示在那筆訂單上
//
// order
//   id                     訂單編號
//   createdAt              建立時間
//   customerName / customerEmail / customerPhone
//   customerBirthday       民國 yyy/mm/dd
//   school / class / number / office
//   buyerType              'student' 學校帳號 | 'public' 社會人士
//   studentDeclared        有沒有簽切結書
//   studentDeclaration     { name, school, studentId, reason }
//   items                  [{ ticketTypeId, name, price, quantity }]
//   finalTotal             金額
//   paid / delivered       已付款 / 已領票
//   paymentUpdatedAt / paymentUpdatedByName
//   deliveryUpdatedAt / deliveryUpdatedByName
//   ticketSerials          紙本票號 [{ stack, serials: [...] }]
//   emailStatus            確認信狀態
//   complimentary          公關票
//   streetSale / promoterName  路宣 / 推廣人
//   samePersonOrderIds     同一人其他帳號的訂單編號
//
// history() 的每筆紀錄
//   action                 'delivery' 領票 | 'payment' 付款 | 'serials' 改票號
//                          | 'entry' 入場（value false 是撤銷入場；ticketSerial 票號）
//   previousValue / value  改之前 / 之後（true/false），value 是 false 代表被重設
//   actorName / occurredAt 經手人 / 時間
//   codeVerification       QR：'verified' | 'student_card' | 'admin_override'
//                          | 'not_required'（重設）| 'paper_ticket'（路宣）
//   idVerification         身分：'student_card' | 'kuclass' | 'other_id'
//                          | 'other' | 'admin_override'
//   idNote                 查驗說明
//   overrideReason         管理員強制或重設的原因
//   idCardVerification     身分證／健保卡：'checked' | 'scanned_…' | 'admin_override'
//   paymentVerification    領票時一起收款：'pickup_scan' | 'pickup_admin'
//   ticketSerials / previousSerials  這次記下的 / 之前的票號
// ──────────────────────────────────────────────────

// 1. 先用訂單欄位篩，不花讀取；不符合就早點 return false
if (order.delivered) return false
const names = order.items.map((item) => ticketTypes[item.ticketTypeId]?.name ?? item.name)

// 2. 需要時才讀 history（會花讀取）
const events = await history()
const reset = events.findLast((e) => e.action === 'delivery' && e.value === false)
if (!reset) return false

// 3. 回傳字串：列出並顯示備註
console.log(order.id, names, reset)
return \`\${reset.actorName} 重設領票：\${reset.overrideReason}\`
`

// A Firestore document's data as the worker gets it: Timestamps as Dates,
// references as their path, nothing that can't be copied to a worker
export function toPlain(value, depth = 0) {
  if (value === null || value === undefined) return value
  const type = typeof value
  if (type === 'string' || type === 'number' || type === 'boolean') return value
  if (type !== 'object') return undefined
  if (value instanceof Date) return new Date(value.getTime())
  if (typeof value.toDate === 'function') return value.toDate()
  if (depth > 20) return undefined
  if (Array.isArray(value)) return value.map((item) => toPlain(item, depth + 1) ?? null)
  if (typeof value.path === 'string' && value.firestore) return value.path
  const plain = {}
  for (const [key, item] of Object.entries(value)) {
    const copy = toPlain(item, depth + 1)
    if (copy !== undefined) plain[key] = copy
  }
  return plain
}

// The worker's code, as one self-contained function that uses nothing from
// outside it: the worker runs `(${orderScriptRuntime})().listen(self)`, and
// tests call it directly.
export function orderScriptRuntime() {
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
  const TIME = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  })
  const NOTE_LIMIT = 300
  const LINE_LIMIT = 4000

  // 2026/11/12 14:30:00, Taiwan time (format() may put a thin space in)
  const dateText = (date) => {
    if (Number.isNaN(date.getTime())) return 'Invalid Date'
    const part = Object.fromEntries(TIME.formatToParts(date).map(({ type, value }) => [type, value]))
    return `${part.year}/${part.month}/${part.day} ${part.hour}:${part.minute}:${part.second}`
  }

  // console.log's text: strings as they are, everything else close to JSON
  function formatValue(value, depth, seen) {
    if (typeof value === 'string') return depth ? JSON.stringify(value) : value
    if (value instanceof Date) return dateText(value)
    if (value === undefined) return 'undefined'
    if (typeof value === 'function') return `[Function ${value.name || 'anonymous'}]`
    if (typeof value === 'bigint') return `${value}n`
    if (value === null || typeof value !== 'object') return String(value)
    if (value instanceof Error) return `${value.name}: ${value.message}`
    if (seen.has(value)) return '[Circular]'
    if (depth > 4) return Array.isArray(value) ? '[Array]' : '[Object]'
    seen.add(value)
    let text
    if (Array.isArray(value)) {
      text = `[${value.map((item) => formatValue(item, depth + 1, seen)).join(', ')}]`
    } else if (value instanceof Map || value instanceof Set) {
      const entries = value instanceof Map
        ? [...value].map(([key, item]) => `${formatValue(key, depth + 1, seen)} => ${formatValue(item, depth + 1, seen)}`)
        : [...value].map((item) => formatValue(item, depth + 1, seen))
      text = `${value instanceof Map ? 'Map' : 'Set'}(${value.size}) {${entries.join(', ')}}`
    } else {
      const entries = Object.entries(value).map(([key, item]) =>
        `${/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)}: ${formatValue(item, depth + 1, seen)}`)
      text = entries.length ? `{ ${entries.join(', ')} }` : '{}'
    }
    seen.delete(value)
    return text
  }

  const formatLine = (values) => {
    const text = values.map((value) => formatValue(value, 0, new Set())).join(' ')
    return text.length > LINE_LIMIT ? `${text.slice(0, LINE_LIMIT)}…` : text
  }

  const describe = (error) => {
    if (error instanceof Error) return `${error.name}: ${error.message}`
    try { return `throw ${formatLine([error])}` } catch { return 'Error' }
  }

  // The line of the person's code an error was thrown on. V8 and Firefox
  // number the function the AsyncFunction constructor makes, which has two
  // lines (the header) above the code.
  function errorLine(error) {
    const stack = String(error?.stack || '')
    const match = stack.match(/<anonymous>:(\d+):(\d+)/) || stack.match(/> (?:Async)?Function:(\d+):(\d+)/)
    if (!match) return null
    const line = Number(match[1]) - 2
    return line > 0 ? line : null
  }

  // true / false, or a string to show on the order (listed too)
  function interpret(value) {
    if (typeof value === 'string') return value ? { match: true, note: value.slice(0, NOTE_LIMIT) } : { match: false }
    return { match: Boolean(value) }
  }

  // Runs the code once per order, `concurrency` at a time (so history reads
  // overlap); onResult(index, { match, note }). Stops at the first error.
  async function run({ code, orders, ticketTypes, history, log, onResult, concurrency = 8 }) {
    let fn
    try {
      fn = new AsyncFunction('order', 'history', 'ticketTypes', 'console', String(code))
    } catch (error) {
      return { error: { message: describe(error), compile: true } }
    }
    const say = (prefix) => (...values) => log(prefix + formatLine(values))
    const logger = { log: say(''), info: say(''), debug: say(''), warn: say('⚠ '), error: say('✖ ') }
    let next = 0
    let failure = null

    async function lane() {
      while (!failure && next < orders.length) {
        const index = next++
        const order = orders[index]
        try {
          const value = await fn.call(undefined, order, () => history(order.id), ticketTypes, logger)
          if (!failure) onResult(index, interpret(value))
        } catch (error) {
          failure ??= { index, orderId: order?.id ?? null, message: describe(error), line: errorLine(error) }
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, orders.length) }, lane))
    return failure ? { error: failure } : {}
  }

  // Inside the worker: messages from the page (through the iframe)
  //   { type: 'run', code, orders, ticketTypes }
  //   { type: 'history', id, events } | { type: 'history', id, error }
  // and to it
  //   { type: 'progress', results: [[index, match, note]], logs: [text] }
  //   { type: 'history', id, orderId }
  //   { type: 'done', error? }
  function listen(scope) {
    const post = scope.postMessage.bind(scope)
    // No network or storage for the code (the CSP blocks them as well)
    const BLOCKED = [
      'fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'importScripts',
      'indexedDB', 'caches', 'BroadcastChannel', 'Worker', 'SharedWorker'
    ]
    for (const name of BLOCKED) {
      for (let target = scope; target; target = Object.getPrototypeOf(target)) {
        try { delete target[name] } catch { /* not configurable */ }
      }
    }

    const waiting = new Map()
    let requestId = 0
    let results = []
    let logs = []
    let flushedAt = Date.now()
    const flush = (force) => {
      if (!force && Date.now() - flushedAt < 100) return
      if (results.length || logs.length) post({ type: 'progress', results, logs })
      results = []
      logs = []
      flushedAt = Date.now()
    }

    const history = (orderId) => new Promise((resolve, reject) => {
      const id = ++requestId
      waiting.set(id, { resolve, reject })
      flush(true)
      post({ type: 'history', id, orderId })
    })

    let started = false
    scope.onmessage = async ({ data }) => {
      if (data?.type === 'history') {
        const request = waiting.get(data.id)
        waiting.delete(data.id)
        if (data.error) request?.reject(new Error(data.error))
        else request?.resolve(data.events)
        return
      }
      if (data?.type !== 'run' || started) return
      started = true
      const outcome = await run({
        code: data.code,
        orders: data.orders,
        ticketTypes: data.ticketTypes,
        history,
        log: (text) => { logs.push(text); flush() },
        onResult: (index, { match, note }) => { results.push([index, match, note ?? null]); flush() }
      })
      flush(true)
      post({ type: 'done', ...outcome })
    }
  }

  return { run, listen, formatValue: (value) => formatLine([value]), errorLine, interpret }
}

// The sandboxed iframe's document: it starts the worker and passes messages
// between it and the port the page sends with its first message.
export function sandboxDocument() {
  const source = `(${orderScriptRuntime})().listen(self)`
  // a JS string that can't end the <script> it sits in
  const literal = JSON.stringify(source).replace(/</g, '\\u003c')
  const csp = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:"
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><script>
let started = false
addEventListener('message', (event) => {
  const port = event.ports[0]
  if (started || !port || event.source !== parent) return
  started = true
  const fail = (message) => port.postMessage({ type: 'fatal', message: String(message || '程式執行環境錯誤') })
  let worker
  try {
    worker = new Worker(URL.createObjectURL(new Blob([${literal}], { type: 'text/javascript' })))
  } catch (error) {
    fail(error && error.message)
    return
  }
  worker.onmessage = (message) => port.postMessage(message.data)
  worker.onmessageerror = () => fail('程式回傳了無法傳送的資料')
  worker.onerror = (error) => { error.preventDefault(); fail(error.message) }
  port.onmessage = (message) => worker.postMessage(message.data)
})
</script>`
}
