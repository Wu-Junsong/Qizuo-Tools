<script setup lang="ts">
import { computed } from 'vue'
import type { PluginDescriptor } from '@qizuo/plugin-sdk'
import ToolCard from './ToolCard.vue'

const props = defineProps<{ tools: PluginDescriptor[]; favorites: string[] }>()
const emit = defineEmits<{ open: [id: string]; 'toggle-favorite': [id: string] }>()

const favoriteSet = computed(() => new Set(props.favorites))
</script>

<template>
  <div class="qz-tool-grid">
    <ToolCard
      v-for="tool in tools"
      :key="tool.manifest.id"
      :descriptor="tool"
      :favorite="favoriteSet.has(tool.manifest.id)"
      @open="emit('open', tool.manifest.id)"
      @toggle-favorite="emit('toggle-favorite', tool.manifest.id)"
    />
  </div>
</template>

<style scoped>
.qz-tool-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: var(--qz-s3);
}
</style>
