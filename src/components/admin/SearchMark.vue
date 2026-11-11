<template>
  <span class="search-mark-text"><template v-for="(part, index) in parts" :key="index"><mark v-if="part.match">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></span>
</template>

<script setup>
// `text` with what the admin search looks for marked (highlightParts)
import { computed } from 'vue'
import { highlightParts } from 'src/utils/orderSearch'

const props = defineProps({
  text: { type: [String, Number], default: '' },
  query: { type: String, default: '' }
})

const parts = computed(() => (props.query
  ? highlightParts(props.text, props.query)
  : [{ text: String(props.text ?? ''), match: false }]))
</script>

<style scoped>
mark {
  padding: 0 1px;
  border-radius: 2px;
  background: rgba(228, 164, 104, 0.32);
  color: inherit;
}
</style>
