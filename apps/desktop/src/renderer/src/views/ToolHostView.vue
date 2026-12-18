<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue'
import { useRouter } from 'vue-router'
import { MSG, msg } from '@qizuo/plugin-sdk'
import {
  ChevronBackOutline,
  NButton,
  NEmpty,
  NIcon,
  Star,
  StarOutline
} from '@qizuo/ui'
import ErrorPanel from '@/components/ErrorPanel.vue'
import ToolHeaderMenu from '@/components/ToolHeaderMenu.vue'
import { MAX_ALIVE_TOOLS } from '@/composables/useToolRunner'
import { appApi } from '@/services/api'
import { confirmModal } from '@/services/confirm'
import PluginIcon from '@/components/PluginIcon.vue'
import { usePluginsStore } from '@/stores/plugins'
import { useSettingsStore } from '@/stores/settings'
import { useToastStore } from '@/stores/toast'
import { useToolRunnerStore } from '@/stores/toolRunner'
import { useUiStore } from '@/stores/ui'
import { useUsageStore } from '@/stores/usage'

const props = defineProps<{ id: string }>()

const router = useRouter()
const pluginsStore = usePluginsStore()
const usageStore = useUsageStore()
const settingsStore = useSettingsStore()
const uiStore = useUiStore()
const toast = useToastStore()
const runner = useToolRunnerStore()

const descriptor = computed(() => pluginsStore.byId(props.id))
const manifest = computed(() => descriptor.value?.manifest ?? null)
const favorite = computed(() => usageStore.favoriteSet.has(props.id))
const usable = computed(
  () => Boolean(descriptor.value && descriptor.value.enabled && descriptor.value.platformSupported)
)

runner.setFailureHandler((pluginId) => {
  if (pluginId === props.id) {
    void usageStore.rollback(pluginId).catch(() => undefined)
  }
})

async function loadCurrent(): Promise<void> {
  if (!usable.value) {
    await runner.evict(props.id)
    return
  }
  try {
    await usageStore.record(props.id)
  } catch {
    // 记录最近使用失败不阻塞打开
  }
  runner.open(props.id)
  // 独立工具窗口不允许 settings:patch；最近工具由 main 在打开窗口时记录
  if (!uiStore.standalone) {
    try {
      await settingsStore.patch({ lastToolId: props.id })
    } catch {
      // 忽略
    }
  }
}

watch(
  () => props.id,
  () => {
    errorReset()
    void loadCurrent()
  },
  { immediate: true }
)

// 独立窗口标题 = 工具名（Windows 原生标题栏跟随 document.title）
watch(
  () => manifest.value?.name,
  (name) => {
    if (uiStore.standalone && name) document.title = `${name} - Qizuo 工具箱`
  },
  { immediate: true }
)

watch(
  () => [
    descriptor.value?.enabled,
    descriptor.value?.platformSupported,
    descriptor.value?.manifest.version,
    descriptor.value?.updatedAt
  ],
  (next, prev) => {
    if (!usable.value) {
      void runner.evict(props.id)
      return
    }
    // 本地插件被覆盖更新（版本或更新时间变化）后，重启当前工具以加载新代码
    if (prev && (next[2] !== prev[2] || next[3] !== prev[3])) {
      void runner.restart(props.id)
    }
  }
)

function errorReset(): void {
  runner.error = null
}

async function toggleFavorite(): Promise<void> {
  try {
    await usageStore.toggleFavorite(props.id)
  } catch {
    // api 已 Toast
  }
}

async function retryTool(): Promise<void> {
  await runner.restart(props.id)
}

async function resetTool(): Promise<void> {
  await runner.restart(props.id)
  toast.info(MSG.TOOL_RESET_DONE)
}

async function clearToolData(): Promise<void> {
  if (!manifest.value) return
  const ok = await confirmModal({
    title: '清空此工具数据',
    message: msg('TOOL_CLEAR_DATA_CONFIRM', { tool: manifest.value.name }),
    confirmText: '清空',
    danger: true
  })
  if (!ok) return
  try {
    await appApi.resetToolData(props.id)
    await runner.restart(props.id)
    toast.success('已清空该工具的数据')
  } catch {
    // api 已 Toast
  }
}

function goBack(): void {
  if (uiStore.standalone) {
    window.close()
    return
  }
  void router.push('/')
}

onBeforeUnmount(() => {
  runner.setFailureHandler(null)
})
</script>

<template>
  <section class="tool-host">
    <template v-if="descriptor && manifest">
      <header class="tool-host__head">
        <n-button
          v-if="!uiStore.standalone"
          class="tool-host__icon-btn no-drag"
          quaternary
          circle
          aria-label="返回"
          @click="goBack"
        >
          <template #icon>
            <n-icon :size="20" :component="ChevronBackOutline" />
          </template>
        </n-button>
        <span class="tool-host__icon" aria-hidden="true">
          <PluginIcon :manifest="manifest" :kind="descriptor.kind" :size="24" />
        </span>
        <div class="tool-host__titles">
          <h1 class="tool-host__name">
            {{ manifest.name }}
            <span class="tool-host__version">v{{ manifest.version }}</span>
          </h1>
          <p class="tool-host__desc">{{ manifest.description }}</p>
        </div>
        <n-button
          class="tool-host__star no-drag"
          quaternary
          circle
          :aria-pressed="favorite"
          :aria-label="favorite ? '取消收藏' : '收藏'"
          @click="toggleFavorite"
        >
          <template #icon>
            <n-icon
              :size="18"
              :component="favorite ? Star : StarOutline"
              :class="{ 'is-favorite': favorite }"
            />
          </template>
        </n-button>
        <ToolHeaderMenu
          :manifest="manifest"
          @info="uiStore.openDetail(manifest.id)"
          @reset="resetTool"
          @clear-data="clearToolData"
        />
      </header>

      <div class="tool-host__content" :class="{ 'tool-host__content--fill': manifest.layout === 'fill' }">
        <n-empty
          v-if="!usable"
          description="该工具当前不可用"
        >
          <template #extra>
            <p class="qz-hint">可能已停用或当前平台不支持，可在「工具管理」中启用</p>
            <n-button type="primary" @click="router.push('/manager')">去工具管理</n-button>
          </template>
        </n-empty>
        <ErrorPanel
          v-else-if="runner.error"
          :message="runner.error"
          @retry="retryTool"
          @reset="resetTool"
        />
        <KeepAlive v-else :include="runner.aliveNames" :max="MAX_ALIVE_TOOLS">
          <component :is="runner.current.component" v-if="runner.current" :key="runner.current.name" />
        </KeepAlive>
      </div>

      <footer v-if="usable" class="tool-host__foot">
        <n-button text size="small" @click="resetTool">
          {{ manifest.resetLabel ?? MSG.TOOL_RESET }}
        </n-button>
      </footer>
    </template>

    <n-empty v-else description="未找到该工具">
      <template #extra>
        <p class="qz-hint">它可能已被移除或 ID 不正确</p>
        <n-button type="primary" @click="router.push('/')">返回全部工具</n-button>
      </template>
    </n-empty>
  </section>
</template>

<style scoped>
.tool-host {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s4);
  /*
   * height: 100% 而不是 min-height —— 让「内容区」拿到一个确定的高度，
   * 插件内部才能用百分比把自己撑满窗口（min-height 下百分比无法解析）。
   * 内容超出时容器会溢出，由 .app-content 统一滚动，不会被压扁。
   */
  height: 100%;
}

.tool-host__head {
  display: flex;
  align-items: center;
  gap: var(--qz-s3);
  padding-bottom: var(--qz-s4);
  border-bottom: 1px solid var(--qz-border);
}

.tool-host__star .is-favorite {
  color: var(--qz-warning);
}

.tool-host__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  flex: none;
  border-radius: var(--qz-r-sm);
  background: var(--qz-primary-weak);
  color: var(--qz-primary);
}

.tool-host__titles {
  flex: 1;
  min-width: 0;
}

.tool-host__name {
  font-size: var(--qz-fs-xl);
  font-weight: 700;
  display: flex;
  align-items: baseline;
  gap: var(--qz-s2);
}

.tool-host__version {
  font-size: var(--qz-fs-xs);
  font-weight: 400;
  color: var(--qz-text-3);
}

.tool-host__desc {
  margin-top: 2px;
  font-size: var(--qz-fs-md);
  color: var(--qz-text-2);
}

.tool-host__content {
  /*
   * flex: 1 1 auto + 不设 min-height —— 保持 flex item 默认的 min-height:auto，
   * 内容短时自动撑满剩余空间，内容长时不会被压缩（超出的部分由页面滚动）。
   */
  flex: 1 1 auto;
}

/*
 * layout: 'fill' —— 内容区锁定为可用高度，滚动交给插件内部管理
 * （例如 Markdown 预览的大纲栏与正文栏各自独立滚动）。
 */
.tool-host__content--fill {
  min-height: 0;
  overflow: hidden;
}

.tool-host__foot {
  display: flex;
  justify-content: flex-end;
  padding-top: var(--qz-s2);
  border-top: 1px solid var(--qz-border);
}
</style>
