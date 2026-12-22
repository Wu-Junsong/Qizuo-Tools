<script setup lang="ts">
import { watch } from 'vue'
import { NConfigProvider, NGlobalStyle } from 'naive-ui'
import { dateZhCN, zhCN } from 'naive-ui'
import { setFeedbackDark } from '../feedback'
import { naiveThemeFor, themeOverrides } from '../theme'

const props = withDefaults(defineProps<{ dark?: boolean; fill?: boolean; globalStyle?: boolean }>(), {
  dark: false,
  fill: false,
  globalStyle: true
})

watch(
  () => props.dark,
  (dark) => {
    setFeedbackDark(dark)
  },
  { immediate: true }
)
</script>

<template>
  <n-config-provider
    class="qz-ui-provider"
    :class="{ 'qz-ui-provider--fill': props.fill }"
    :theme="naiveThemeFor(props.dark)"
    :theme-overrides="themeOverrides"
    :locale="zhCN"
    :date-locale="dateZhCN"
  >
    <!-- globalStyle=false 用于透明覆盖层窗口：NGlobalStyle 会在挂载时给 body 注入实底
         background-color（注入时机晚于页面样式），会毁掉 transparent 窗体的透明 -->
    <n-global-style v-if="globalStyle" />
    <slot />
  </n-config-provider>
</template>
