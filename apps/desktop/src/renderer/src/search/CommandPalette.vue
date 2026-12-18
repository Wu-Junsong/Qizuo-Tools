<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { MSG, type PluginDescriptor } from '@qizuo/plugin-sdk'
import { NButton, NIcon, NInput, NTag, SearchOutline, type InputInst } from '@qizuo/ui'
import { useOpenTool } from '@/composables/useOpenTool'
import PluginIcon from '@/components/PluginIcon.vue'
import { searchTools } from '@/services/search'
import { usePluginsStore } from '@/stores/plugins'
import { useUiStore } from '@/stores/ui'
import { useUsageStore } from '@/stores/usage'

const ui = useUiStore()
const pluginsStore = usePluginsStore()
const usageStore = useUsageStore()
const openTool = useOpenTool()

const query = ref('')
const activeIndex = ref(0)
const inputRef = ref<InputInst | null>(null)

const results = computed<PluginDescriptor[]>(() => {
  if (query.value.trim().length > 0) {
    return searchTools(pluginsStore.list, query.value)
  }
  // 空输入：收藏 + 最近（去重，仅已启用且平台支持）
  const ids = [...usageStore.favorites, ...usageStore.recent.map((r) => r.id)]
  const seen = new Set<string>()
  const list: PluginDescriptor[] = []
  for (const id of ids) {
    if (seen.has(id)) continue
    seen.add(id)
    const descriptor = pluginsStore.byId(id)
    if (descriptor && descriptor.enabled && descriptor.platformSupported) list.push(descriptor)
  }
  return list
})

watch(
  () => ui.searchOpen,
  async (open) => {
    if (!open) return
    query.value = ''
    activeIndex.value = 0
    await nextTick()
    inputRef.value?.focus()
  },
  { immediate: true }
)

watch(results, () => {
  if (activeIndex.value >= results.value.length) activeIndex.value = 0
})

function close(): void {
  ui.closeSearch()
}

function choose(descriptor: PluginDescriptor): void {
  ui.closeSearch()
  void openTool(descriptor.manifest.id)
}

function clearQuery(): void {
  query.value = ''
  activeIndex.value = 0
  inputRef.value?.focus()
}

function moveActive(delta: number): void {
  const length = results.value.length
  if (length === 0) return
  activeIndex.value = (activeIndex.value + delta + length) % length
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close()
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    moveActive(1)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    moveActive(-1)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    const target = results.value[activeIndex.value]
    if (target) choose(target)
  }
}

</script>

<template>
  <Teleport to="body">
    <Transition name="qz-fade">
      <div v-if="ui.searchOpen" class="palette-mask" @mousedown.self="close">
        <div class="palette" role="dialog" aria-modal="true" aria-label="搜索工具" @keydown="onKeydown">
          <div class="palette__input-row">
            <n-input
              ref="inputRef"
              v-model:value="query"
              class="palette__input"
              size="large"
              :bordered="false"
              placeholder="搜索工具名称、别名或描述…"
              role="combobox"
              aria-expanded="true"
              aria-controls="palette-results"
              aria-autocomplete="list"
              autocomplete="off"
            >
              <template #prefix>
                <n-icon :size="17" :component="SearchOutline" class="palette__icon" aria-hidden="true" />
              </template>
              <template #suffix>
                <n-tag class="palette__esc" size="small" :bordered="false">Esc</n-tag>
              </template>
            </n-input>
          </div>

          <div v-if="results.length > 0" id="palette-results" class="palette__list" role="listbox">
            <p class="palette__group-title">
              {{ query.trim() ? `搜索结果（${results.length}）` : '收藏与最近使用' }}
            </p>
            <n-button
              v-for="(item, index) in results"
              :key="item.manifest.id"
              class="palette__item"
              :class="{ 'is-active': index === activeIndex }"
              quaternary
              block
              :focusable="false"
              role="option"
              :aria-selected="index === activeIndex"
              @mouseenter="activeIndex = index"
              @click="choose(item)"
            >
              <span class="palette__item-icon" aria-hidden="true">
                <PluginIcon :manifest="item.manifest" :kind="item.kind" :size="17" />
              </span>
              <span class="palette__item-main">
                <span class="palette__item-name">{{ item.manifest.name }}</span>
                <span class="palette__item-desc">{{ item.manifest.description }}</span>
              </span>
              <n-tag
                v-if="usageStore.favoriteSet.has(item.manifest.id)"
                size="small"
                :bordered="false"
                type="warning"
              >
                收藏
              </n-tag>
            </n-button>
          </div>

          <div v-else-if="query.trim()" class="palette__empty">
            <p class="palette__empty-title">{{ MSG.SEARCH_EMPTY }}</p>
            <n-button size="small" @click="clearQuery">{{ MSG.SEARCH_CLEAR }}</n-button>
          </div>
          <div v-else class="palette__empty">
            <p class="palette__empty-title">输入关键词开始搜索</p>
            <p class="qz-hint">只搜索已启用的工具</p>
          </div>

          <footer class="palette__foot">
            <span>↑↓ 选择</span>
            <span>Enter 打开</span>
            <span>Esc 关闭</span>
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.palette-mask {
  position: fixed;
  inset: 0;
  z-index: 800;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding-top: 12vh;
  background: var(--qz-overlay);
  backdrop-filter: blur(2px);
}

.palette {
  width: min(560px, calc(100vw - 48px));
  max-height: 70vh;
  display: flex;
  flex-direction: column;
  background: var(--qz-surface);
  border-radius: var(--qz-r-lg);
  box-shadow: var(--qz-shadow-lg);
  overflow: hidden;
}

.palette__input-row {
  display: flex;
  align-items: center;
  padding: 6px 10px;
  border-bottom: 1px solid var(--qz-border);
}

.palette__icon {
  color: var(--qz-text-3);
  flex: none;
}

.palette__input {
  flex: 1;
  min-width: 0;
}

.palette__input :deep(.n-input__input-el),
.palette__input :deep(.n-input__placeholder) {
  font-size: var(--qz-fs-lg);
}

.palette__input :deep(.n-input__state-border) {
  display: none;
}

.palette__esc {
  font-family: var(--qz-mono);
  color: var(--qz-text-2);
}

.palette__list {
  flex: 1;
  overflow: auto;
  padding: var(--qz-s2);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.palette__group-title {
  padding: 4px 8px 6px;
  color: var(--qz-text-2);
  font-size: var(--qz-fs-xs);
}

.palette__item.n-button {
  width: 100%;
  height: auto !important;
  min-height: 48px;
  padding: 8px 10px !important;
  border-radius: var(--qz-r-sm) !important;
  justify-content: flex-start;
  text-align: left;
  background: transparent !important;
  color: var(--qz-text) !important;
  font-weight: 400 !important;
}

.palette__item.n-button :deep(.n-button__content) {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: var(--qz-s3);
}

.palette__item.n-button:hover {
  background: var(--qz-surface-2) !important;
}

.palette__item.n-button.is-active,
.palette__item.n-button.is-active:hover {
  background: var(--qz-primary-weak) !important;
}

.palette__item-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  flex: none;
  border-radius: var(--qz-r-sm);
  background: var(--qz-surface-2);
  color: var(--qz-primary);
}

.palette__item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.palette__item-name {
  font-size: var(--qz-fs-md);
  font-weight: 600;
}

.palette__item-desc {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--qz-s2);
  padding: var(--qz-s6) var(--qz-s4);
  text-align: center;
}

.palette__empty-title {
  color: var(--qz-text);
  font-size: var(--qz-fs-md);
}

.palette__foot {
  display: flex;
  gap: var(--qz-s4);
  padding: 8px var(--qz-s4);
  border-top: 1px solid var(--qz-border);
  background: var(--qz-surface-2);
  color: var(--qz-text-2);
  font-size: var(--qz-fs-xs);
}
</style>
