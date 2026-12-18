<script setup lang="ts">
import { computed } from 'vue'
import type { PluginDescriptor } from '@qizuo/plugin-sdk'
import { NEmpty } from '@qizuo/ui'
import ToolGrid from '@/components/ToolGrid.vue'
import { useOpenTool } from '@/composables/useOpenTool'
import { usePluginsStore } from '@/stores/plugins'
import { useUsageStore } from '@/stores/usage'

const pluginsStore = usePluginsStore()
const usageStore = useUsageStore()
const openTool = useOpenTool()

const tools = computed(() =>
  usageStore.favorites
    .map((id) => pluginsStore.byId(id))
    .filter((p): p is PluginDescriptor => Boolean(p && p.enabled && p.platformSupported))
)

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
      <h1 class="list-view__title">收藏</h1>
      <p class="list-view__sub">星标过的工具会排在前面</p>
    </header>
    <ToolGrid
      v-if="tools.length > 0"
      :tools="tools"
      :favorites="usageStore.favorites"
      @open="openTool"
      @toggle-favorite="toggleFavorite"
    />
    <n-empty v-else description="还没有收藏的工具">
      <template #extra>
        <p class="qz-hint">点击工具卡片右上角的星标即可收藏</p>
      </template>
    </n-empty>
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
