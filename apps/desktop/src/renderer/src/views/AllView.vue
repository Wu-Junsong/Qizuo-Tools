<script setup lang="ts">
import { computed, ref } from 'vue'
import { MSG, type PluginDescriptor } from '@qizuo/plugin-sdk'
import { NButton, NEmpty, NIcon, NInput, NTag, SearchOutline } from '@qizuo/ui'
import ToolGrid from '@/components/ToolGrid.vue'
import { useOpenTool } from '@/composables/useOpenTool'
import { formatShortcut } from '@/services/platform'
import { searchTools, sortTools } from '@/services/search'
import { usePluginsStore } from '@/stores/plugins'
import { useSettingsStore } from '@/stores/settings'
import { useUsageStore } from '@/stores/usage'

const pluginsStore = usePluginsStore()
const usageStore = useUsageStore()
const settingsStore = useSettingsStore()
const openTool = useOpenTool()

const query = ref('')
const searching = computed(() => query.value.trim().length > 0)
const sortedTools = computed(() => sortTools(pluginsStore.list, usageStore.state))
const searchResults = computed(() => searchTools(pluginsStore.list, query.value))
const displayTools = computed(() => (searching.value ? searchResults.value : sortedTools.value))
const recentTools = computed(() =>
  usageStore.recent
    .map((item) => pluginsStore.byId(item.id))
    .filter((p): p is PluginDescriptor => Boolean(p && p.enabled && p.platformSupported))
    .slice(0, 6)
)
const shortcutLabel = computed(() =>
  formatShortcut(settingsStore.settings?.shortcuts.openSearch ?? 'CommandOrControl+K')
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
  <section class="home-view">
    <header class="home-view__head">
      <div>
        <h1 class="home-view__title">全部工具</h1>
        <p class="home-view__sub">按名称、别名或描述搜索；所有数据只保存在本机</p>
      </div>
    </header>

    <div class="home-view__search">
      <n-input
        v-model:value="query"
        size="large"
        clearable
        placeholder="搜索工具…"
        aria-label="搜索工具"
      >
        <template #prefix>
          <n-icon :size="16" :component="SearchOutline" />
        </template>
        <template #suffix>
          <n-tag class="home-view__kbd" size="small" :bordered="false">{{ shortcutLabel }}</n-tag>
        </template>
      </n-input>
    </div>

    <template v-if="searching">
      <div v-if="displayTools.length > 0" class="home-section">
        <div class="home-section__head">
          <h2 class="home-section__title">搜索结果（{{ displayTools.length }}）</h2>
        </div>
        <ToolGrid
          :tools="displayTools"
          :favorites="usageStore.favorites"
          @open="openTool"
          @toggle-favorite="toggleFavorite"
        />
      </div>
      <n-empty v-else :description="MSG.SEARCH_EMPTY">
        <template #extra>
          <n-button size="small" @click="query = ''">{{ MSG.SEARCH_CLEAR }}</n-button>
        </template>
      </n-empty>
    </template>

    <template v-else>
      <div v-if="recentTools.length > 0" class="home-section">
        <div class="home-section__head">
          <h2 class="home-section__title">最近使用</h2>
          <RouterLink to="/recent" class="home-section__more">查看全部</RouterLink>
        </div>
        <ToolGrid
          :tools="recentTools"
          :favorites="usageStore.favorites"
          @open="openTool"
          @toggle-favorite="toggleFavorite"
        />
      </div>

      <div class="home-section">
        <div class="home-section__head">
          <h2 class="home-section__title">全部工具（{{ displayTools.length }}）</h2>
        </div>
        <ToolGrid
          v-if="displayTools.length > 0"
          :tools="displayTools"
          :favorites="usageStore.favorites"
          @open="openTool"
          @toggle-favorite="toggleFavorite"
        />
        <n-empty
          v-else
          description="还没有可用的工具"
        >
          <template #extra>
            <p class="qz-hint">到「工具管理」启用内置工具，或导入本地插件</p>
            <n-button type="primary" @click="$router.push('/manager')">去工具管理</n-button>
          </template>
        </n-empty>
      </div>
    </template>
  </section>
</template>

<style scoped>
.home-view {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s5);
}

.home-view__title {
  font-size: var(--qz-fs-2xl);
  font-weight: 700;
  letter-spacing: -0.01em;
}

.home-view__sub {
  margin-top: 4px;
  color: var(--qz-text-2);
  font-size: var(--qz-fs-md);
}

.home-view__search {
  width: 100%;
  max-width: 560px;
  margin: 0 auto;
}

/* 胶囊造型：圆角、悬停微升、聚焦光晕 */
.home-view__search :deep(.n-input) {
  border-radius: 999px;
  transition: box-shadow 0.2s ease;
}

.home-view__search :deep(.n-input:hover) {
  box-shadow: 0 2px 10px rgb(0 100 255 / 8%);
}

.home-view__search :deep(.n-input.n-input--focus) {
  box-shadow: 0 4px 18px rgb(0 100 255 / 14%);
}

.home-view__kbd {
  font-family: var(--qz-mono);
  color: var(--qz-text-2);
  white-space: nowrap;
  border-radius: 999px;
}

.home-section {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.home-section__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.home-section__title {
  font-size: var(--qz-fs-lg);
  font-weight: 600;
  color: var(--qz-text);
}

.home-section__more {
  font-size: var(--qz-fs-sm);
}
</style>
