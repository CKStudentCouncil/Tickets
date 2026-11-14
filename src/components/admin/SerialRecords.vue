<template>
  <ul class="serial-records">
    <li v-for="(record, index) in records" :key="`${record.order.id}-${record.stack}-${index}`">
      <p class="record-title">
        <router-link class="mono" :to="{ name: 'admin-order-detail', params: { id: record.order.id } }" target="_blank">
          {{ record.order.id }}
        </router-link>
        <span>{{ record.order.customerName || '—' }}</span>
        <span v-if="record.order.cancelled" class="record-tag bad">已取消</span>
        <span v-else-if="isInvalidOrder(record.order)" class="record-tag bad">無效訂單</span>
      </p>
      <p class="record-meta">{{ buyerLine(record.order) }}</p>
      <p class="record-meta">
        {{ record.name }} No. {{ record.serial }}
        <template v-if="deliveredLine(record.order)">・{{ deliveredLine(record.order) }}</template>
      </p>
      <p v-if="isInvalidOrder(record.order)" class="record-meta bad">{{ invalidText(record.order) }}</p>
    </li>
  </ul>
</template>

<script setup>
import { invalidText, isInvalidOrder, shortTime } from 'src/utils/invalidOrders'

// The orders a paper ticket number was recorded on (票號清點,
// src/utils/serialStock.js): [{ order, stack, name, serial }]
defineProps({
  records: { type: Array, required: true }
})

function buyerLine(order) {
  const seat = [order.class && `${order.class} 班`, order.number && `${order.number} 號`].filter(Boolean).join(' ')
  return [order.school, seat].filter(Boolean).join(' ') || '—'
}

function deliveredLine(order) {
  if (!order.delivered) return order.cancelled ? '' : '未領票'
  const at = shortTime(order.deliveryUpdatedAt)
  return [at && `${at} 領票`, order.deliveryUpdatedByName].filter(Boolean).join('・')
}
</script>

<style scoped>
.serial-records {
  margin: 0;
  padding: 0;
  list-style: none;
}

.serial-records li {
  padding: 12px 0;
  border-bottom: 1px solid rgba(242, 240, 233, 0.08);
}

.serial-records li:last-child {
  border-bottom: none;
}

.serial-records p {
  margin: 0;
}

.record-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  color: var(--off-white);
  font-size: 14px;
}

.record-title a {
  color: var(--off-white);
  text-decoration: underline;
  text-decoration-color: rgba(242, 240, 233, 0.35);
  text-underline-offset: 3px;
}

.record-title a:hover {
  text-decoration-color: var(--off-white);
}

.mono {
  font-family: 'SFMono-Regular', Menlo, Consolas, monospace;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.record-meta {
  margin-top: 4px !important;
  color: rgba(242, 240, 233, 0.55);
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.record-meta.bad {
  color: var(--danger);
}

.record-tag {
  padding: 2px 8px;
  border: 1px solid rgba(242, 240, 233, 0.14);
  font-size: 12px;
  white-space: nowrap;
}

.record-tag.bad {
  border-color: rgba(201, 120, 120, 0.6);
  color: var(--danger);
}
</style>
