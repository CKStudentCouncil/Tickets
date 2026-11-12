<template>
  <router-view />
  <AppToast />
</template>

<script setup>
import AppToast from 'components/AppToast.vue'
import { useWatermark } from 'src/composables/useWatermark'

useWatermark()
</script>
