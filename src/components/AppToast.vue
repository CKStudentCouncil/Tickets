<template>
  <!-- confirmations are read out from here; an error is its own alert below -->
  <div class="toast-announcer" role="status" aria-live="polite" aria-atomic="true">
    {{ toast.visible && !toast.sticky ? toast.message : '' }}
  </div>
  <transition name="toast">
    <div
      v-if="toast.visible"
      class="app-toast"
      :class="{ 'is-error': toast.sticky }"
      :role="toast.sticky ? 'alert' : undefined"
      :aria-hidden="toast.sticky ? undefined : 'true'"
    >
      <CircleAlert v-if="toast.sticky" class="toast-icon" :size="18" :stroke-width="2" aria-hidden="true" />
      <span class="toast-message">{{ toast.message }}</span>
      <span
        v-if="toast.count > 1"
        class="toast-count num"
      >{{ toast.count }}</span>
      <button
        v-if="toast.sticky"
        type="button"
        class="toast-close"
        aria-label="關閉訊息"
        @click="toast.dismiss()"
      >
        <X :size="16" :stroke-width="2" aria-hidden="true" />
      </button>
    </div>
  </transition>
</template>

<script setup>
import { onBeforeUnmount, onMounted } from 'vue'
import { CircleAlert, X } from 'lucide-vue-next'
import { useToastStore } from 'src/stores/toast'

const toast = useToastStore()

// Escape closes an error, unless a dialog is open to take it
function onKeydown(event) {
  if (event.key !== 'Escape' || !toast.visible || !toast.sticky) return
  if (document.querySelector('.q-dialog')) return
  toast.dismiss()
}

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
</script>

<style scoped>
.toast-announcer {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/*
  排版與視覺統一原則（與其他頁面共用同一套邏輯）：
  1. 字體堆疊涵蓋中英文，避免中文落回系統預設字體造成字重不一致。
  2. 底色 #1d1d1f 加一圈細框，在近黑的頁面上看得出邊緣。
  3. 數字（count）用 .num 包起來，套用 tabular-nums，避免字寬跳動。
  4. 進場/退場加上輕微上滑＋淡出，取代原本的瞬間顯示/消失。
  5. 錯誤訊息不會自己消失：紅色圖示與邊框，加上關閉按鈕。
*/

.app-toast {
  /* centred by margins, not left: 50%, so a long message can use the whole
     width before it wraps */
  position: fixed;
  left: 0;
  right: 0;
  bottom: calc(32px + env(safe-area-inset-bottom, 0px));
  width: max-content;
  margin-inline: auto;
  z-index: 10000;
  display: flex;
  align-items: center;
  gap: 9px;
  max-width: min(560px, calc(100vw - 32px));
  padding: 12px 20px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: #1d1d1f;
  color: #fff;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang TC', 'Noto Sans TC',
    'Microsoft JhengHei', 'Helvetica Neue', Arial, sans-serif;
  font-size: .88rem;
  line-height: 1.5;
  box-shadow: 0 8px 24px rgba(0, 0, 0, .18);
}

.app-toast.is-error {
  padding: 6px 6px 6px 16px;
  border-color: rgba(228, 104, 104, .55);
  border-radius: 22px;
}

.toast-icon {
  flex: none;
  color: var(--danger);
}

.toast-message {
  white-space: pre-line;
}

.is-error .toast-message {
  padding-block: 5px;
}

.toast-count {
  flex-shrink: 0;
  min-width: 20px;
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, .16);
  color: #fff;
  font-size: .75rem;
  font-weight: 700;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.toast-close {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  margin-left: 2px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: rgba(255, 255, 255, .8);
  cursor: pointer;
}

.toast-close:hover {
  background: rgba(255, 255, 255, .1);
  color: #fff;
}

.toast-enter-active,
.toast-leave-active {
  transition: opacity .2s ease, transform .2s ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

@media (max-width: 480px) {
  .app-toast {
    padding: 11px 16px;
    font-size: .85rem;
  }

  .app-toast.is-error {
    padding: 6px 6px 6px 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .toast-enter-active,
  .toast-leave-active {
    transition: opacity .2s ease;
  }

  .toast-enter-from,
  .toast-leave-to {
    transform: none;
  }
}
</style>
