<script setup lang="ts">
import { Box } from 'lucide-vue-next'
</script>

<template>
  <span class="brand"><span class="brand-symbol"><Box :size="22" /></span>Edu-3D-Lab</span>
</template>

<style scoped>
.brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--ink);
  font-size: 20px;
  font-weight: 720;
  letter-spacing: -0.65px;
  white-space: nowrap;
}
.brand-symbol {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  background: var(--action);
  color: white;
  border-radius: 10px;
}
</style>
