<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PluginDescriptor, ToolManifest } from '@qizuo/plugin-sdk'
import { NIcon } from '@qizuo/ui'
import { resolveIcon } from '@/services/icons'

/**
 * 统一插件图标：
 * - 内置插件 / icon 为图标名：走 @qizuo/ui 的 xicons 映射
 * - 本地插件 icon 为相对路径（如 icon.svg / assets/icon.png）：经 qizuo-plugin:// 加载，失败回退拼图图标
 */
const props = defineProps<{
  manifest: Pick<ToolManifest, 'id' | 'icon'>
  kind?: PluginDescriptor['kind']
  size?: number
}>()

const failed = ref(false)

const iconUrl = computed<string | null>(() => {
  if (props.kind !== 'local' || failed.value) return null
  const icon = props.manifest.icon.trim()
  if (!icon || icon.includes('..') || !/\.(svg|png|jpe?g|webp)$/i.test(icon)) return null
  return `qizuo-plugin://${props.manifest.id}/${icon.replace(/^\/+/, '')}`
})

const iconComponent = computed(() => resolveIcon(props.manifest.icon))
const px = computed(() => `${props.size ?? 20}px`)

watch(
  () => [props.manifest.icon, props.kind, props.manifest.id],
  () => {
    failed.value = false
  }
)
</script>

<template>
  <img
    v-if="iconUrl"
    class="plugin-icon"
    :src="iconUrl"
    alt=""
    draggable="false"
    :style="{ width: px, height: px }"
    @error="failed = true"
  />
  <n-icon v-else :size="size ?? 20" :component="iconComponent" />
</template>

<style scoped>
.plugin-icon {
  display: block;
  flex: none;
  object-fit: contain;
}
</style>
