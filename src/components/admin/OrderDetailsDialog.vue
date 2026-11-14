<template>
  <!-- 編輯購票資訊 (super admins, functions/lib/orderEdit.js); styled by
       src/css/pickupdialog.scss, which the order page imports -->
  <q-dialog v-model="open" :persistent="saving" aria-labelledby="order-details-title">
    <form v-if="order" class="pickup-dialog order-details-dialog" novalidate @submit.prevent="save">
      <h2 id="order-details-title">編輯購票資訊</h2>
      <p class="dialog-lead">
        修改購票人下單時填寫的資料。修改前後的內容會記在訂單紀錄；不會寄信通知購票人。
      </p>

      <label class="dialog-field">
        姓名
        <input v-model="form.customerName" maxlength="50" autocomplete="off" :required="!order.streetSale">
      </label>

      <label class="dialog-field">
        生日（民國年/月/日）
        <input
          :value="form.customerBirthday"
          inputmode="numeric"
          autocomplete="off"
          placeholder="例：095/08/17"
          maxlength="9"
          @input="onBirthdayInput"
        >
      </label>

      <label class="dialog-field">
        電話
        <input v-model="form.customerPhone" type="tel" maxlength="30" autocomplete="off" :required="!fixedSchool">
      </label>

      <template v-if="!fixedSchool">
        <label class="dialog-field">
          學校 / 身分
          <select v-model="form.school" required>
            <option v-if="!SCHOOLS.includes(form.school)" disabled :value="form.school">{{ form.school || '請選擇' }}</option>
            <option v-for="school in SCHOOLS" :key="school" :value="school">{{ school }}</option>
          </select>
        </label>

        <div v-if="isCampusSchool(form.school)" class="dialog-row">
          <label class="dialog-field">
            班級
            <input v-model="form.class" maxlength="20" autocomplete="off" placeholder="例：329/三數">
          </label>
          <label class="dialog-field">
            座號
            <input v-model="form.number" maxlength="10" autocomplete="off" placeholder="例：01">
          </label>
        </div>

        <label v-if="form.school === '建中老師'" class="dialog-field">
          辦公室
          <input v-model="form.office" maxlength="30" autocomplete="off" placeholder="例：莊三">
        </label>
      </template>

      <p class="dialog-note">
        Email 是購票帳號，無法修改<template v-if="order.customerEmail">（{{ order.customerEmail }}）</template>。
        <template v-if="fixedSchool">{{ order.complimentary ? '公關票' : '路宣' }}訂單的學校不能修改。</template>
      </p>
      <p v-if="schoolChanged" class="dialog-note warn">
        訂單編號不會因為改學校而改變；限本校學生的票種不會重新檢查資格。
      </p>
      <p v-if="personChanged" class="dialog-note warn">
        姓名或生日改了：一人一帳號會改以新的姓名與生日比對其他帳號的訂單。
      </p>

      <label class="dialog-field">
        修改原因（選填，會記在訂單紀錄）
        <textarea v-model="note" rows="2" :maxlength="ORDER_EDIT_NOTE_MAX" placeholder="例：購票人來信更正姓名" />
      </label>

      <ul v-if="changeList.length" class="change-list" aria-label="將修改的欄位">
        <li v-for="change in changeList" :key="change.field">
          <span class="change-label">{{ change.label }}</span>
          <span class="change-before">{{ change.before || '（空白）' }}</span>
          <span aria-hidden="true">→</span>
          <span class="change-after">{{ change.after || '（空白）' }}</span>
        </li>
      </ul>

      <p v-if="error" class="dialog-error" role="alert">{{ error }}</p>

      <div class="dialog-actions">
        <button type="button" class="dialog-cancel" :disabled="saving" @click="open = false">取消</button>
        <button type="submit" class="dialog-confirm" :disabled="saving || !changeList.length">
          {{ saving ? '儲存中…' : '儲存' }}
        </button>
      </div>
    </form>
  </q-dialog>
</template>

<script setup>
// Open with v-model and the order. `saved(fields)`: the fields to merge
// into the order shown; `stale`: someone changed it meanwhile, reload it
import { computed, reactive, ref, watch } from 'vue'
import { SCHOOLS, isCampusSchool } from 'src/data/schools'
import { updateOrderDetails } from 'src/services/orderAdminService'
import { useToastStore } from 'src/stores/toast'
import { cleanBirthday, formatBirthdayInput, nameKeyOf } from 'src/utils/birthday'
import { ORDER_DETAIL_FIELDS, ORDER_DETAIL_LABELS, ORDER_EDIT_NOTE_MAX, hasFixedSchool, orderDetailsOf } from 'src/utils/orderDetails'

const props = defineProps({
  order: { type: Object, default: null }
})
const open = defineModel({ type: Boolean, default: false })
const emit = defineEmits(['saved', 'stale'])

const toast = useToastStore()

const form = reactive(orderDetailsOf(null))
const note = ref('')
const saving = ref(false)
const error = ref('')
// the values the form started from, sent as `expected`
const expected = ref(orderDetailsOf(null))

const fixedSchool = computed(() => hasFixedSchool(props.order))

watch(open, (opened) => {
  if (!opened) return
  expected.value = orderDetailsOf(props.order)
  Object.assign(form, expected.value)
  note.value = ''
  error.value = ''
})

function onBirthdayInput(event) {
  const text = formatBirthdayInput(event.target.value)
  form.customerBirthday = text
  event.target.value = text
}

// the form as the server will keep it (functions/lib/orderEdit.js
// cleanOrderDetails), to show what changes
const cleaned = computed(() => {
  const next = Object.fromEntries(ORDER_DETAIL_FIELDS.map((field) => [field, String(form[field] ?? '').trim()]))
  next.customerBirthday = cleanBirthday(next.customerBirthday) || next.customerBirthday
  if (fixedSchool.value) {
    for (const field of ['school', 'class', 'number', 'office']) next[field] = expected.value[field]
  } else {
    if (!isCampusSchool(next.school)) Object.assign(next, { class: '', number: '' })
    if (next.school !== '建中老師') next.office = ''
  }
  return next
})

const changeList = computed(() =>
  ORDER_DETAIL_FIELDS
    .filter((field) => cleaned.value[field] !== expected.value[field])
    .map((field) => ({ field, label: ORDER_DETAIL_LABELS[field], before: expected.value[field], after: cleaned.value[field] }))
)
const schoolChanged = computed(() => cleaned.value.school !== expected.value.school)
const personChanged = computed(() =>
  !fixedSchool.value &&
  (nameKeyOf(cleaned.value.customerName) !== nameKeyOf(expected.value.customerName) || cleaned.value.customerBirthday !== expected.value.customerBirthday)
)

// the same checks as the server's, so most mistakes are said at once
function problem() {
  const next = cleaned.value
  const order = props.order
  if (!nameKeyOf(next.customerName) && !(order?.streetSale && !next.customerName)) return '請填寫姓名'
  if (next.customerBirthday && !cleanBirthday(next.customerBirthday)) return '生日格式不正確（民國年/月/日，例如 095/08/17）'
  if (!next.customerBirthday && expected.value.customerBirthday && !fixedSchool.value) return '請填寫生日'
  if (!next.customerPhone && !fixedSchool.value) return '請填寫電話'
  if (!fixedSchool.value && !SCHOOLS.includes(next.school)) return '請選擇學校或身分'
  return ''
}

async function save() {
  const order = props.order
  if (!order || saving.value || !changeList.value.length) return
  error.value = problem()
  if (error.value) return

  saving.value = true
  try {
    const result = await updateOrderDetails(order.id, { ...cleaned.value }, expected.value, note.value.trim())
    if (result.changed) {
      emit('saved', {
        ...result.details,
        samePersonOrderIds: result.samePersonOrderIds,
        detailsUpdatedAt: result.detailsUpdatedAt,
        detailsUpdatedByName: result.detailsUpdatedByName
      })
    }
    open.value = false
    toast.show(result.changed ? '已更新購票資訊' : '購票資訊沒有變更')
  } catch (err) {
    if (err?.code === 'functions/failed-precondition' && err.details && typeof err.details === 'object') {
      // someone else changed it: keep what was typed, compare with theirs
      expected.value = orderDetailsOf(err.details)
      error.value = '購票資訊剛被其他人修改，上方已列出與最新資料的差異；確認後再按一次儲存'
      emit('stale')
    } else if (err?.code === 'functions/permission-denied') {
      error.value = '只有總副召可以編輯訂單資料'
    } else if (['functions/invalid-argument', 'functions/not-found'].includes(err?.code) && err.message) {
      error.value = err.message
    } else {
      error.value = '儲存失敗，請稍後再試'
    }
  } finally {
    saving.value = false
  }
}
</script>
