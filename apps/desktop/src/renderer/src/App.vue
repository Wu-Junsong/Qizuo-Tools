<script setup lang="ts">
import { onMounted, ref, computed } from 'vue'
import { RouterView, useRouter, useRoute } from 'vue-router'
import type { PendingIntent } from '@qizuo/plugin-sdk'
import { NSpin } from '@qizuo/ui'
import QzUiProvider from '@qizuo/ui/provider'
import PluginDetailPanel from '@/components/PluginDetailPanel.vue'
import { flushNotices } from '@/composables/useNotices'
import { useShortcut } from '@/composables/useShortcut'
import { useSound } from '@/composables/useSound'
import { isUiDark, useTheme } from '@/composables/useTheme'
import AppLayout from '@/layouts/AppLayout.vue'
import TitleBar from '@/layouts/TitleBar.vue'
import { NAV_WHITELIST } from '@/router'
import CommandPalette from '@/search/CommandPalette.vue'
import { api } from '@/services/api'
import { useAppStore } from '@/stores/app'
import { usePluginsStore } from '@/stores/plugins'
import { useSettingsStore } from '@/stores/settings'
import { useToastStore } from '@/stores/toast'
import { useUiStore } from '@/stores/ui'
import { useUsageStore } from '@/stores/usage'

const router = useRouter()
const route = useRoute()
const appStore = useAppStore()
const settingsStore = useSettingsStore()
const usageStore = useUsageStore()
const pluginsStore = usePluginsStore()
const ui = useUiStore()
const toast = useToastStore()

const ready = ref(false)

/**
 * 截图覆盖层窗口：独立全屏路由，不走主布局与常规初始化。
 * 用 location.hash 同步判断——useRoute 在路由就绪前返回 '/'，
 * 等它就绪再判断会误跑完整初始化（selfState 等会被覆盖层守卫拒绝）。
 */
const overlayWindow = window.location.hash.includes('#/overlay/')
const isOverlay = computed(() => overlayWindow || route.path.startsWith('/overlay/'))

// 必须在 setup 阶段同步调用（内部注册快捷键/声音/主题订阅）
useTheme()
useSound()
useShortcut()

function applyIntent(intent: PendingIntent | null): void {
  if (!intent) return
  if (intent.type === 'openSearch') {
    ui.openSearch()
  } else if (NAV_WHITELIST.includes(intent.to)) {
    void router.push(intent.to)
  }
}

async function init(): Promise<void> {
  // 覆盖层窗口只做截图框选，不加载任何全局状态
  if (overlayWindow) {
    ready.value = true
    return
  }
  const events = api.events()
  events.settingsChanged((next) => settingsStore.apply(next))
  events.pluginsChanged((list) => pluginsStore.apply(list))
  // 收藏/最近使用是跨窗口共享状态：独立工具窗口点收藏后，主窗口靠这条广播同步
  events.usageChanged((next) => usageStore.apply(next))
  events.navigate((payload) => {
    if (NAV_WHITELIST.includes(payload.to)) void router.push(payload.to)
  })
  events.searchOpen(() => ui.openSearch())
  events.toast((payload) => toast.push(payload.message, payload.kind ?? 'info'))

  try {
    // 先判断自身窗口形态：独立工具窗口只走受限通道，不展示全局一次性提示
    let standalone = false
    try {
      const state = await api.window.selfState()
      standalone = state.mode === 'window'
    } catch {
      standalone = false
    }
    ui.standalone = standalone

    await appStore.init()
    await settingsStore.init()
    await usageStore.init()
    await pluginsStore.init()

    if (!standalone) {
      const readyResult = await api.app.rendererReady()
      applyIntent(readyResult.pendingIntent)
      await flushNotices()
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '应用初始化失败')
  } finally {
    ready.value = true
  }
}

onMounted(() => {
  void init()
})
</script>

<template>
  <QzUiProvider :dark="isUiDark" fill :global-style="!overlayWindow">
    <!-- 覆盖层窗口：无边框全屏，不渲染标题栏与主布局 -->
    <RouterView v-if="isOverlay" />
    <div v-else class="app-frame">
      <TitleBar />
      <AppLayout v-if="ready">
        <RouterView />
      </AppLayout>
      <div v-else class="boot">
        <n-spin size="medium" />
        <p class="boot__text">Qizuo 工具箱正在启动…</p>
      </div>
    </div>

    <CommandPalette v-if="!ui.standalone && !isOverlay" />
    <PluginDetailPanel
      v-if="ui.detailPluginId && !isOverlay"
      :plugin-id="ui.detailPluginId"
      @close="ui.closeDetail()"
    />
  </QzUiProvider>
</template>

<style scoped>
.app-frame {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.boot {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--qz-s3);
  background: var(--qz-bg);
}

.boot__text {
  color: var(--qz-text-2);
  font-size: var(--qz-fs-md);
}
</style>
