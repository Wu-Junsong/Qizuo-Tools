<script setup lang="ts">
import { useUiStore } from '@/stores/ui'
import RailNav from './RailNav.vue'

const ui = useUiStore()
</script>

<template>
  <div class="app-shell" :class="{ 'is-standalone': ui.standalone }">
    <RailNav v-if="!ui.standalone" />
    <div class="app-main">
      <main class="app-content">
        <slot />
      </main>
    </div>
  </div>
</template>

<style scoped>
.app-shell {
  display: grid;
  grid-template-columns: var(--qz-rail-w) 1fr;
  grid-template-rows: minmax(0, 1fr);
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  background: var(--qz-bg);
}

.app-shell.is-standalone {
  grid-template-columns: 1fr;
}

.app-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
}

.app-content {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: var(--qz-s5) var(--qz-s6) var(--qz-s6);
}

.app-content > :deep(*) {
  max-width: 1200px;
  margin-left: auto;
  margin-right: auto;
}

/*
 * 独立工具窗口：不再限制内容宽度，让插件铺满整个窗口。
 * 主窗口保留 1200px 的阅读宽度上限（首页卡片流需要），独立窗口则按工具自身需求展开。
 */
.app-shell.is-standalone .app-content > :deep(*) {
  max-width: none;
  margin-left: 0;
  margin-right: 0;
}

@media (max-width: 980px) {
  .app-content {
    padding: var(--qz-s4);
  }
}
</style>
