<script setup lang="ts">
import { computed } from 'vue'
import { MSG, type PluginDescriptor } from '@qizuo/plugin-sdk'
import { NButton, NEmpty } from '@qizuo/ui'
import ToolGrid from '@/components/ToolGrid.vue'
import { useOpenTool } from '@/composables/useOpenTool'
import { confirmModal } from '@/services/confirm'
import { usePluginsStore } from '@/stores/plugins'
import { useUsageStore } from '@/stores/usage'

const pluginsStore = usePluginsStore()
const usageStore = useUsageStore()
const openTool = useOpenTool()

const tools = computed(() =>
  usageStore.recent
    .map((item) => pluginsStore.byId(item.id))
    .filter((p): p is PluginDescriptor => Boolean(p && p.enabled && p.platformSupported))
)

async function toggleFavorite(id: string): Promise<void> {
  try {
    await usageStore.toggleFavorite(id)
  } catch {
    // api 已 Toast
  }
}

async function clearRecent(): Promise<void> {
  const ok = await confirmModal({
    title: '清空最近使用',
    message: MSG.RECENT_CLEAR_CONFIRM,
    confirmText: '清空',
    danger: true
  })
  if (!ok) return
  try {
    await usageStore.clearRecent()
  } catch {
    // api 已 Toast
  }
}
</script>

<template>
  <section class="list-view">
    <header class="list-view__head">
      <div>
        <h1 class="list-view__title">最近使用</h1>
        <p class="list-view__sub">最多保留最近 8 个打开过的工具</p>
      </div>
      <n-button v-if="tools.length > 0" size="small" @click="clearRecent">清空最近</n-button>
    </header>
    <ToolGrid
      v-if="tools.length > 0"
      :tools="tools"
      :favorites="usageStore.favorites"
      @open="openTool"
      @toggle-favorite="toggleFavorite"
    />
    <n-empty v-else description="暂无最近使用记录">
      <template #extra>
        <p class="qz-hint">打开任意工具后会出现在这里</p>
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

.list-view__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--qz-s3);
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
