import { ref, reactive, computed, watch, onScopeDispose } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { SCHOOLS, STREET_SCHOOL } from 'src/data/schools'
import { formatDateTime } from 'src/utils/datetime'
import { getBuyerTypeLabel, STUDENT_DECLARATION_REASONS } from 'src/utils/buyerIdentity'
import { recordedSerialsText } from 'src/utils/ticketSerials'
import { EMAIL_STATUS } from 'src/utils/orderBackup'
import { createOrderFilter, createOrderMatcher } from 'src/utils/orderSearch'
import {
  LOCAL_FILTER_KEYS, STATUS_TABS, criteriaFromQuery, criteriaToQuery, emptyCriteria,
  localFilterCount, summarizeOrders, tabOf
} from 'src/utils/adminOrderFilters'
import {
  ORDER_PAGE_SIZE,
  fetchAllOrders,
  subscribeOrderPage,
  fetchOrderSummary,
  fetchStatusCounts,
  updateOrderPayment,
  deleteOrder as deleteOrderDoc
} from 'src/services/orderService'

function itemSubtotal(item) {
  return (Number(item.price) || 0) * (Number(item.quantity) || 0)
}

function calculateStatistics(ordersList) {
  const productCounts = {}
  const productCosts = {}
  let bookedAmount = 0
  let paidAmount = 0
  let ticketCount = 0

  ordersList.forEach((order) => {
    ;(order.items || []).forEach((item) => {
      productCounts[item.name] = (productCounts[item.name] || 0) + Number(item.quantity || 0)
      productCosts[item.name] = (productCosts[item.name] || 0) + itemSubtotal(item)
      ticketCount += Number(item.quantity || 0)
    })
    bookedAmount += Number(order.finalTotal || 0)
    if (order.paid) paidAmount += Number(order.finalTotal || 0)
  })

  return { productCounts, productCosts, bookedAmount, paidAmount, ticketCount }
}

function calculateDeliveryStats(ordersList) {
  const stats = {}

  ordersList
    .filter((order) => order.delivered && order.deliveryUpdatedByName)
    .forEach((order) => {
      const updater = order.deliveryUpdatedByName
      if (!stats[updater]) stats[updater] = { count: 0, totalAmount: 0 }
      stats[updater].count += 1
      stats[updater].totalAmount += Number(order.finalTotal || 0)
    })

  return stats
}

function appendJsonWorksheet(workbook, sheetName, rows, merges = []) {
  const worksheet = workbook.addWorksheet(sheetName)
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))]

  if (headers.length > 0) {
    worksheet.columns = headers.map((header) => ({ header, key: header }))
    rows.forEach((row) => {
      worksheet.addRow(Object.fromEntries(headers.map((header) => [header, row[header] ?? ''])))
    })
  }

  // row/column indexes are 0-based over the data rows; +2 skips the header row
  merges.forEach(({ fromRow, toRow, column }) => {
    worksheet.mergeCells(fromRow + 2, column + 1, toRow + 2, column + 1)
  })

  return worksheet
}

function buildOrderRows(exportOrders) {
  const rows = []
  const merges = []

  exportOrders.forEach((order) => {
    const declaration = order.studentDeclared === true ? order.studentDeclaration || {} : {}
    const orderColumns = {
      訂單ID: order.id,
      建立時間: formatDateTime(order.createdAt),
      訂單總金額: order.finalTotal,
      領票狀態: order.delivered ? '已領票' : '未領票',
      付款狀態: order.paid ? '已付款' : '未付款',
      領票更新時間: formatDateTime(order.deliveryUpdatedAt),
      領票更新者: order.deliveryUpdatedByName || '',
      付款更新時間: formatDateTime(order.paymentUpdatedAt),
      付款更新者: order.paymentUpdatedByName || '',
      // the paper tickets handed over (src/utils/ticketSerials.js)
      票號: recordedSerialsText(order),
      客戶姓名: order.customerName || '',
      // 民國 yyy/mm/dd, asked for at checkout (一人一帳號)
      生日: order.customerBirthday || '',
      電話: order.customerPhone || '',
      Email: order.customerEmail || '',
      確認信: EMAIL_STATUS[order.emailStatus] || order.emailStatus || '',
      購票身分: getBuyerTypeLabel(order),
      學校: order.school || '',
      班級: order.class || '',
      座號: order.number || '',
      辦公室: order.office || '',
      // 路宣: sold in cash by a promoter (functions/lib/streetSales.js)
      路宣推廣人: order.streetSale ? order.promoterName || '' : '',
      // 學生身分切結書 (functions/lib/orderValidation.js)
      切結書姓名: declaration.name || '',
      切結書學校: declaration.school || '',
      切結書學號: declaration.studentId || '',
      切結原因: STUDENT_DECLARATION_REASONS[declaration.reason] || declaration.reason || ''
    }
    const blankOrderColumns = Object.fromEntries(Object.keys(orderColumns).map((key) => [key, '']))
    const items = order.items || []
    const fromRow = rows.length

    items.forEach((item, index) => {
      rows.push({
        ...(index === 0 ? orderColumns : blankOrderColumns),
        票種名稱: item.name,
        數量: item.quantity,
        單價: item.price,
        小計: itemSubtotal(item)
      })
    })

    // one merged cell per order-level column when the order has several items
    if (items.length > 1) {
      Object.keys(orderColumns).forEach((_, column) => {
        merges.push({ fromRow, toRow: rows.length - 1, column })
      })
    }
  })

  return { rows, merges }
}

function buildSchoolSheets(exportOrders) {
  const schoolData = {}
  const allItems = new Set()

  exportOrders.forEach((order) => {
    if (!order.school) return
    const classKey = order.class || '(無班級)'
    schoolData[order.school] ??= {}
    schoolData[order.school][classKey] ??= {}

    ;(order.items || []).forEach((item) => {
      allItems.add(item.name)
      const classData = schoolData[order.school][classKey]
      classData[item.name] = (classData[item.name] || 0) + Number(item.quantity || 0)
    })
  })

  const sortedItems = [...allItems].sort()
  if (!sortedItems.length) return []

  return Object.entries(schoolData).map(([schoolName, classData]) => {
    const sortedClasses = Object.keys(classData).sort()
    const totals = { 班級: '合計' }

    sortedItems.forEach((item) => {
      totals[item] = sortedClasses.reduce((sum, classKey) => sum + (classData[classKey][item] || 0), 0)
    })

    const rows = sortedClasses.map((classKey) => ({
      班級: classKey,
      ...Object.fromEntries(sortedItems.map((item) => [item, classData[classKey][item] || 0]))
    }))

    return {
      // Excel sheet names: max 31 chars, no []:*?/\
      name: schoolName.replace(/[/\\?*:[\]]/g, '').slice(0, 31),
      rows: [totals, ...rows]
    }
  })
}


const normalizeSearch = (text) => text.normalize('NFKC').trim().toLowerCase()

// The admin order list. Two modes:
//   live   only the filters Firestore indexes (學校, 確認信, 付款, 領票): one
//          live page at a time, totals from server aggregates
//   local  a search or a finer filter (票種, 身分, 日期…): every order of the
//          school / 確認信 filters is read once (fetchAllOrders) and filtered,
//          counted and paged in the browser, so changing them is instant
// The filters live in the query string (src/utils/adminOrderFilters.js).
export function useAdminOrders({ showToast }) {
  const route = useRoute()
  const router = useRouter()
  const initial = criteriaFromQuery(route.query)
  const criteria = reactive(initial.criteria)
  const searchInput = ref(initial.search)
  const searchText = ref(initial.search)
  const searchQuery = computed(() => normalizeSearch(searchText.value))

  const liveOrders = ref([])
  const loading = ref(true)
  const loadError = ref('')
  const fromCache = ref(false)
  const pageNumber = ref(1)
  const liveHasNext = ref(false)
  const pendingPaymentIds = ref(new Set())
  const exporting = ref(false)
  const liveSummary = ref(null)
  const liveCounts = ref(null)
  const summaryError = ref('')
  const summaryLoading = ref(false)
  // every order under the school / 確認信 filters, in local mode
  const pool = ref(null)
  const poolProgress = ref(0)
  const poolUpdatedAt = ref(null)
  let poolKey = ''
  let poolController = null
  let unsubscribe = null
  let displayedQueryKey = ''
  let pageCursor = null
  let cursors = [null]
  let started = false
  let pageSequence = 0
  let summarySequence = 0
  let summaryFilterKey = ''
  let summaryTimer
  let searchTimer

  const currentTab = computed(() => tabOf(criteria))
  const activeTab = computed(() => currentTab.value?.id || '')
  const baseFilters = computed(() => ({ school: criteria.school, emailStatus: criteria.emailStatus }))
  const serverFilters = computed(() => ({
    ...baseFilters.value,
    ...(typeof criteria.paid === 'boolean' ? { paid: criteria.paid } : {}),
    ...(typeof criteria.delivered === 'boolean' ? { delivered: criteria.delivered } : {})
  }))
  const isSearching = computed(() => Boolean(searchQuery.value))
  const localMode = computed(() => isSearching.value || localFilterCount(criteria) > 0)
  // the filters in the 篩選 panel (the tabs and search show by themselves)
  const activeFilterCount = computed(() =>
    localFilterCount(criteria) + (criteria.school !== 'all') + (criteria.emailStatus !== 'all'))
  const deliveredOnly = computed(() => criteria.delivered === true)
  const heading = computed(() => {
    if (isSearching.value) return '搜尋結果'
    return currentTab.value?.heading || '篩選結果'
  })

  /* ---------- local mode ---------- */

  const localBase = computed(() => {
    if (!localMode.value || !pool.value) return []
    const fine = createOrderFilter(Object.fromEntries(LOCAL_FILTER_KEYS.map((key) => [key, criteria[key]])))
    const matchesText = createOrderMatcher(searchQuery.value)
    return pool.value.filter((order) => fine(order) && matchesText(order))
  })
  const localMatches = computed(() => {
    const status = createOrderFilter({ paid: criteria.paid, delivered: criteria.delivered })
    return localBase.value.filter(status)
  })
  const localCounts = computed(() => Object.fromEntries(STATUS_TABS.map((tab) => {
    const status = createOrderFilter({ paid: tab.paid, delivered: tab.delivered })
    return [tab.id, localBase.value.filter(status).length]
  })))

  async function loadPool({ force = false } = {}) {
    const key = JSON.stringify(baseFilters.value)
    if (!force && pool.value && poolKey === key) {
      loading.value = false
      return
    }
    poolController?.abort()
    const controller = new AbortController()
    poolController = controller
    if (poolKey !== key) pool.value = null
    loading.value = true
    loadError.value = ''
    fromCache.value = false
    poolProgress.value = 0
    try {
      const orders = await fetchAllOrders(baseFilters.value, {
        signal: controller.signal,
        onProgress: (count) => { if (poolController === controller) poolProgress.value = count }
      })
      if (controller.signal.aborted) return
      pool.value = orders
      poolKey = key
      poolUpdatedAt.value = new Date()
    } catch (error) {
      if (controller.signal.aborted) return
      loadError.value = '訂單載入失敗，請重試。'
      console.error(error)
    } finally {
      if (poolController === controller) {
        poolController = null
        loading.value = false
      }
    }
  }

  /* ---------- live mode ---------- */

  async function refreshSummary() {
    if (localMode.value) return
    const sequence = ++summarySequence
    summaryLoading.value = true
    summaryError.value = ''
    try {
      const [result, counts] = await Promise.all([
        fetchOrderSummary(serverFilters.value),
        fetchStatusCounts(baseFilters.value, STATUS_TABS)
      ])
      if (sequence === summarySequence) {
        liveSummary.value = result
        liveCounts.value = counts
      }
    } catch (error) {
      if (sequence === summarySequence) {
        summaryError.value = '總覽載入失敗，請重試。'
        console.error(error)
      }
    } finally {
      if (sequence === summarySequence) summaryLoading.value = false
    }
  }

  function scheduleSummary() {
    clearTimeout(summaryTimer)
    summaryTimer = setTimeout(refreshSummary, 400)
  }

  function fetchOrders({ reset = false, reload = false } = {}) {
    started = true
    if (reset) {
      pageNumber.value = 1
      cursors = [null]
    }
    unsubscribe?.()
    unsubscribe = null
    const sequence = ++pageSequence
    if (localMode.value) {
      summaryFilterKey = ''
      ++summarySequence
      clearTimeout(summaryTimer)
      loadPool({ force: reload })
      return
    }
    poolController?.abort()
    const filters = serverFilters.value
    const filterKey = JSON.stringify(filters)
    const summaryFiltersChanged = summaryFilterKey !== filterKey
    if (summaryFiltersChanged) {
      summaryFilterKey = filterKey
      liveSummary.value = null
      ++summarySequence
      clearTimeout(summaryTimer)
    }
    const queryKey = JSON.stringify({ filters, page: pageNumber.value })
    if (displayedQueryKey && displayedQueryKey !== queryKey) liveOrders.value = []
    loading.value = true
    loadError.value = ''
    liveHasNext.value = false
    unsubscribe = subscribeOrderPage({
      filters,
      cursor: cursors[pageNumber.value - 1],
      onData: (result) => {
        if (sequence !== pageSequence) return
        if (!result.fromCache || result.orders.length || displayedQueryKey !== queryKey) {
          liveOrders.value = result.orders
          displayedQueryKey = queryKey
        }
        pageCursor = result.cursor
        liveHasNext.value = result.hasNext
        fromCache.value = result.fromCache
        loading.value = false
        loadError.value = ''
        if (!result.fromCache) scheduleSummary()
      },
      onError: (error) => {
        if (sequence !== pageSequence) return
        loading.value = false
        loadError.value = '訂單載入失敗，請重試。'
        console.error(error)
      }
    })
    if (summaryFiltersChanged) refreshSummary()
  }

  /* ---------- what the page shows ---------- */

  const currentOrders = computed(() => {
    if (!localMode.value) return liveOrders.value
    const start = (pageNumber.value - 1) * ORDER_PAGE_SIZE
    return localMatches.value.slice(start, start + ORDER_PAGE_SIZE)
  })
  const hasNext = computed(() => (localMode.value
    ? localMatches.value.length > pageNumber.value * ORDER_PAGE_SIZE
    : liveHasNext.value))
  const pageCount = computed(() => (localMode.value
    ? Math.max(1, Math.ceil(localMatches.value.length / ORDER_PAGE_SIZE))
    : null))
  const matchCount = computed(() => (localMode.value && pool.value ? localMatches.value.length : null))
  const summary = computed(() => {
    if (!localMode.value) return liveSummary.value
    return pool.value ? summarizeOrders(localMatches.value) : null
  })
  const statusCounts = computed(() => {
    if (!localMode.value) return liveCounts.value
    return pool.value ? localCounts.value : null
  })
  const currentStats = computed(() => calculateStatistics(currentOrders.value))

  /* ---------- filters, search and the query string ---------- */

  function setActiveTab(id) {
    const tab = STATUS_TABS.find((item) => item.id === id)
    if (!tab) return
    criteria.paid = tab.paid
    criteria.delivered = tab.delivered
  }

  function setCriteria(next) {
    Object.assign(criteria, next)
  }

  function clearFilters() {
    const { paid, delivered } = criteria
    Object.assign(criteria, emptyCriteria(), { paid, delivered })
    clearSearch()
  }

  function clearSearch() {
    clearTimeout(searchTimer)
    searchInput.value = ''
    searchText.value = ''
  }

  watch(searchInput, (value) => {
    clearTimeout(searchTimer)
    // clearing returns at once; typing waits for a pause
    if (!value.trim()) searchText.value = ''
    else searchTimer = setTimeout(() => { searchText.value = value.trim() }, 250)
  })

  watch([serverFilters, localMode], () => { if (started) fetchOrders({ reset: true }) })
  // the browser-side filters only page back to the start
  watch(
    () => [searchQuery.value, ...LOCAL_FILTER_KEYS.map((key) => JSON.stringify(criteria[key]))],
    () => { if (localMode.value) pageNumber.value = 1 }
  )

  const queryOf = () => criteriaToQuery(criteria, searchText.value)
  const sameQuery = (a, b) => JSON.stringify(a) === JSON.stringify(Object.fromEntries(
    Object.entries(b).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value])
  ))
  watch(queryOf, (query) => {
    if (!sameQuery(query, route.query)) router.replace({ query }).catch(() => {})
  }, { deep: true })
  // back / forward to another filtered list
  watch(() => route.query, (query) => {
    if (sameQuery(queryOf(), query)) return
    const next = criteriaFromQuery(query)
    Object.assign(criteria, next.criteria)
    clearTimeout(searchTimer)
    searchInput.value = next.search
    searchText.value = next.search
  })

  onScopeDispose(() => {
    unsubscribe?.()
    poolController?.abort()
    clearTimeout(searchTimer)
    clearTimeout(summaryTimer)
    ++pageSequence
    ++summarySequence
  })

  function nextPage() {
    if (loading.value || !hasNext.value) return
    if (!localMode.value) {
      if (!pageCursor) return
      cursors[pageNumber.value] = pageCursor
    }
    pageNumber.value += 1
    if (!localMode.value) fetchOrders()
  }

  function previousPage() {
    if (loading.value || pageNumber.value === 1) return
    pageNumber.value -= 1
    if (!localMode.value) fetchOrders()
  }

  /* ---------- changes to orders ---------- */

  function patchOrder(orderId, patch) {
    const apply = (list) => list.map((order) => (order.id === orderId ? { ...order, ...patch } : order))
    liveOrders.value = apply(liveOrders.value)
    if (pool.value) pool.value = apply(pool.value)
  }

  async function updatePaymentStatus(orderId, paid) {
    const order = currentOrders.value.find((item) => item.id === orderId)
    if (!order || pendingPaymentIds.value.has(orderId) || Boolean(order.paid) === paid) return
    if (!window.confirm(`確定將訂單 ${orderId} 標記為${paid ? '已付款' : '未付款'}嗎？`)) return
    pendingPaymentIds.value = new Set([...pendingPaymentIds.value, orderId])
    try {
      patchOrder(orderId, await updateOrderPayment(orderId, paid, Boolean(order.paid)))
      showToast(paid ? '已標記為已付款' : '已標記為未付款')
      refreshSummary()
    } catch (error) {
      if (typeof error?.details?.paid === 'boolean') patchOrder(orderId, error.details)
      showToast(error?.message || '付款狀態更新失敗，請重試。')
    } finally {
      pendingPaymentIds.value = new Set([...pendingPaymentIds.value].filter((id) => id !== orderId))
    }
  }

  // gone from `orders` (deleted or cancelled); a live page drops it by
  // itself, the orders read for local mode do not
  function dropOrder(orderIds) {
    const gone = new Set([].concat(orderIds))
    liveOrders.value = liveOrders.value.filter((order) => !gone.has(order.id))
    if (pool.value) pool.value = pool.value.filter((order) => !gone.has(order.id))
    refreshSummary()
  }

  async function deleteOrder(orderId) {
    await deleteOrderDoc(orderId)
    dropOrder(orderId)
    showToast('訂單已刪除')
  }

  async function exportToExcel() {
    if (exporting.value) return
    exporting.value = true
    // Freeze what is exported before awaiting imports/reads: in local mode
    // every match (all pages), otherwise everything the filters select
    const exportFilters = { ...serverFilters.value }
    const localOrders = localMode.value ? [...localMatches.value] : null
    const tab = currentTab.value
    const onlyDelivered = exportFilters.delivered === true
    const label = localOrders || !tab ? '篩選結果' : tab.id === 'all' ? '' : tab.label
    try {
      const [exportOrders, excelModule, saverModule] = await Promise.all([
        localOrders || fetchAllOrders(exportFilters), import('exceljs'), import('file-saver')
      ])
      const ExcelJS = excelModule.default
      const saveAs = saverModule.saveAs || saverModule.default.saveAs || saverModule.default
      const stats = calculateStatistics(exportOrders)
      const summaryRows = Object.entries(stats.productCounts).map(([name, total]) => ({
        項目名稱: name, 總數量: total, 訂單金額: stats.productCosts[name] || 0
      }))
      summaryRows.push({},
        { 項目名稱: '訂單應收金額', 訂單金額: stats.bookedAmount },
        { 項目名稱: '已收款金額', 訂單金額: stats.paidAmount })
      const deliveryStats = onlyDelivered ? calculateDeliveryStats(exportOrders) : {}
      if (Object.keys(deliveryStats).length) {
        summaryRows.push({}, { 項目名稱: '領票人員統計' })
        Object.entries(deliveryStats).forEach(([updater, { count, totalAmount }]) => {
          summaryRows.push({ 項目名稱: updater, 總數量: `${count} 筆訂單`, 訂單金額: totalAmount })
        })
      }
      const sheetPrefix = label || '全部'
      const { rows, merges } = buildOrderRows(exportOrders)
      const workbook = new ExcelJS.Workbook()
      appendJsonWorksheet(workbook, `${sheetPrefix}票券統計`, summaryRows)
      appendJsonWorksheet(workbook, `${sheetPrefix}訂單明細`, rows, merges)
      buildSchoolSheets(exportOrders).forEach(({ name, rows: schoolRows }) => {
        appendJsonWorksheet(workbook, name, schoolRows)
      })
      const schoolPrefix = exportFilters.school !== 'all' ? `${exportFilters.school}_` : ''
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date())
      const filename = `${schoolPrefix}${label}訂單統計_${date}.xlsx`
      const excelBuffer = await workbook.xlsx.writeBuffer()
      saveAs(new Blob([excelBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename)
      showToast('Excel 已匯出')
    } catch (error) {
      console.error(error)
      showToast('匯出失敗，請重試。')
    } finally {
      exporting.value = false
    }
  }

  return {
    // 路宣 sales sit under STREET_SCHOOL, for the list filter and notices alike
    schools: [...SCHOOLS, STREET_SCHOOL],
    criteria, searchInput, searchQuery, isSearching, localMode, activeFilterCount,
    statusTabs: STATUS_TABS, activeTab, currentTab, heading, statusCounts, deliveredOnly,
    setActiveTab, setCriteria, clearFilters, clearSearch,
    currentOrders, currentStats, loading, loadError, fromCache, poolProgress, poolUpdatedAt, matchCount,
    summary, summaryError, summaryLoading, refreshSummary,
    pageNumber, pageCount, hasNext, nextPage, previousPage, fetchOrders,
    pendingPaymentIds, exporting, patchOrder, updatePaymentStatus, deleteOrder, dropOrder,
    exportToExcel, calculateDeliveryStats, formatDate: formatDateTime
  }
}
