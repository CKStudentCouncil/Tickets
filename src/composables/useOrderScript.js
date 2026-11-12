// 程式搜尋 on the admin order list (useAdminOrders): runs the applied code
// over the orders the filters, search and status tab select, in the sandbox
// of src/utils/orderScript.js, and keeps which orders it listed.
//
// Results are kept per order object: an order that changes (a payment
// marked, a reload) or that comes into the list (another status tab) is run
// again by itself, the rest is not. An error or a stop waits for the next
// 搜尋. history() is read only when the code asks, once per order while the
// page is open (重新讀取 reads it again).
import { onScopeDispose, reactive, shallowRef, toRaw, triggerRef, watch } from 'vue'
import { fetchOrderHistory } from 'src/services/orderService'
import {
  HISTORY_CONFIRM_AT, OUTPUT_LINE_LIMIT, SCRIPT_IDLE_LIMIT_MS, sandboxDocument, toPlain
} from 'src/utils/orderScript'

let sandboxHtml = null

// One run in a fresh sandbox; { cancel }. onDone({ error? }) unless cancelled.
function startSandbox({ code, orders, ticketTypes, getHistory, onProgress, onDone }) {
  sandboxHtml ??= sandboxDocument()
  const iframe = document.createElement('iframe')
  // allow-scripts only: an opaque origin, away from the page's login
  iframe.setAttribute('sandbox', 'allow-scripts')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.tabIndex = -1
  iframe.title = '程式搜尋'
  iframe.style.display = 'none'
  iframe.srcdoc = sandboxHtml

  const { port1: port, port2 } = new MessageChannel()
  let finished = false
  // history reads the page is still fetching: the code is waiting, not stuck
  let fetching = 0
  let lastSign = Date.now()

  const end = () => {
    finished = true
    clearInterval(watchdog)
    port.close()
    iframe.remove()
  }
  const finish = (outcome) => {
    if (finished) return
    end()
    onDone(outcome)
  }
  const watchdog = setInterval(() => {
    if (fetching || Date.now() - lastSign <= SCRIPT_IDLE_LIMIT_MS) return
    finish({
      error: {
        timeout: true,
        message: `程式超過 ${SCRIPT_IDLE_LIMIT_MS / 1000} 秒沒有進度，已停止（可能是無窮迴圈，或 await 了一直不會結束的東西）`
      }
    })
  }, 500)

  port.onmessage = async ({ data }) => {
    if (finished) return
    lastSign = Date.now()
    if (data?.type === 'progress') {
      onProgress(Array.isArray(data.results) ? data.results : [], Array.isArray(data.logs) ? data.logs : [])
    } else if (data?.type === 'history') {
      fetching += 1
      let reply
      try {
        reply = { type: 'history', id: data.id, events: await getHistory(String(data.orderId)) }
      } catch (error) {
        reply = { type: 'history', id: data.id, error: `history 讀取失敗：${error?.message || error}` }
      }
      fetching -= 1
      if (finished) return
      lastSign = Date.now()
      port.postMessage(reply)
    } else if (data?.type === 'done') {
      finish(data.error ? { error: data.error } : {})
    } else if (data?.type === 'fatal') {
      finish({ error: { message: data.message } })
    }
  }

  iframe.addEventListener('load', () => {
    if (finished) return
    lastSign = Date.now()
    iframe.contentWindow.postMessage({ type: 'init' }, '*', [port2])
    port.postMessage({ type: 'run', code, orders, ticketTypes })
  }, { once: true })
  document.body.append(iframe)

  return { cancel: () => { if (!finished) end() } }
}

function emptyState() {
  return {
    running: false,
    done: 0,
    total: 0,
    // { message, orderId?, line?, compile?, timeout? }
    error: null,
    stopped: false,
    output: [],
    outputDropped: 0,
    // orders whose history was read from the server in this search, and
    // what Firestore billed for them
    historyOrders: 0,
    historyReads: 0
  }
}

// `code`: ref of the applied code ('' = none). `orders`: ref of the orders to
// run on, null until they are read. `ticketTypes()`: { [id]: type }.
export function useOrderScript({ code, orders, ticketTypes }) {
  // order id → { order (the raw object it ran on), match, note }
  const results = shallowRef(new Map())
  const state = reactive(emptyState())
  const historyCache = new Map()
  let run = null
  let askedHistory = false
  // an error or a stop: nothing runs again until the next 搜尋
  let blocked = false

  const resultOf = (order) => {
    const result = results.value.get(order.id)
    return result && result.order === toRaw(order) ? result : null
  }
  const matches = (order) => resultOf(order)?.match === true
  const noteOf = (order) => resultOf(order)?.note || ''
  const hasResult = (order) => Boolean(resultOf(order))

  function appendOutput(lines) {
    if (!lines.length) return
    const room = Math.max(0, OUTPUT_LINE_LIMIT - state.output.length)
    if (room) state.output.push(...lines.slice(0, room))
    state.outputDropped += Math.max(0, lines.length - room)
  }

  function getHistory(orderId) {
    if (historyCache.has(orderId)) return historyCache.get(orderId)
    if (!askedHistory && state.historyOrders >= HISTORY_CONFIRM_AT) {
      askedHistory = true
      const go = window.confirm(
        `這次搜尋已經讀了 ${state.historyOrders} 筆訂單的 history（約 ${state.historyReads} 次 Firestore 讀取），` +
        '還有訂單要讀。要繼續嗎？')
      if (!go) {
        stop()
        return new Promise(() => {})
      }
    }
    state.historyOrders += 1
    const request = fetchOrderHistory(orderId).then(({ events, reads }) => {
      state.historyReads += reads
      return events.map((event) => toPlain(event))
    })
    request.catch(() => historyCache.delete(orderId))
    historyCache.set(orderId, request)
    return request
  }

  function cancelRun() {
    run?.cancel()
    run = null
    state.running = false
  }

  function begin(list) {
    state.running = true
    state.done = 0
    state.total = list.length
    const current = startSandbox({
      code: code.value,
      orders: list.map((order) => toPlain(order)),
      ticketTypes: toPlain(ticketTypes()),
      getHistory,
      onProgress: (items, logs) => {
        if (run !== current) return
        for (const [index, match, note] of items) {
          const order = list[index]
          if (order) results.value.set(order.id, { order, match: match === true, note: typeof note === 'string' ? note : '' })
        }
        if (items.length) triggerRef(results)
        state.done += items.length
        appendOutput(logs)
      },
      onDone: (outcome) => {
        if (run !== current) return
        run = null
        state.running = false
        if (outcome.error) {
          state.error = { ...outcome.error }
          blocked = true
        } else {
          // orders that changed while it ran
          schedule()
        }
      }
    })
    current.orders = list
    run = current
  }

  // Runs the orders without a result for this code, if any
  function schedule() {
    const list = orders.value
    if (!code.value || blocked || !list) return
    const missing = list.filter((order) => !hasResult(order)).map((order) => toRaw(order))
    if (run && missing.length === run.orders.length && missing.every((order, index) => order === run.orders[index])) return
    cancelRun()
    if (missing.length) begin(missing)
  }

  // 搜尋 pressed: the code runs again from the start, on every order
  function restart() {
    cancelRun()
    results.value = new Map()
    Object.assign(state, emptyState())
    askedHistory = false
    blocked = false
    schedule()
  }

  function stop() {
    if (!run) return
    cancelRun()
    state.stopped = true
    blocked = true
  }

  // 重新讀取: history is read again too
  function clearHistory() {
    historyCache.clear()
  }

  watch(code, (value) => {
    if (!value) {
      cancelRun()
      results.value = new Map()
    }
  })
  watch(orders, schedule)
  onScopeDispose(cancelRun)

  return { state, results, matches, noteOf, hasResult, restart, stop, clearHistory }
}
