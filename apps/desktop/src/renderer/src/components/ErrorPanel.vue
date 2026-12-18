<script setup lang="ts">
import { MSG, msg } from '@qizuo/plugin-sdk'
import { NButton, NIcon, WarningOutline } from '@qizuo/ui'

withDefaults(defineProps<{ message?: string }>(), { message: '' })
const emit = defineEmits<{ retry: []; reset: [] }>()
</script>

<template>
  <div class="error-panel" role="alert">
    <n-icon :size="30" :component="WarningOutline" class="error-panel__icon" />
    <h3 class="error-panel__title">{{ MSG.TOOL_ERROR_TITLE }}</h3>
    <p class="error-panel__sub">{{ MSG.TOOL_ERROR_SUB }}</p>
    <p v-if="message" class="error-panel__detail">
      {{ msg('TOOL_LOAD_FAILED', { reason: message }) }}
    </p>
    <div class="error-panel__actions">
      <n-button type="primary" @click="emit('retry')">{{ MSG.TOOL_RETRY }}</n-button>
      <n-button @click="emit('reset')">{{ MSG.TOOL_RESET }}</n-button>
    </div>
  </div>
</template>

<style scoped>
.error-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--qz-s2);
  padding: var(--qz-s6) var(--qz-s4);
  text-align: center;
  background: var(--qz-surface);
  border: 1px dashed var(--qz-danger);
  border-radius: var(--qz-r-md);
}

.error-panel__icon {
  color: var(--qz-warning);
}

.error-panel__title {
  font-size: var(--qz-fs-lg);
  color: var(--qz-text);
}

.error-panel__sub {
  font-size: var(--qz-fs-md);
  color: var(--qz-text-2);
}

.error-panel__detail {
  max-width: 520px;
  font-size: var(--qz-fs-sm);
  color: var(--qz-danger);
  word-break: break-word;
}

.error-panel__actions {
  display: flex;
  gap: var(--qz-s2);
  margin-top: var(--qz-s2);
}
</style>
