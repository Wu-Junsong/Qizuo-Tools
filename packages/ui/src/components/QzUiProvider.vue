<script setup lang="ts">
import { watch } from 'vue'
import { NConfigProvider, NGlobalStyle } from 'naive-ui'
import { dateZhCN, zhCN } from 'naive-ui'
import { setFeedbackDark } from '../feedback'
import { naiveThemeFor, themeOverrides } from '../theme'

const props = withDefaults(defineProps<{ dark?: boolean; fill?: boolean }>(), {
  dark: false,
  fill: false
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
    <n-global-style />
    <slot />
  </n-config-provider>
</template>
