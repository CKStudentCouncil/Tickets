<template>
  <div class="filter-panel">
    <div class="filter-grid">
      <label class="filter-field">
        <span>學校</span>
        <select v-model="school">
          <option value="all">全部</option>
          <option v-for="name in schools" :key="name" :value="name">{{ name }}</option>
        </select>
      </label>
      <label class="filter-field">
        <span>付款</span>
        <select v-model="paid">
          <option :value="null">全部</option>
          <option :value="true">已付款</option>
          <option :value="false">未付款</option>
        </select>
      </label>
      <label class="filter-field">
        <span>領票</span>
        <select v-model="delivered">
          <option :value="null">全部</option>
          <option :value="true">已領票</option>
          <option :value="false">未領票</option>
        </select>
      </label>
      <label class="filter-field">
        <span>確認信</span>
        <select v-model="emailStatus">
          <option value="all">全部</option>
          <option v-for="(label, value) in EMAIL_FILTERS" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <label class="filter-field">
        <span>購票身分</span>
        <select v-model="buyer">
          <option value="">全部</option>
          <option v-for="(label, value) in BUYER_FILTERS" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <label class="filter-field">
        <span>訂單類型</span>
        <select v-model="kind">
          <option value="">全部</option>
          <option v-for="(label, value) in KIND_FILTERS" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <label class="filter-field">
        <span>紙本票號</span>
        <select v-model="serials">
          <option value="">全部</option>
          <option v-for="(label, value) in SERIAL_FILTERS" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <div class="filter-field date-range">
        <span id="filter-date-label">購買日期</span>
        <div class="date-inputs" role="group" aria-labelledby="filter-date-label">
          <input v-model="dateFrom" type="date" aria-label="從" :max="dateTo || undefined">
          <span aria-hidden="true">～</span>
          <input v-model="dateTo" type="date" aria-label="到" :min="dateFrom || undefined">
        </div>
      </div>
    </div>

    <fieldset v-if="ticketTypes.length" class="type-filter">
      <legend>票種（可多選，含其中任一種）</legend>
      <div class="type-chips">
        <button
          v-for="type in ticketTypes"
          :key="type.id"
          type="button"
          class="type-chip"
          :class="{ active: criteria.ticketTypes.includes(type.id) }"
          :aria-pressed="criteria.ticketTypes.includes(type.id)"
          @click="toggleType(type.id)"
        >
          {{ type.name }}
        </button>
      </div>
    </fieldset>
    <p v-else-if="ticketTypesError" class="filter-hint" role="alert">{{ ticketTypesError }}</p>

    <details class="search-help" open>
      <summary><ChevronDown class="summary-icon" :size="15" :stroke-width="2" aria-hidden="true" />搜尋小技巧</summary>
      <p>空格分開的每個字都要符合，可以分別出現在不同欄位，例如「王小明 205」。</p>
      <p>
        在字前面加上欄位名稱和冒號，就只找那個欄位：
        <template v-for="(field, index) in SEARCH_FIELDS" :key="field.label">
          <code>{{ field.names[0] }}:</code>{{ field.label === field.names[0] ? '' : `（${field.label}）` }}{{ index < SEARCH_FIELDS.length - 1 ? '、' : '' }}
        </template>
        。例如 <code>班級:205</code>、<code>票號:0124</code>、<code>票種:二售</code>、<code>座號:12</code>（座號要完全相同）。
      </p>
      <p>按 <kbd>/</kbd> 可以直接跳到搜尋框，<kbd>Esc</kbd> 清除搜尋。</p>
    </details>
  </div>
</template>

<script setup>
// The 篩選 panel of the admin order list. It changes nothing itself: each
// choice is emitted as `change` with the filters to update (useAdminOrders).
import { computed } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { BUYER_FILTERS, EMAIL_FILTERS, KIND_FILTERS, SERIAL_FILTERS } from 'src/utils/adminOrderFilters'
import { SEARCH_FIELDS } from 'src/utils/orderSearch'

const props = defineProps({
  criteria: { type: Object, required: true },
  schools: { type: Array, default: () => [] },
  // [{ id, name }]
  ticketTypes: { type: Array, default: () => [] },
  ticketTypesError: { type: String, default: '' }
})

const emit = defineEmits(['change'])

const field = (key) => computed({
  get: () => props.criteria[key],
  set: (value) => emit('change', { [key]: value })
})

const school = field('school')
const paid = field('paid')
const delivered = field('delivered')
const emailStatus = field('emailStatus')
const buyer = field('buyer')
const kind = field('kind')
const serials = field('serials')
const dateFrom = field('dateFrom')
const dateTo = field('dateTo')

function toggleType(id) {
  const types = props.criteria.ticketTypes
  emit('change', { ticketTypes: types.includes(id) ? types.filter((item) => item !== id) : [...types, id] })
}
</script>

<style scoped>
.filter-panel {
  padding: 18px 0 6px;
}

.filter-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 14px 16px;
}

.filter-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.filter-field > span {
  color: rgba(242, 240, 233, 0.55);
  font-size: 12px;
  font-weight: 600;
}

.filter-field select,
.filter-field input {
  box-sizing: border-box;
  width: 100%;
  min-height: 40px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 0;
  background: var(--surface);
  color: var(--off-white);
  font: inherit;
  font-size: 13px;
  color-scheme: dark;
}

.filter-field select:focus,
.filter-field input:focus {
  outline: none;
  border-color: var(--ember);
}

.date-range {
  grid-column: span 2;
}

.date-inputs {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--lunar);
}

.date-inputs input {
  flex: 1;
  min-width: 0;
}

.type-filter {
  margin: 18px 0 0;
  padding: 0;
  border: 0;
}

.type-filter legend {
  margin-bottom: 8px;
  padding: 0;
  color: rgba(242, 240, 233, 0.55);
  font-size: 12px;
  font-weight: 600;
}

.type-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.type-chip {
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--line);
  background: transparent;
  color: rgba(242, 240, 233, 0.7);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.type-chip:hover {
  border-color: rgba(228, 164, 104, 0.6);
}

.type-chip.active {
  border-color: var(--ember);
  background: rgba(228, 164, 104, 0.14);
  color: var(--ember);
}

.filter-hint {
  margin: 14px 0 0;
  color: var(--danger);
  font-size: 12.5px;
}

.search-help {
  margin-top: 16px;
  color: rgba(242, 240, 233, 0.6);
  font-size: 12.5px;
  line-height: 1.8;
}

.search-help summary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  color: var(--lunar);
  list-style: none;
  cursor: pointer;
}

.search-help summary::-webkit-details-marker {
  display: none;
}

.search-help summary:hover {
  color: var(--ember);
}

/* points down while open, right while closed */
.summary-icon {
  transition: transform .2s ease;
}

.search-help:not([open]) .summary-icon {
  transform: rotate(-90deg);
}

.search-help p {
  margin: 6px 0 0;
}

.search-help code,
.search-help kbd {
  padding: 0 4px;
  border: 1px solid var(--line);
  color: var(--off-white);
  font-family: 'SFMono-Regular', Menlo, Consolas, monospace;
  font-size: 11.5px;
}

@media (max-width: 640px) {
  .filter-grid {
    grid-template-columns: 1fr 1fr;
  }

  .date-range {
    grid-column: 1 / -1;
  }
}
</style>
