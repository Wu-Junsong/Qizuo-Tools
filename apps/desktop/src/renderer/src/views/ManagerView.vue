<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { CATEGORY_LABELS, MSG, describePlatforms, type PluginDescriptor } from '@qizuo/plugin-sdk'
import {
  CubeOutline,
  InformationCircleOutline,
  NButton,
  NEmpty,
  NIcon,
  NRadioButton,
  NRadioGroup,
  NSwitch,
  NTag
} from '@qizuo/ui'
import { appApi, pluginsApi } from '@/services/api'
import { confirmModal } from '@/services/confirm'
import PluginIcon from '@/components/PluginIcon.vue'
import { usePluginsStore } from '@/stores/plugins'
import { useToastStore } from '@/stores/toast'
import { useUiStore } from '@/stores/ui'

type ManagerTab = 'builtin' | 'local' | 'disabled'

const props = defineProps<{ id?: string }>()
const pluginsStore = usePluginsStore()
const uiStore = useUiStore()
const toast = useToastStore()

const tab = ref<ManagerTab>('builtin')
const importing = ref(false)

const tabs = computed<Array<{ key: ManagerTab; label: string; count: number }>>(() => [
  { key: 'builtin', label: '内置', count: pluginsStore.builtin.length },
  { key: 'local', label: '本地', count: pluginsStore.local.length },
  { key: 'disabled', label: '已停用', count: pluginsStore.disabled.length }
])

const rows = computed<PluginDescriptor[]>(() => {
  if (tab.value === 'builtin') return pluginsStore.builtin
  if (tab.value === 'local') return pluginsStore.local
  return pluginsStore.disabled
})

function onTabChange(value: string): void {
  if (value === 'builtin' || value === 'local' || value === 'disabled') tab.value = value
}

function openDetail(id: string): void {
  uiStore.openDetail(id)
}

async function toggleEnabled(descriptor: PluginDescriptor, value: boolean): Promise<void> {
  try {
    await pluginsStore.setEnabled(descriptor.manifest.id, value)
  } catch {
    // api 已 Toast
  }
}

async function importPlugin(): Promise<void> {
  if (importing.value) return
  const ok = await confirmModal({
    title: '导入本地插件',
    message:
      '本地插件与 Qizuo 工具箱运行在同一渲染进程中，可以读取页面内容并调用受控 API；请仅导入来自可信来源的插件。导入后默认停用，需在详情页确认信任后才能启用。',
    confirmText: '选择插件文件夹'
  })
  if (!ok) return
  importing.value = true
  try {
    const result = await pluginsApi.importPlugin()
    if (!result) return
    await pluginsStore.refresh()
    toast.success(`已导入「${result.descriptor.manifest.name}」，请先在详情页信任后再启用`)
    tab.value = 'local'
  } catch {
    // api 已 Toast
  } finally {
    importing.value = false
  }
}

async function openGuide(): Promise<void> {
  try {
    await appApi.openGuide()
  } catch {
    // api 已 Toast
  }
}

onMounted(() => {
  if (props.id) uiStore.openDetail(props.id)
})

watch(
  () => props.id,
  (id) => {
    if (id) uiStore.openDetail(id)
  }
)
</script>

<template>
  <section class="manager-view">
    <header class="manager-view__head">
      <div>
        <h1 class="manager-view__title">工具管理</h1>
        <p class="manager-view__sub">内置工具与本地插件遵循同一套启停、详情与权限规则</p>
      </div>
      <div class="manager-view__actions">
        <n-button @click="openGuide">插件开发指南</n-button>
        <n-button type="primary" :loading="importing" @click="importPlugin">导入本地插件</n-button>
      </div>
    </header>

    <div class="manager-view__tabs">
      <n-radio-group :value="tab" size="small" @update:value="onTabChange">
        <n-radio-button v-for="item in tabs" :key="item.key" :value="item.key">
          {{ item.label }}（{{ item.count }}）
        </n-radio-button>
      </n-radio-group>
    </div>

    <div v-if="rows.length > 0" class="manager-list">
      <article
        v-for="item in rows"
        :key="item.manifest.id"
        class="manager-row"
        :class="{ 'is-disabled': !item.enabled || !item.platformSupported }"
      >
        <span class="manager-row__icon" aria-hidden="true">
          <PluginIcon :manifest="item.manifest" :kind="item.kind" :size="22" />
        </span>
        <div
          class="manager-row__main"
          role="button"
          tabindex="0"
          @click="openDetail(item.manifest.id)"
          @keydown.enter="openDetail(item.manifest.id)"
        >
          <div class="manager-row__title-line">
            <span class="manager-row__name">{{ item.manifest.name }}</span>
            <n-tag size="small" :bordered="false">v{{ item.manifest.version }}</n-tag>
            <n-tag size="small" :bordered="false" :type="item.kind === 'builtin' ? 'info' : 'warning'">
              {{ item.kind === 'builtin' ? '内置' : '本地' }}
            </n-tag>
            <n-tag v-if="!item.platformSupported" size="small" :bordered="false" type="error">
              仅支持 {{ describePlatforms(item.manifest.platforms).replace(/^仅 /, '') }}
            </n-tag>
            <n-tag v-if="item.kind === 'local' && !item.trusted" size="small" :bordered="false" type="warning">
              未信任
            </n-tag>
            <n-tag v-if="item.missingFiles" size="small" :bordered="false" type="error">
              插件文件缺失
            </n-tag>
            <n-tag v-if="item.manifest.mcp?.enabled" size="small" :bordered="false" type="success">
              支持 MCP
            </n-tag>
          </div>
          <p class="manager-row__desc">
            {{ item.manifest.description }} · {{ CATEGORY_LABELS[item.manifest.category] }}
          </p>
          <p v-if="item.missingFiles" class="qz-hint qz-error-text">
            插件目录或入口文件缺失，请在详情页重新导入或移除
          </p>
          <p v-else-if="item.kind === 'local' && !item.trusted" class="qz-hint">
            请先在详情页勾选“我已了解风险并信任该插件”后才能启用
          </p>
        </div>
        <div class="manager-row__actions">
          <n-button size="small" quaternary @click="openDetail(item.manifest.id)">
            <template #icon>
              <n-icon :size="15" :component="InformationCircleOutline" />
            </template>
            详情
          </n-button>
          <n-switch
            :value="item.enabled"
            :disabled="
              item.missingFiles ||
              !item.platformSupported ||
              (item.kind === 'local' && !item.trusted)
            "
            :aria-label="`启用 ${item.manifest.name}`"
            @update:value="toggleEnabled(item, $event)"
          />
        </div>
      </article>
    </div>

    <n-empty v-else-if="tab === 'local'" description="还没有本地插件">
      <template #extra>
        <p class="qz-hint">导入一个符合规范的插件文件夹即可像内置工具一样使用；可先查看插件开发指南</p>
        <n-button type="primary" @click="openGuide">查看插件开发指南</n-button>
      </template>
    </n-empty>
    <n-empty v-else-if="tab === 'disabled'" description="没有已停用的工具" />
    <n-empty v-else :description="MSG.SEARCH_EMPTY">
      <template #extra>
        <p class="qz-hint">没有可展示的内置工具</p>
      </template>
    </n-empty>

    <footer class="manager-view__foot qz-hint">
      <n-icon :size="14" :component="CubeOutline" />
      停用工具不会删除它的收藏与数据；重新启用后会原样恢复。
    </footer>
  </section>
</template>

<style scoped>
.manager-view {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s4);
}

.manager-view__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--qz-s4);
  flex-wrap: wrap;
}

.manager-view__title {
  font-size: var(--qz-fs-2xl);
  font-weight: 700;
}

.manager-view__sub {
  margin-top: 4px;
  color: var(--qz-text-2);
  font-size: var(--qz-fs-md);
}

.manager-view__actions {
  display: flex;
  gap: var(--qz-s2);
}

.manager-list {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
}

.manager-row {
  display: flex;
  align-items: center;
  gap: var(--qz-s3);
  padding: var(--qz-s3) var(--qz-s4);
  background: var(--qz-surface);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
}

.manager-row.is-disabled .manager-row__icon,
.manager-row.is-disabled .manager-row__name {
  opacity: 0.6;
}

.manager-row__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  flex: none;
  border-radius: var(--qz-r-sm);
  background: var(--qz-primary-weak);
  color: var(--qz-primary);
}

.manager-row__main {
  flex: 1;
  min-width: 0;
  cursor: pointer;
}

.manager-row__title-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.manager-row__name {
  font-weight: 600;
  font-size: var(--qz-fs-lg);
}

.manager-row__desc {
  margin-top: 2px;
  color: var(--qz-text-2);
  font-size: var(--qz-fs-sm);
}

.manager-row__actions {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex: none;
}

.manager-view__foot {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: var(--qz-s2);
}
</style>
