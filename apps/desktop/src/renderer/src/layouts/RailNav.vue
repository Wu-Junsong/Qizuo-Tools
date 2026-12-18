<script setup lang="ts">
import { computed, type Component } from 'vue'
import { useRoute } from 'vue-router'
import { CATEGORY_LABELS, TOOL_CATEGORIES, type ToolCategory } from '@qizuo/plugin-sdk'
import {
  AppsOutline,
  CodeSlashOutline,
  CubeOutline,
  DocumentTextOutline,
  ExtensionPuzzleOutline,
  HardwareChipOutline,
  ImagesOutline,
  NIcon,
  SettingsOutline,
  StarOutline,
  TimeOutline
} from '@qizuo/ui'
import { countByCategory } from '@/services/search'
import { usePluginsStore } from '@/stores/plugins'

const route = useRoute()
const pluginsStore = usePluginsStore()

const CATEGORY_ICONS: Record<ToolCategory, Component> = {
  dev: CodeSlashOutline,
  text: DocumentTextOutline,
  media: ImagesOutline,
  system: HardwareChipOutline,
  other: ExtensionPuzzleOutline
}

const counts = computed(() => countByCategory(pluginsStore.list))
const categories = computed(() =>
  TOOL_CATEGORIES.filter((key) => (counts.value[key] ?? 0) > 0).map((key) => ({
    key,
    label: CATEGORY_LABELS[key],
    short: CATEGORY_LABELS[key].slice(0, 2),
    icon: CATEGORY_ICONS[key]
  }))
)

function isActive(path: string): boolean {
  return route.path === path
}
</script>

<template>
  <nav class="rail" aria-label="主导航">
    <div class="rail__group">
      <RouterLink to="/" class="rail__item" :class="{ 'is-active': isActive('/') }" title="全部">
        <n-icon :size="20"><apps-outline /></n-icon>
        <span class="rail__label">全部</span>
      </RouterLink>
      <RouterLink
        to="/favorites"
        class="rail__item"
        :class="{ 'is-active': isActive('/favorites') }"
        title="收藏"
      >
        <n-icon :size="20"><star-outline /></n-icon>
        <span class="rail__label">收藏</span>
      </RouterLink>
      <RouterLink
        to="/recent"
        class="rail__item"
        :class="{ 'is-active': isActive('/recent') }"
        title="最近使用"
      >
        <n-icon :size="20"><time-outline /></n-icon>
        <span class="rail__label">最近</span>
      </RouterLink>

      <div v-if="categories.length > 0" class="rail__divider" aria-hidden="true" />

      <RouterLink
        v-for="cat in categories"
        :key="cat.key"
        :to="`/category/${cat.key}`"
        class="rail__item"
        :class="{ 'is-active': isActive(`/category/${cat.key}`) }"
        :title="cat.label"
      >
        <n-icon :size="20" :component="cat.icon" />
        <span class="rail__label">{{ cat.short }}</span>
      </RouterLink>
    </div>

    <div class="rail__group rail__group--bottom">
      <RouterLink
        to="/manager"
        class="rail__item"
        :class="{ 'is-active': route.path.startsWith('/manager') }"
        title="工具管理"
      >
        <n-icon :size="20"><cube-outline /></n-icon>
        <span class="rail__label">管理</span>
      </RouterLink>
      <RouterLink
        to="/settings"
        class="rail__item"
        :class="{ 'is-active': route.path === '/settings' }"
        title="设置"
      >
        <n-icon :size="20"><settings-outline /></n-icon>
        <span class="rail__label">设置</span>
      </RouterLink>
    </div>
  </nav>
</template>

<style scoped>
.rail {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: center;
  width: var(--qz-rail-w);
  height: 100%;
  padding: 12px 6px;
  background: var(--qz-surface-2);
  border-right: 1px solid var(--qz-border);
}

.rail__group {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  width: 100%;
}

.rail__item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 52px;
  height: 52px;
  border-radius: 10px;
  color: var(--qz-text-2);
  font-size: 11px;
  line-height: 1.2;
  -webkit-app-region: no-drag;
  transition: background-color 120ms ease, color 120ms ease;
}

.rail__item:hover {
  background: var(--qz-surface);
  color: var(--qz-text);
}

.rail__item.is-active {
  background: var(--qz-primary-weak);
  color: var(--qz-primary);
  font-weight: 600;
}

.rail__label {
  max-width: 50px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: center;
}

.rail__divider {
  width: 28px;
  height: 1px;
  margin: 8px 0;
  background: var(--qz-border);
}
</style>
