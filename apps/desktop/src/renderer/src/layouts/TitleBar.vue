<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import {
  CloseOutline,
  CopyOutline,
  CubeOutline,
  NButton,
  NIcon,
  RemoveOutline,
  SquareOutline
} from '@qizuo/ui'
import { windowApi } from '@/services/api'
import { isMac } from '@/services/platform'
import { usePluginsStore } from '@/stores/plugins'
import { useUiStore } from '@/stores/ui'

const route = useRoute()
const ui = useUiStore()
const pluginsStore = usePluginsStore()

/** macOS 保留系统交通灯（hiddenInset）；Windows/Linux 为无边框窗口，自绘按钮 */
const isMacOs = isMac()
const maximized = ref(false)
let offMaximized: (() => void) | null = null

const title = computed(() => {
  if (ui.standalone) {
    const raw = route.params.id
    const id = Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '')
    return pluginsStore.byId(id)?.manifest.name ?? 'Qizuo 工具箱'
  }
  return 'Qizuo 工具箱'
})

async function minimize(): Promise<void> {
  try {
    await windowApi.minimize()
  } catch {
    // 忽略：窗口可能已关闭
  }
}

async function toggleMaximize(): Promise<void> {
  try {
    const res = await windowApi.toggleMaximize()
    maximized.value = res.maximized
  } catch {
    // 忽略
  }
}

async function closeWindow(): Promise<void> {
  try {
    await windowApi.close()
  } catch {
    // 忽略
  }
}

function onDblClick(): void {
  if (isMacOs) return
  void toggleMaximize()
}

onMounted(async () => {
  if (isMacOs) return
  try {
    maximized.value = (await windowApi.state()).maximized
  } catch {
    // 忽略
  }
  offMaximized = windowApi.onMaximizedChanged((value) => {
    maximized.value = value
  })
})

onBeforeUnmount(() => {
  offMaximized?.()
  offMaximized = null
})
</script>

<template>
  <header class="titlebar" :class="{ 'is-mac': isMacOs }">
    <div class="titlebar__drag" @dblclick="onDblClick">
      <span class="titlebar__logo" aria-hidden="true">
        <n-icon :size="15" :component="CubeOutline" />
      </span>
      <span class="titlebar__title">{{ title }}</span>
    </div>

    <div v-if="!isMacOs" class="titlebar__controls" @dblclick.stop>
      <n-button
        class="titlebar__btn"
        quaternary
        :focusable="false"
        aria-label="最小化"
        title="最小化"
        @click="minimize"
      >
        <template #icon>
          <n-icon :size="16" :component="RemoveOutline" />
        </template>
      </n-button>
      <n-button
        class="titlebar__btn"
        quaternary
        :focusable="false"
        :aria-label="maximized ? '还原' : '最大化'"
        :title="maximized ? '还原' : '最大化'"
        @click="toggleMaximize"
      >
        <template #icon>
          <n-icon :size="14" :component="maximized ? CopyOutline : SquareOutline" />
        </template>
      </n-button>
      <n-button
        class="titlebar__btn titlebar__btn--close"
        quaternary
        :focusable="false"
        aria-label="关闭"
        title="关闭"
        @click="closeWindow"
      >
        <template #icon>
          <n-icon :size="16" :component="CloseOutline" />
        </template>
      </n-button>
    </div>
  </header>
</template>

<style scoped>
.titlebar {
  flex: none;
  display: flex;
  align-items: stretch;
  height: var(--qz-titlebar-h);
  background: var(--qz-surface-2);
  border-bottom: 1px solid var(--qz-border);
  user-select: none;
  -webkit-user-select: none;
}

.titlebar__drag {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px 0 14px;
  -webkit-app-region: drag;
}

.titlebar.is-mac .titlebar__drag {
  padding-left: 80px;
}

.titlebar__logo {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  background: var(--qz-primary);
  color: var(--qz-primary-text);
}

.titlebar__title {
  font-size: var(--qz-fs-sm);
  font-weight: 600;
  color: var(--qz-text-2);
  letter-spacing: 0.01em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.titlebar__controls {
  display: flex;
  align-items: stretch;
  flex: none;
  -webkit-app-region: no-drag;
}

/* 覆盖 Naive NButton 的默认尺寸/圆角，做成 Windows 标题栏的通栏按钮 */
.titlebar__btn.n-button {
  width: 46px;
  height: 100%;
  min-height: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--qz-text-2);
  font-size: inherit;
}

.titlebar__btn.n-button:hover {
  background: var(--qz-titlebar-hover);
  color: var(--qz-text);
}

.titlebar__btn.n-button:active {
  background: var(--qz-titlebar-active);
}

.titlebar__btn.n-button :deep(.n-button__content) {
  margin: 0;
}

.titlebar__btn--close.n-button:hover {
  background: var(--qz-titlebar-close-hover);
  color: var(--qz-primary-text);
}

.titlebar__btn--close.n-button:active {
  background: var(--qz-titlebar-close-active);
  color: var(--qz-primary-text);
}
</style>
