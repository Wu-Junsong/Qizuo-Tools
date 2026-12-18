<script setup lang="ts">
import { computed } from 'vue'
import { CATEGORY_LABELS, type PluginDescriptor } from '@qizuo/plugin-sdk'
import { NButton, NIcon, Star, StarOutline } from '@qizuo/ui'
import PluginIcon from '@/components/PluginIcon.vue'

const props = defineProps<{ descriptor: PluginDescriptor; favorite: boolean }>()
const emit = defineEmits<{ open: []; 'toggle-favorite': [] }>()

const manifest = computed(() => props.descriptor.manifest)
</script>

<template>
  <div
    class="qz-tool-card"
    role="button"
    tabindex="0"
    :aria-label="`打开 ${manifest.name}`"
    @click="emit('open')"
    @keydown.enter.prevent="emit('open')"
    @keydown.space.prevent="emit('open')"
  >
    <div class="qz-tool-card__top">
      <span class="qz-tool-card__icon" aria-hidden="true">
        <PluginIcon :manifest="manifest" :kind="descriptor.kind" :size="22" />
      </span>
      <n-button
        class="qz-tool-card__star no-drag"
        quaternary
        circle
        size="small"
        :aria-label="favorite ? '取消收藏' : '收藏'"
        :aria-pressed="favorite"
        @click.stop="emit('toggle-favorite')"
      >
        <template #icon>
          <n-icon
            :size="17"
            :component="favorite ? Star : StarOutline"
            :class="{ 'is-favorite': favorite }"
          />
        </template>
      </n-button>
    </div>
    <div class="qz-tool-card__name">{{ manifest.name }}</div>
    <div class="qz-tool-card__desc">{{ manifest.description }}</div>
    <div class="qz-tool-card__meta">
      <span class="qz-tool-card__category">{{ CATEGORY_LABELS[manifest.category] }}</span>
      <span v-if="!descriptor.enabled" class="qz-tool-card__disabled">已停用</span>
    </div>
  </div>
</template>

<style scoped>
.qz-tool-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: var(--qz-s4);
  background: var(--qz-surface);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  cursor: pointer;
  transition: transform 0.15s, box-shadow 0.15s, border-color 0.15s;
  outline: none;
}

.qz-tool-card:hover,
.qz-tool-card:focus-visible {
  transform: translateY(-1px);
  border-color: var(--qz-border-strong);
  box-shadow: var(--qz-shadow);
}

.qz-tool-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 2px;
}

.qz-tool-card__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: var(--qz-r-sm);
  background: var(--qz-primary-weak);
  color: var(--qz-primary);
}

.qz-tool-card__star {
  color: var(--qz-text-3);
}

.qz-tool-card__star .is-favorite {
  color: var(--qz-warning);
}

.qz-tool-card__name {
  font-size: var(--qz-fs-lg);
  font-weight: 600;
  color: var(--qz-text);
}

.qz-tool-card__desc {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
  line-height: 1.5;
  min-height: 18px;
}

.qz-tool-card__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: var(--qz-s1);
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
}

.qz-tool-card__disabled {
  color: var(--qz-warning);
}
</style>
