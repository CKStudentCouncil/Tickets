import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { EVENT_DATE } from 'src/config/app'
import { useNow } from 'src/composables/useNow'
import { useShopStore } from 'src/stores/shop'
import { useToastStore } from 'src/stores/toast'
import { subscribeAllOrders } from 'src/services/orderAdminService'
import { fetchTicketTypes, getStockLimit } from 'src/services/ticketTypeService'
import { fetchAllRegistrations } from 'src/services/sellerService'
import {
  fetchArchiveRows,
  fetchArchivedOrders,
  fetchSalesArchives,
  fetchUnfinishedPurge,
  importSalesArchive
} from 'src/services/archiveService'
import { fetchSurveyResponses } from 'src/services/surveyService'
import {
  archivedSale,
  buildReport,
  channelShares,
  currentSale,
  rowsFromArchive,
  saleRowOf,
  sellOutTimes,
  taipeiDate,
  taipeiDayStart
} from 'src/utils/salesAnalytics'
import { readSalesWorkbook, sheetsOf } from 'src/utils/salesImport'
import { parseDate } from 'src/utils/datetime'
import { taiwanYearOf } from 'src/utils/historyData'

const DAY_MS = 24 * 60 * 60 * 1000

// /super_admin/analytics: this year's orders, live, against an earlier
// year's sale from salesArchives (written when orders are purged, or
// imported from an earlier year's Excel export).
//
// With `year` (?year=2025, from 歷年資料) it is that archived year's report
// instead, against the year before it: the orders 清除所有訂單 archived (or
// the rows imported for it) in place of the live ones, and "now" the end
// of its sale. The sell-out times need the ticket types as they were, which
// are not kept, so there are none.
export function useSalesAnalytics({ year = null } = {}) {
  const shop = useShopStore()
  const toast = useToastStore()
  const live = year === null
  // salesArchives/{year} of the year shown
  const pastArchive = shallowRef(null)
  // why that year cannot be shown
  const pastError = ref('')
  // the sale's days move on with the clock; a past sale's have ended
  const clock = live ? useNow(60_000) : ref(new Date())
  const now = computed(() => (pastArchive.value
    ? new Date(taipeiDayStart(pastArchive.value.closeDate) + DAY_MS - 1)
    : clock.value))
  shop.init()
  const firstTicketSaleAt = ref(null)
  const ticketTypes = shallowRef([])
  if (live) {
    fetchTicketTypes()
      .then((types) => {
        ticketTypes.value = types
        firstTicketSaleAt.value = types
          .map((type) => parseDate(type.salesStartTime))
          .filter(Boolean)
          .sort((a, b) => a - b)[0] || null
      })
      .catch((error) => console.error('Sales report ticket types error:', error))
  }

  const loading = ref(true)
  const liveError = ref(false)
  const updatedAt = ref(null)
  // every order read, replaced whole on every snapshot, so a few thousand
  // orders are not made deeply reactive
  const allRows = shallowRef([])
  // the ones the report counts: a 無效訂單 is void, as a cancelled order
  // (moved out of `orders`) is, so neither is in 營收 or any other figure
  const rows = computed(() => allRows.value.filter((row) => !row.invalid))

  if (live) {
    const unsubscribe = subscribeAllOrders({
      onData: ({ orders, fromCache }) => {
        allRows.value = orders.map(saleRowOf)
        loading.value = false
        if (!fromCache) {
          updatedAt.value = new Date()
          liveError.value = false
        }
      },
      onError: (error) => {
        console.error('Sales report orders error:', error)
        liveError.value = true
        loading.value = false
      }
    })
    onScopeDispose(unsubscribe)
  }

  // 學弟登記賣票 take from the same stock as the orders; read once, as there
  // are few and they mostly come before the sale
  const sellerTakes = shallowRef([])
  if (live) {
    fetchAllRegistrations()
      .then((registrations) => {
        sellerTakes.value = registrations.map((registration) => ({
          ticketTypeId: String(registration.ticketTypeId || ''),
          at: parseDate(registration.createdAt)?.getTime() ?? null,
          quantity: Number(registration.quantity) || 0
        }))
      })
      .catch((error) => console.error('Sales report seller registrations error:', error))
  }

  // how fast each limited ticket type sold out, live with the orders
  const sellOuts = computed(() => (!live ? [] : sellOutTimes(
    ticketTypes.value
      .map((type) => ({
        id: type.id,
        name: type.name,
        stock: getStockLimit(type),
        startAt: parseDate(type.salesStartTime)?.getTime() ?? null,
        endAt: parseDate(type.salesEndTime)?.getTime() ?? null
      }))
      // null: unlimited; 0: no stock set
      .filter((type) => type.stock),
    // a 無效訂單 still holds the tickets it took
    allRows.value,
    sellerTakes.value,
    now.value.getTime()
  )))

  /* ---------- the year compared with ---------- */

  // 'full': the earlier year's whole sale; 'same': up to the same day and time of it
  const basis = ref('full')
  const archives = ref([])
  const compareYear = ref(null)
  const archiveLoading = ref(false)
  const previousRows = shallowRef(null)
  // a purge that stopped halfway: its orders are archived and still live
  const unfinishedPurge = ref(null)

  const current = computed(() => (pastArchive.value
    // a past sale has ended: elapsed only tells it from one not begun
    ? { ...archivedSale(pastArchive.value, rows.value), elapsed: Infinity }
    : currentSale({
      openAt: firstTicketSaleAt.value || shop.openAt,
      eventDate: EVENT_DATE.replaceAll('/', '-'),
      now: now.value.getTime(),
      rows: rows.value
    })))

  // only the latest load may set the rows or end the loading state, so a
  // slower earlier one (or a cleared comparison) never leaves it stuck
  let rowsLoad = 0
  async function loadPreviousRows(year) {
    const load = ++rowsLoad
    previousRows.value = null
    archiveLoading.value = year !== null
    if (year === null) return
    try {
      const archive = archives.value.find((item) => item.year === year)
      const loaded = rowsFromArchive(await fetchArchiveRows(year), archive?.byTicketType)
      if (load === rowsLoad) previousRows.value = loaded
    } catch (error) {
      console.error('Sales report archive error:', error)
      if (load === rowsLoad) toast.error(`${year} 年的資料載入失敗`)
    } finally {
      if (load === rowsLoad) archiveLoading.value = false
    }
  }
  watch(compareYear, loadPreviousRows)

  // every archived year, for picking which year the report shows
  const archivedYears = ref([])
  const archivesOf = (summaries) => summaries
    .filter((item) => item.openDate && item.closeDate)
    .map((item) => ({ ...item, year: Number(item.year ?? item.id) }))
    .sort((a, b) => b.year - a.year)

  // `select` picks that year; otherwise the latest year before the one
  // shown (any year for this year's live sale). `summaries`: already read.
  async function loadArchives(select, summaries = null) {
    try {
      const [list, purge] = await Promise.all([summaries ?? fetchSalesArchives(), live ? fetchUnfinishedPurge() : null])
      const all = archivesOf(list)
      archivedYears.value = all.map((item) => item.year)
      // a past year is not compared with itself
      archives.value = all.filter((item) => item.year !== year)
      unfinishedPurge.value = purge
      const earlier = archives.value.find((item) => item.year < current.value.year) || (live ? archives.value[0] : null)
      const compared = select ?? compareYear.value ?? earlier?.year ?? null
      if (compared === compareYear.value) await loadPreviousRows(compared)
      else compareYear.value = compared
    } catch (error) {
      console.error('Sales report archives error:', error)
      toast.error('往年資料載入失敗')
    }
  }

  // A past year: the full archived orders (so repeat buyers and 路宣 count
  // as they did live), or the rows of a year imported from Excel
  async function loadPastYear() {
    try {
      const summaries = await fetchSalesArchives()
      const archive = archivesOf(summaries).find((item) => item.year === year)
      if (!archive) {
        pastError.value = `${year} 年沒有封存的銷售資料；清除所有訂單或匯入往年資料後才有`
        return
      }
      allRows.value = archive.source === 'import'
        ? rowsFromArchive(await fetchArchiveRows(year), archive.byTicketType)
        : (await fetchArchivedOrders(year)).map(saleRowOf)
      pastArchive.value = archive
      updatedAt.value = new Date()
      await loadArchives(undefined, summaries)
    } catch (error) {
      console.error('Sales report past year error:', error)
      pastError.value = `${year} 年的資料載入失敗，請檢查網路後重新整理`
    } finally {
      loading.value = false
    }
  }

  if (live) loadArchives()
  else loadPastYear()

  const previous = computed(() => {
    const archive = archives.value.find((item) => item.year === compareYear.value)
    return archive && previousRows.value ? archivedSale(archive, previousRows.value) : null
  })

  const report = computed(() => buildReport({
    current: current.value,
    previous: previous.value,
    basis: basis.value,
    // a past sale is over: `now` (its last moment, so its last day is still
    // a day of it) is just short of the end the report counts as finished
    now: pastArchive.value ? now.value.getTime() + 1 : now.value.getTime()
  }))

  // 得知管道 from the user survey (a past year's: those answered in it); null until read
  const survey = shallowRef(null)
  fetchSurveyResponses()
    .then((responses) => {
      survey.value = channelShares(live ? responses : responses.filter((response) => taiwanYearOf(response.createdAt) === year))
    })
    .catch((error) => console.error('Sales report survey error:', error))

  /* ---------- 匯入往年資料 ---------- */

  const importDraft = ref({ openDate: '', closeDate: '' })
  const importParsed = shallowRef(null)
  const importing = ref(false)

  async function readImportFile(file) {
    importParsed.value = null
    try {
      const ExcelJS = (await import('exceljs')).default
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(await file.arrayBuffer())
      const parsed = readSalesWorkbook(sheetsOf(workbook))
      if (!parsed.error) importDraft.value = { openDate: taipeiDate(parsed.firstAt), closeDate: taipeiDate(parsed.lastAt) }
      importParsed.value = parsed
    } catch (error) {
      console.error('Sales import read error:', error)
      importParsed.value = { error: '檔案無法讀取，請選擇 .xlsx 格式的訂單 Excel' }
    }
  }

  // what the import would store, checked against the archived years
  const importSummary = computed(() => {
    const parsed = importParsed.value
    if (!parsed) return null
    if (parsed.error) return { year: null, orderCount: 0, revenue: 0, outside: 0, skipped: 0, invalid: 0, replaces: false, error: parsed.error }

    const { openDate, closeDate } = importDraft.value
    const start = taipeiDayStart(openDate)
    const end = taipeiDayStart(closeDate)
    const year = start === null ? null : Number(openDate.slice(0, 4))
    const existing = archives.value.find((item) => item.year === year)
    let error = ''
    if (start === null || end === null || end < start) error = '請確認開賣日與結束日'
    else if (existing && existing.source !== 'import') error = `${year} 年已有清除訂單時封存的資料，不能用匯入取代`

    return {
      year,
      orderCount: parsed.rows.length,
      revenue: parsed.rows.reduce((sum, row) => sum + row.v, 0),
      outside: error ? 0 : parsed.rows.filter((row) => row.t < start || row.t >= end + DAY_MS).length,
      skipped: parsed.skipped,
      invalid: parsed.invalid || 0,
      replaces: Boolean(existing),
      error
    }
  })

  function cancelImport() {
    importParsed.value = null
    importDraft.value = { openDate: '', closeDate: '' }
  }

  async function confirmImport() {
    if (!importSummary.value || importSummary.value.error || importing.value) return false
    importing.value = true
    try {
      const result = await importSalesArchive({
        openDate: importDraft.value.openDate,
        closeDate: importDraft.value.closeDate,
        rows: importParsed.value.rows,
        names: importParsed.value.names
      })
      toast.show(`已匯入 ${result.year} 年的 ${result.orderCount} 筆訂單`)
      cancelImport()
      await loadArchives(result.year)
      return true
    } catch (error) {
      console.error('Sales import error:', error)
      toast.error(error?.message || '匯入失敗，請再試一次')
      return false
    } finally {
      importing.value = false
    }
  }

  return {
    pastYear: year, pastError, pastArchive, archivedYears,
    now, loading, liveError, updatedAt,
    basis, archives, compareYear, archiveLoading, unfinishedPurge,
    current, previous, report, survey, sellOuts,
    importDraft, importSummary, importing, readImportFile, cancelImport, confirmImport
  }
}
