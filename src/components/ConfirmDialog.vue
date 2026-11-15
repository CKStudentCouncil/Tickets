<template>
  <!-- the dialog's top child must be a div: Quasar only lets clicks through
       to `.q-dialog__inner > div` -->
  <q-dialog :model-value="!!request" @update:model-value="(open) => !open && cancel()">
    <div v-if="request" class="confirm" role="alertdialog" aria-labelledby="confirm-title" aria-describedby="confirm-body">
      <h2 id="confirm-title">{{ title }}</h2>
      <p v-if="body" id="confirm-body" class="confirm-body">{{ body }}</p>

      <form class="confirm-form" @submit.prevent="accept">
        <label v-if="request.input" class="confirm-field">
          <span>{{ request.input.label }}</span>
          <textarea
            v-model="text"
            rows="3"
            :maxlength="request.input.maxlength"
            :placeholder="request.input.placeholder || ''"
            autofocus
          />
        </label>

        <div class="confirm-actions">
          <!-- 取消 takes the focus when the action can't be taken back, so
               Enter doesn't do it by accident -->
          <button type="button" class="secondary-button" :autofocus="request.destructive && !request.input" @click="cancel">
            {{ request.cancelLabel || '取消' }}
          </button>
          <button
            type="submit"
            class="primary-button"
            :class="{ destructive: request.destructive }"
            :autofocus="!request.destructive && !request.input"
          >
            {{ request.confirmLabel || '確定' }}
          </button>
        </div>
      </form>
    </div>
  </q-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useConfirmStore } from 'src/stores/confirm'

const store = useConfirmStore()
const { request } = storeToRefs(store)
const text = ref('')

watch(request, (value) => {
  text.value = value?.input?.value || ''
})

// The question is the title unless one was given: the first line, or up to
// its first ？ when more follows on that line; the rest is shown below it
const parts = computed(() => {
  const message = request.value?.message || ''
  if (request.value?.title) return [request.value.title, message]
  const [first, ...rest] = message.split('\n')
  const mark = first.indexOf('？')
  if (mark > 0 && mark < first.length - 1) {
    return [first.slice(0, mark + 1), [first.slice(mark + 1), ...rest].join('\n')]
  }
  return [first, rest.join('\n')]
})
const title = computed(() => parts.value[0])
const body = computed(() => parts.value[1].trim())

function accept() {
  store.answer(request.value?.input ? text.value : true)
}

function cancel() {
  if (request.value) store.answer(request.value.input ? null : false)
}
</script>

<style scoped>
.confirm {
  width: min(100vw - 32px, 440px);
  padding: 24px;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--off-white);
  font-family: 'Manrope', 'Noto Sans TC', sans-serif;
}

.confirm h2 {
  margin: 0;
  font-family: 'Noto Sans TC', 'Manrope', sans-serif;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.confirm-body {
  margin: 10px 0 0;
  color: var(--text-2);
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.confirm-form {
  margin-top: 22px;
}

.confirm-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 18px;
  color: var(--text-2);
  font-size: 13px;
}

.confirm-field textarea {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid rgba(242, 240, 233, .38);
  background: var(--void);
  color: var(--off-white);
  font: inherit;
  font-size: 14px;
  line-height: 1.6;
  resize: vertical;
}

.confirm-field textarea:focus {
  border-color: var(--ember);
  outline: none;
}

/* 取消 on the leading side, the action on the trailing side */
.confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.secondary-button,
.primary-button {
  min-width: 88px;
  min-height: 44px;
  padding: 0 20px;
  border: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
  color: var(--off-white);
  font-family: inherit;
  font-size: 14px;
  cursor: pointer;
}

.secondary-button:hover {
  border-color: rgba(242, 240, 233, .35);
  background: rgba(242, 240, 233, .04);
}

.primary-button {
  border-color: var(--ember);
  background: var(--ember);
  color: #16110a;
  font-weight: 700;
}

.primary-button:hover {
  background: #f0b57e;
}

/* deleting, revoking, sending what can't be called back */
.primary-button.destructive {
  border-color: var(--danger);
  background: var(--danger);
  color: #16110a;
}

.primary-button.destructive:hover {
  background: #ee8a8a;
}
</style>
