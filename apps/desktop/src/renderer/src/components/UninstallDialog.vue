<script setup lang="ts">
import { ref, watch } from 'vue'
import { MSG } from '@qizuo/plugin-sdk'
import { NButton, NCard, NCheckbox, NModal } from '@qizuo/ui'
import { appApi } from '@/services/api'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const toast = useToastStore()
const acknowledged = ref(false)
const busy = ref(false)

const REMOVE_ITEMS = [
  '程序本身与安装目录、桌面/开始菜单快捷方式',
  '全部设置、收藏、最近使用、权限与授权记录',
  '全部工具数据、本地插件及其数据',
  '本地数据库 qizuo.db、缓存、日志',
  '数据损坏备份文件 qizuo.corrupt-*.db*',
  '数据库升级备份 qizuo.backup-v*.db',
  '开机自启项与相关注册表项（Windows）',
  '应用偏好、登录项、安装收据（macOS）'
]

watch(
  () => props.open,
  (open) => {
    if (open) {
      acknowledged.value = false
      busy.value = false
    }
  }
)

function onShowUpdate(value: boolean): void {
  if (!value && !busy.value) emit('close')
}

async function confirmUninstall(): Promise<void> {
  if (!acknowledged.value || busy.value) return
  busy.value = true
  try {
    await appApi.uninstall()
    toast.success(MSG.UNINSTALL_DONE)
    emit('close')
  } catch {
    // 错误已由 api 统一 Toast
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <n-modal
    :show="open"
    :mask-closable="false"
    :close-on-esc="!busy"
    @update:show="onShowUpdate"
  >
    <n-card
      class="uninstall-card"
      :title="MSG.UNINSTALL_TITLE"
      :bordered="false"
      role="dialog"
      aria-modal="true"
    >
      <p class="uninstall-lead">将删除以下全部内容，且不可恢复：</p>
      <ul class="uninstall-list">
        <li v-for="item in REMOVE_ITEMS" :key="item">{{ item }}</li>
      </ul>
      <p class="uninstall-note">需要保留数据请先自行备份（无“保留数据”选项）</p>
      <n-checkbox v-model:checked="acknowledged" :disabled="busy">
        {{ MSG.UNINSTALL_ACK }}
      </n-checkbox>
      <template #footer>
        <div class="uninstall-actions">
          <n-button :disabled="busy" @click="emit('close')">{{ MSG.UNINSTALL_CANCEL }}</n-button>
          <n-button
            type="error"
            :disabled="!acknowledged || busy"
            :loading="busy"
            @click="confirmUninstall"
          >
            {{ busy ? '正在卸载…' : MSG.UNINSTALL_CONFIRM }}
          </n-button>
        </div>
      </template>
    </n-card>
  </n-modal>
</template>

<style scoped>
.uninstall-card {
  width: 480px;
  max-width: calc(100vw - 48px);
}

.uninstall-lead {
  margin: 0 0 var(--qz-s2);
  color: var(--qz-text);
  font-weight: 500;
}

.uninstall-list {
  margin: 0 0 var(--qz-s3);
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--qz-text);
  font-size: var(--qz-fs-md);
}

.uninstall-note {
  margin: 0 0 var(--qz-s3);
  color: var(--qz-text-2);
  font-size: var(--qz-fs-sm);
}

.uninstall-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--qz-s2);
}
</style>
