<template>
  <router-view />
  <AppToast />
  <ConfirmDialog />
</template>

<script setup>
import AppToast from 'components/AppToast.vue'
import ConfirmDialog from 'components/ConfirmDialog.vue'
import { useWatermark } from 'src/composables/useWatermark'

useWatermark()
</script>
