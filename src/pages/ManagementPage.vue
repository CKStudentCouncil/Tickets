<template>
  <div
    v-if="auth.loading"
    class="state-screen"
  >
    <p>載入中...</p>
  </div>

  <div
    v-else-if="!auth.isSuperAdmin"
    class="state-screen"
  >
    <h2>權限不足</h2>
    <button
      type="button"
      class="btn"
      @click="$router.push('/')"
    >
      回到首頁
    </button>
  </div>

  <div
    v-else
    class="admin-page management-page"
  >
    <div class="page-heading">
      <br />
      <p class="eyebrow">後台管理</p>
      <h1>票種管理</h1>
    </div>

    <div class="panel shop-open-panel">
      <div class="notify-header">
        <h2>開賣時間</h2>

        <div class="ticket-type-header-actions">
          <button
            type="button"
            class="btn-outline"
            :disabled="savingShopOpenAt || !shop.loaded || shop.isOpenNow"
            @click="openShopNow"
          >
            立即開賣
          </button>

          <button
            type="button"
            class="btn"
            :disabled="savingShopOpenAt || !shop.loaded"
            @click="saveShopOpenTime"
          >
            {{ savingShopOpenAt ? '儲存中...' : '儲存開賣時間' }}
          </button>
        </div>
      </div>

      <p class="panel-copy">
        開賣前，前台的首頁與購票頁面會顯示 Coming Soon（工作人員不受影響）；時間一到，正在等候的訪客會自動進入首頁。
        實際可下單的時間仍以下方各票種的販售時段為準。
      </p>

      <div class="time-group shop-open-group">
        <div class="time-label">
          開賣時間（臺灣時間）
        </div>

        <div class="time-inputs">
          <input
            type="date"
            :value="getPart(shopOpenInput, 'date')"
            @input="editShopOpen('date', $event.target.value)"
          >

          <input
            type="time"
            :value="getPart(shopOpenInput, 'time')"
            @input="editShopOpen('time', $event.target.value)"
          >
        </div>

        <p
          v-if="shop.loaded"
          class="time-summary"
          :class="{ ok: shop.isOpenNow }"
        >
          {{ shopOpenSummary }}<CountdownText
            v-if="!shop.isOpenNow"
            :target="shop.openAt"
          />
        </p>
        <p
          v-else-if="shop.ready"
          class="time-summary error"
        >
          目前無法讀取開賣時間，請檢查網路後重新整理
        </p>
      </div>
    </div>

    <div class="panel ticket-type-panel">
      <div class="notify-header">
        <h2>票種管理</h2>

        <div class="ticket-type-header-actions">
          <button
            type="button"
            class="btn-outline"
            :disabled="loadingTicketTypes"
            @click="addTicketType"
          >
            + 新增票種
          </button>

          <button
            type="button"
            class="btn"
            :disabled="savingTicketTypes || loadingTicketTypes"
            @click="saveTicketTypeSettings"
          >
            {{ savingTicketTypes ? '儲存中...' : '儲存票種設定' }}
          </button>
        </div>
      </div>

      <br>

      <p
        v-if="loadingTicketTypes"
        class="empty"
      >
        票種設定載入中...
      </p>

      <template v-else>
        <div
          v-for="ticketType in ticketTypeForm"
          :key="ticketType.id"
          class="ticket-type-card"
        >
          <div class="ticket-type-card-header">
            <label class="field ticket-name-field">
              <span>一、票種名稱</span>

              <input
                v-model="ticketType.name"
                type="text"
                placeholder="例如：早鳥票"
              >
            </label>

            <button
              type="button"
              class="btn-outline danger"
              :disabled="ticketTypeForm.length <= 1"
              @click="removeTicketType(ticketType.id)"
            >
              刪除此票種
            </button>
          </div>

          <div class="ticket-type-grid">
            <div class="field">
              <span>二、可購買資格</span>

              <select
                v-model="ticketType.eligibleBuyerIdentity"
                class="select-field"
                @change="syncDefaultNotice(ticketType)"
              >
                <option value="campus_students">
                  本校學生（限建國中學）
                </option>

                <option value="all_users">
                  所有使用者
                </option>

                <option value="admins_only">
                  測試票（僅管理員）
                </option>
              </select>

              <small v-if="ticketType.eligibleBuyerIdentity === 'admins_only'" class="time-summary">
                只有管理員（友校幹部以上）看得到、也只有管理員能買，一般使用者看不到
              </small>

              <!-- 本校學生 is 建中 only already -->
              <label
                v-if="ticketType.eligibleBuyerIdentity !== 'campus_students'"
                class="hide-until-sale"
              >
                <input
                  v-model="ticketType.friendSchoolsOnly"
                  type="checkbox"
                  @change="syncDefaultNotice(ticketType)"
                >

                <span>僅限建中及友校學生購買</span>
              </label>

              <small
                v-if="ticketType.friendSchoolsOnly && ticketType.eligibleBuyerIdentity !== 'campus_students'"
                class="time-summary"
              >
                須以建中或友校（{{ FRIEND_SCHOOLS.join('、') }}）學校帳號登入，學校須與帳號相符；不接受學生切結，也不能路宣登記
              </small>
            </div>

            <div class="field ticket-time-field">
              <span>三、販售時段</span>

              <div class="time-range">
                <div class="time-group">
                  <div class="time-label">
                    開始
                  </div>

                  <div class="time-inputs">
                    <input
                      type="date"
                      :value="getPart(ticketType.salesStartTime, 'date')"
                      @input="setPart(
                        ticketType,
                        'salesStartTime',
                        'date',
                        $event.target.value,
                        '00:00'
                      )"
                    >

                    <input
                      type="time"
                      :value="getPart(ticketType.salesStartTime, 'time')"
                      @input="setPart(
                        ticketType,
                        'salesStartTime',
                        'time',
                        $event.target.value,
                        '00:00'
                      )"
                    >
                  </div>

                  <div class="time-presets">
                    <button
                      type="button"
                      class="time-chip"
                      @click="setStartNow(ticketType)"
                    >
                      現在
                    </button>
                  </div>
                </div>

                <div class="time-group">
                  <div class="time-label">
                    結束
                  </div>

                  <div class="time-inputs">
                    <input
                      type="date"
                      :value="getPart(ticketType.salesEndTime, 'date')"
                      @input="setPart(
                        ticketType,
                        'salesEndTime',
                        'date',
                        $event.target.value,
                        '23:59'
                      )"
                    >

                    <input
                      type="time"
                      :value="getPart(ticketType.salesEndTime, 'time')"
                      @input="setPart(
                        ticketType,
                        'salesEndTime',
                        'time',
                        $event.target.value,
                        '23:59'
                      )"
                    >
                  </div>

                  <div class="time-presets">
                    <button
                      type="button"
                      class="time-chip"
                      @click="setEndAfter(ticketType, 1)"
                    >
                      +1 天
                    </button>

                    <button
                      type="button"
                      class="time-chip"
                      @click="setEndAfter(ticketType, 7)"
                    >
                      +7 天
                    </button>

                    <button
                      type="button"
                      class="time-chip"
                      @click="setEndAfter(ticketType, 30)"
                    >
                      +30 天
                    </button>
                  </div>
                </div>
              </div>

              <p
                v-if="salePeriodSummary(ticketType)"
                class="time-summary"
                :class="salePeriodSummary(ticketType).level"
              >
                {{ salePeriodSummary(ticketType).text }}
              </p>

              <label class="hide-until-sale">
                <input
                  v-model="ticketType.hideUntilSale"
                  type="checkbox"
                >

                <span>開賣前隱藏此票種（取消勾選則提前顯示並倒數）</span>
              </label>
            </div>

            <label class="field">
              <span>四、票價</span>

              <div class="price-input">
                <span>NT$</span>

                <input
                  v-model.number="ticketType.price"
                  type="number"
                  min="0"
                  step="1"
                  placeholder="例如：300"
                >
              </div>
            </label>

            <label class="field ticket-limit-field">
              <span>五、票券總量</span>

              <div class="ticket-limit-controls">
                <input
                  v-model="ticketType.unlimitedStock"
                  type="checkbox"
                >

                <span>不限量</span>
              </div>

              <input
                v-model.number="ticketType.totalTicketQuantity"
                type="number"
                min="1"
                placeholder="請輸入張數"
                :disabled="ticketType.unlimitedStock"
              >
            </label>

            <label class="field ticket-limit-field">
              <span>六、每人限購數量</span>

              <div class="ticket-limit-controls">
                <input
                  v-model="ticketType.unlimited"
                  type="checkbox"
                >

                <span>不限購</span>
              </div>

              <input
                v-model.number="ticketType.purchaseLimitPerPerson"
                type="number"
                min="1"
                :disabled="ticketType.unlimited"
              >

            </label>

            <div class="field ticket-time-field">
              <span>七、學生優先購買至（選填）</span>

              <div class="time-inputs">
                <input
                  type="date"
                  :value="getPart(ticketType.studentOnlyUntil, 'date')"
                  @input="setPart(ticketType, 'studentOnlyUntil', 'date', $event.target.value, '12:00')"
                >

                <input
                  type="time"
                  :value="getPart(ticketType.studentOnlyUntil, 'time')"
                  @input="setPart(ticketType, 'studentOnlyUntil', 'time', $event.target.value, '12:00')"
                >
              </div>

              <div v-if="ticketType.studentOnlyUntil" class="time-presets">
                <button type="button" class="time-chip" @click="ticketType.studentOnlyUntil = ''">
                  清除
                </button>
              </div>

              <p class="time-summary">
                {{
                  ticketType.studentOnlyUntil
                    ? `${formatDateTime(ticketType.studentOnlyUntil)} 前只有學校帳號（edu.tw）能買，之後開放所有人；庫存共用`
                    : '留空：不限學校帳號'
                }}
              </p>
            </div>

            <div class="field ticket-notice-field">
              <label :for="`notice-${ticketType.id}`">八、票種頁說明（選填）</label>

              <textarea
                :id="`notice-${ticketType.id}`"
                v-model="ticketType.notice"
                rows="2"
                placeholder="例如：領票時須出示學生證"
                :aria-describedby="`notice-hint-${ticketType.id}`"
              />

              <div
                v-if="defaultTicketNotice(ticketType) && ticketType.notice !== defaultTicketNotice(ticketType)"
                class="time-presets"
              >
                <button type="button" class="time-chip" @click="ticketType.notice = defaultTicketNotice(ticketType)">
                  還原預設說明
                </button>
              </div>

              <p :id="`notice-hint-${ticketType.id}`" class="time-summary">
                顯示於票種頁標題下方，可換行；留空則不顯示
              </p>
            </div>

            <div class="field">
              <span>九、排斥票種（選填）</span>

              <p v-if="ticketTypeForm.length < 2" class="time-summary">
                目前沒有其他票種
              </p>

              <label
                v-for="other in ticketTypeForm.filter((type) => type.id !== ticketType.id)"
                :key="other.id"
                class="hide-until-sale"
              >
                <input
                  v-model="ticketType.excludedTicketTypeIds"
                  type="checkbox"
                  :value="other.id"
                >

                <span>{{ other.name || '未命名票種' }}</span>
              </label>

              <p class="time-summary">
                {{
                  excludedTypesOf(ticketTypeForm, ticketType).length
                    ? `已購買${excludedTypesOf(ticketTypeForm, ticketType).map((type) => type.name || '未命名票種').join('、')}者不得購買此票種（取消訂單後可再購買）`
                    : '不勾：不限制'
                }}
              </p>

              <p
                v-if="excludedTypesOf(ticketTypeForm, ticketType).some((other) => !getExcludedTypeIds(other).includes(ticketType.id))"
                class="time-summary"
              >
                只有單向：要雙向互斥，對方票種也要勾選這個票種
              </p>
            </div>

            <div class="field">
              <span>十、領票身分查驗</span>

              <label class="hide-until-sale">
                <input
                  v-model="ticketType.requireIdCard"
                  type="checkbox"
                >

                <span>領票須查驗身分證或健保卡</span>
              </label>

              <p class="time-summary">
                {{
                  ticketType.requireIdCard
                    ? '領票時工作人員要核對購票人的身分證或健保卡（姓名、生日與訂單相同，照片是本人），按「已核對證件」才能領票；票種頁會提醒購票人攜帶證件，已成立的訂單也適用'
                    : '不勾：領票時不必查驗身分證或健保卡'
                }}
              </p>
            </div>
          </div>
        </div>

        <p
          v-if="!ticketTypeForm.length"
          class="empty"
        >
          尚無票種，請點選「新增票種」以建立
        </p>
      </template>
    </div>
  </div>
</template>

<script setup>
import { askConfirm } from 'src/stores/confirm'
import { ref, computed, onMounted, watch } from 'vue'
import CountdownText from 'src/components/CountdownText.vue'
import { useAuthStore } from 'src/stores/auth'
import { useShopStore } from 'src/stores/shop'
import { useToastStore } from 'src/stores/toast'
import { fetchTicketTypes, saveTicketTypes } from 'src/services/ticketTypeService'
import { FRIEND_SCHOOLS } from 'src/data/schools'
import { defaultTicketNotice, excludedTypesOf, getExcludedTypeIds, isDefaultTicketNotice } from 'src/data/ticketTypes'
import { saveShopOpenAt } from 'src/services/shopService'
import {
  addDaysInputValue,
  formatDateTime,
  getDateTimePart as getPart,
  parseDate,
  setDateTimePart,
  toDateTimeInput,
  toDateTimeInputValue,
  toStoredDateTime
} from 'src/utils/datetime'

const auth = useAuthStore()
const shop = useShopStore()
const toast = useToastStore()

/* ---------- shop opening time (settings/shop) ---------- */

const shopOpenInput = ref('')
// the admin has changed the inputs since they last showed the saved time
const shopOpenEdited = ref(false)
const savingShopOpenAt = ref(false)

// the countdown is appended by <CountdownText>, which ticks on its own
const shopOpenSummary = computed(() => {
  const when = formatDateTime(shop.openAt)
  const source = shop.isCustomised ? '' : '（預設時間）'

  return shop.isOpenNow
    ? `已開賣・${when} 起${source}`
    : `尚未開賣・${when} 開賣${source}，還有 `
})

function editShopOpen(part, value) {
  shopOpenInput.value = setDateTimePart(shopOpenInput.value, part, value, '12:00')
  shopOpenEdited.value = true
}

// The inputs show the saved time and follow changes made elsewhere (another
// super admin, 立即開賣 on another device). Unsaved edits are kept, with a
// warning, so saving can't silently undo a change the admin never saw.
watch(
  () => shop.loaded && shop.openAt.getTime(),
  () => {
    if (!shop.loaded) return

    const saved = toDateTimeInputValue(shop.openAt)

    if (!shopOpenEdited.value) {
      shopOpenInput.value = saved
    } else if (saved !== shopOpenInput.value) {
      toast.error(`開賣時間已被更新為 ${formatDateTime(shop.openAt)}，你尚未儲存的修改可能會覆蓋它`)
    }
  },
  { immediate: true }
)

// openAt: a Date, or null for the server's current time
async function storeShopOpenAt(openAt, message) {
  savingShopOpenAt.value = true

  try {
    await saveShopOpenAt(openAt, auth.user.uid)
    shopOpenEdited.value = false
    shopOpenInput.value = toDateTimeInputValue(shop.openAt)
    toast.show(message)
  } catch (error) {
    console.error('Save shop opening time error:', error)
    toast.error('開賣時間儲存失敗，請稍後再試')
  } finally {
    savingShopOpenAt.value = false
  }
}

async function saveShopOpenTime() {
  const openAt = parseDate(shopOpenInput.value)

  if (!openAt) {
    toast.error('請填寫開賣日期與時間')
    return
  }

  // a past time (or a mistyped year) opens the site at once
  if (
    openAt <= new Date() &&
    !(await askConfirm({ message: `${formatDateTime(openAt)} 已經過去，儲存後所有訪客將立即可以進入首頁與購票頁面。確定要儲存嗎？`, confirmLabel: '儲存並開放' }))
  ) {
    return
  }

  storeShopOpenAt(openAt, '開賣時間已儲存')
}

async function openShopNow() {
  if (!(await askConfirm({ message: '確定要立即開賣嗎？所有訪客將可立即進入首頁與購票頁面（實際可下單時間仍依各票種的販售時段）。', confirmLabel: '立即開賣' }))) return

  // replaces any unsaved edit; the server's clock is used, so a wrong clock
  // on this device can't delay the opening
  shopOpenEdited.value = false
  storeShopOpenAt(null, '已立即開賣')
}

/* ---------- ticket types ---------- */

const ticketTypeForm = ref([])
const loadingTicketTypes = ref(false)
const savingTicketTypes = ref(false)

function createEmptyTicketType() {
  const ticketType = {
    // randomUUID only exists in secure contexts (https / localhost)
    id:
      crypto.randomUUID?.() ??
      `tt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    name: '',
    eligibleBuyerIdentity: 'campus_students',
    salesStartTime: '',
    salesEndTime: '',
    hideUntilSale: true,
    price: 0,
    // blank on purpose: the admin must enter a total or tick 不限量 (PARTY-18)
    totalTicketQuantity: null,
    unlimitedStock: false,
    unlimited: false,
    purchaseLimitPerPerson: 1,
    // 學生優先購買至; blank = not used
    studentOnlyUntil: '',
    // 僅限建中及友校學生購買
    friendSchoolsOnly: false,
    // 排斥票種: buyers who have any of these may not buy this one
    excludedTicketTypeIds: [],
    // 領票須查驗身分證或健保卡
    requireIdCard: false
  }

  // shown on the product page; '' = none
  ticketType.notice = defaultTicketNotice(ticketType)

  return ticketType
}

// Keep the notice in step with 可購買資格 / 僅限建中及友校 until the admin
// writes their own
function syncDefaultNotice(ticketType) {
  if (isDefaultTicketNotice(ticketType.notice)) {
    ticketType.notice = defaultTicketNotice(ticketType)
  }
}

function setPart(ticketType, key, part, value, defaultTime) {
  ticketType[key] = setDateTimePart(ticketType[key], part, value, defaultTime)
}

function setStartNow(ticketType) {
  ticketType.salesStartTime = toDateTimeInputValue(new Date())
}

function setEndAfter(ticketType, days) {
  ticketType.salesEndTime = addDaysInputValue(ticketType.salesStartTime, days)
}

function salePeriodSummary(ticketType) {
  if (
    !ticketType.salesStartTime ||
    !ticketType.salesEndTime
  ) {
    return null
  }

  const start = parseDate(ticketType.salesStartTime)
  const end = parseDate(ticketType.salesEndTime)

  if (!start || !end) {
    return { text: '時間格式錯誤', level: 'error' }
  }

  if (end <= start) {
    return {
      text:
        '結束時間必須晚於開始時間',
      level: 'error'
    }
  }

  const now = new Date()

  const status =
    now < start
      ? '尚未開始'
      : now > end
        ? '已結束'
        : '販售中'

  const days =
    Math.ceil(
      (end - start) /
      86400000
    )

  return {
    text:
      `${status}・共 ${days} 天`,

    level:
      status === '販售中'
        ? 'ok'
        : ''
  }
}

function addTicketType() {
  ticketTypeForm.value.push(
    createEmptyTicketType()
  )
}

async function removeTicketType(id) {
  if (
    ticketTypeForm.value.length <= 1
  ) {
    return
  }

  if (
    !(await askConfirm({ message: '確定要刪除此票種嗎？此動作無法復原。', confirmLabel: '刪除票種', destructive: true }))
  ) {
    return
  }

  ticketTypeForm.value =
    ticketTypeForm.value.filter(
      (ticketType) =>
        ticketType.id !== id
    )
}

async function loadTicketTypeSettings() {
  loadingTicketTypes.value = true

  try {
    const savedTypes = await fetchTicketTypes()

    ticketTypeForm.value = savedTypes.length
      ? savedTypes.map((ticketType) => ({
          ...createEmptyTicketType(),
          ...ticketType,
          salesStartTime: toDateTimeInput(ticketType.salesStartTime),
          salesEndTime: toDateTimeInput(ticketType.salesEndTime),
          studentOnlyUntil: ticketType.studentOnlyUntil ? toDateTimeInput(ticketType.studentOnlyUntil) : '',
          // old entries saved 0 meaning "unlimited"; make the admin choose again
          totalTicketQuantity: Number(ticketType.totalTicketQuantity) > 0
            ? Number(ticketType.totalTicketQuantity)
            : null,
          price: Number(ticketType.price) || 0,
          // saved before notices were editable: what the product page showed then
          notice: typeof ticketType.notice === 'string'
            ? ticketType.notice
            : defaultTicketNotice(ticketType)
        }))
      : [createEmptyTicketType()]
  } catch (error) {
    console.error('Load ticket type settings error:', error)
    toast.error('票種設定載入失敗，請重新整理後再試')
    ticketTypeForm.value = [createEmptyTicketType()]
  } finally {
    loadingTicketTypes.value = false
  }
}

async function validateTicketTypeForm() {
  if (
    !ticketTypeForm.value.length
  ) {
    toast.error(
      '請至少新增一種票種'
    )

    return false
  }

  for (
    const ticketType
    of ticketTypeForm.value
  ) {
    const label =
      ticketType.name.trim() ||
      '（未命名票種）'

    if (
      !ticketType.name.trim()
    ) {
      toast.error(
        '請填寫每個票種的名稱'
      )

      return false
    }

    if (
      !ticketType.salesStartTime ||
      !ticketType.salesEndTime
    ) {
      toast.error(
        `請填寫「${label}」的販售起訖時間`
      )

      return false
    }

    if (
      parseDate(ticketType.salesEndTime) <=
      parseDate(ticketType.salesStartTime)
    ) {
      toast.error(
        `「${label}」的販售結束時間必須晚於開始時間`
      )

      return false
    }

    if (
      ticketType.studentOnlyUntil &&
      (parseDate(ticketType.studentOnlyUntil) <= parseDate(ticketType.salesStartTime) ||
        parseDate(ticketType.studentOnlyUntil) > parseDate(ticketType.salesEndTime))
    ) {
      toast.show(`「${label}」的學生優先購買時間必須在販售期間內`)
      return false
    }

    if (
      Number(ticketType.price) < 0
    ) {
      toast.error(
        `「${label}」的票價不可為負數`
      )

      return false
    }

    // a missing price would otherwise sell tickets for NT$ 0
    if (
      !Number(ticketType.price) &&
      !(await askConfirm({ message: `「${label}」的票價為 0，確定要免費販售嗎？`, confirmLabel: '免費販售' }))
    ) {
      return false
    }

    const total = Number(ticketType.totalTicketQuantity)

    if (
      !ticketType.unlimitedStock &&
      (ticketType.totalTicketQuantity === null ||
        ticketType.totalTicketQuantity === '' ||
        !Number.isInteger(total) ||
        total < 1)
    ) {
      toast.show(
        `請填寫「${label}」的票券總量（正整數），或勾選「不限量」`
      )

      return false
    }

    if (
      !ticketType.unlimited &&
      Number(
        ticketType.purchaseLimitPerPerson
      ) < 1
    ) {
      toast.show(
        `「${label}」的每人限購數量至少為 1`
      )

      return false
    }
  }

  return true
}

async function saveTicketTypeSettings() {
  if (
    !(await validateTicketTypeForm())
  ) {
    return
  }

  savingTicketTypes.value = true

  try {
    await saveTicketTypes(
      ticketTypeForm.value.map((ticketType) => ({
        id: ticketType.id,
        name: ticketType.name.trim(),
        eligibleBuyerIdentity: ticketType.eligibleBuyerIdentity,
        // stored with an explicit +08:00 so the server reads the same instant
        salesStartTime: toStoredDateTime(ticketType.salesStartTime),
        salesEndTime: toStoredDateTime(ticketType.salesEndTime),
        hideUntilSale: ticketType.hideUntilSale !== false,
        price: Number(ticketType.price) || 0,
        totalTicketQuantity: ticketType.unlimitedStock
          ? null
          : Number(ticketType.totalTicketQuantity),
        unlimitedStock: !!ticketType.unlimitedStock,
        unlimited: !!ticketType.unlimited,
        purchaseLimitPerPerson: ticketType.unlimited
          ? null
          : Number(ticketType.purchaseLimitPerPerson) || 1,
        studentOnlyUntil: ticketType.studentOnlyUntil
          ? toStoredDateTime(ticketType.studentOnlyUntil)
          : null,
        // moot for 本校學生, which is 建中 only already
        friendSchoolsOnly:
          ticketType.eligibleBuyerIdentity !== 'campus_students' && ticketType.friendSchoolsOnly === true,
        notice: (ticketType.notice || '').trim(),
        requireIdCard: ticketType.requireIdCard === true,
        // only types still in the list
        excludedTicketTypeIds: getExcludedTypeIds(ticketType).filter((id) =>
          ticketTypeForm.value.some((type) => type.id === id)
        )
      })),
      // uid, not name/email (PARTY-26)
      auth.user.uid
    )

    toast.show(
      '票種設定已儲存'
    )
  } catch (error) {
    console.error(
      'Save ticket type settings error:',
      error
    )

    toast.show(
      '票種設定儲存失敗，請稍後再試'
    )
  } finally {
    savingTicketTypes.value = false
  }
}

onMounted(() => {
  if (!auth.isSuperAdmin) return

  shop.init()
  loadTicketTypeSettings()
})
</script>

<style scoped>
@import 'src/css/managementpage.scss';

.shop-open-panel {
  margin-bottom: 24px;
}

.shop-open-group {
  max-width: 460px;
}

.price-input {
  display: flex;
  align-items: center;
  gap: 10px;
}

.price-input span {
  flex: 0 0 auto;
  font-size: 14px;
  font-weight: 700;
  color: var(--lunar, #9aa3ac);
}

.price-input input {
  flex: 1;
  min-width: 0;
}
</style>