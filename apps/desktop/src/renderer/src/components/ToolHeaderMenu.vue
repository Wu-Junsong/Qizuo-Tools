<script setup lang="ts">
import { computed } from 'vue'
import type { ToolManifest } from '@qizuo/plugin-sdk'
import {
  EllipsisHorizontalOutline,
  NButton,
  NDropdown,
  NIcon,
  type DropdownOption
} from '@qizuo/ui'

const props = defineProps<{ manifest: ToolManifest }>()
const emit = defineEmits<{ info: []; reset: []; 'clear-data': [] }>()

const hasStorage = computed(() => props.manifest.capabilities.some((c) => c.id === 'storage'))

/** 固定三项、顺序固定；仅声明了 storage 能力的工具显示第三项 */
const options = computed<DropdownOption[]>(() => {
  const list: DropdownOption[] = [
    { label: '查看工具信息', key: 'info' },
    { label: '重置此工具', key: 'reset' }
  ]
  if (hasStorage.value) {
    list.push({
      label: '清空此工具数据',
      key: 'clear-data',
      props: { style: 'color: var(--qz-danger)' }
    })
  }
  return list
})

function onSelect(key: string | number): void {
  if (key === 'info') emit('info')
  else if (key === 'reset') emit('reset')
  else if (key === 'clear-data') emit('clear-data')
}
</script>

<template>
  <n-dropdown trigger="click" placement="bottom-end" :options="options" @select="onSelect">
    <n-button quaternary size="small" aria-label="工具设置">
      <template #icon>
        <n-icon :size="18" :component="EllipsisHorizontalOutline" />
      </template>
      工具设置
    </n-button>
  </n-dropdown>
</template>
