<script setup lang="ts">
import { computed } from 'vue'
import { CATEGORY_LABELS, isToolCategory, type PluginDescriptor } from '@qizuo/plugin-sdk'
import { NEmpty } from '@qizuo/ui'
import ToolGrid from '@/components/ToolGrid.vue'
import { useOpenTool } from '@/composables/useOpenTool'
import { usePluginsStore } from '@/stores/plugins'
import { useUsageStore } from '@/stores/usage'

const props = defineProps<{ categoryKey: string }>()
const pluginsStore = usePluginsStore()
const usageStore = useUsageStore()
const openTool = useOpenTool()

const categoryKey = computed(() => (isToolCategory(props.categoryKey) ? props.categoryKey : null))
const title = computed(() => (categoryKey.value ? CATEGORY_LABELS[categoryKey.value] : '未知分类'))
const tools = computed<PluginDescriptor[]>(() => {
  const key = categoryKey.value
  if (!key) return []
  return pluginsStore.list.filter(
    (p) => p.enabled && p.platformSupported && p.manifest.category === key
  )
})

async function toggleFavorite(id: string): Promise<void> {
  try {
    await usageStore.toggleFavorite(id)
  } catch {
    // api 已 Toast
  }
}
</script>

<template>
  <section class="list-view">
    <header>
      <h1 class="list-view__title">{{ title }}</h1>
      <p class="list-view__sub">该分类下的已启用工具</p>
    </header>
    <ToolGrid
      v-if="tools.length > 0"
      :tools="tools"
      :favorites="usageStore.favorites"
      @open="openTool"
      @toggle-favorite="toggleFavorite"
    />
    <n-empty v-else description="该分类下暂无可用工具" />
  </section>
</template>

<style scoped>
.list-view {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s5);
}

.list-view__title {
  font-size: var(--qz-fs-2xl);
  font-weight: 700;
}

.list-view__sub {
  margin-top: 4px;
  color: var(--qz-text-2);
  font-size: var(--qz-fs-md);
}
</style>
