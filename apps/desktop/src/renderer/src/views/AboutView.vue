<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { MSG } from '@qizuo/plugin-sdk'
import { NAlert, NButton, NCard } from '@qizuo/ui'
import { appApi } from '@/services/api'
import { isMac } from '@/services/platform'
import { useAppStore } from '@/stores/app'
import { useToastStore } from '@/stores/toast'

const router = useRouter()
const appStore = useAppStore()
const toast = useToastStore()
const info = computed(() => appStore.info)
const mac = computed(() => isMac())
const uninstalling = ref(false)

async function startUninstall(): Promise<void> {
  uninstalling.value = true
  try {
    // 直接唤起卸载器：确认与清理都在卸载器里完成，应用随后自行退出
    await appApi.uninstall()
  } catch {
    // api 已 Toast
    uninstalling.value = false
  }
}

const macSteps = [
  '在「应用程序」或下载目录中右键点击 Qizuo Toolbox → 选择「打开」',
  '若提示“无法打开，因为 Apple 无法验证开发者”：打开「系统设置 → 隐私与安全性」，在底部点击「仍要打开」',
  '若提示“已损坏，无法打开”：在终端执行 xattr -dr com.apple.quarantine "/Applications/Qizuo Toolbox.app" 后重试'
]

async function openLogDir(): Promise<void> {
  try {
    await appApi.openLogDir()
  } catch {
    // api 已 Toast
  }
}

async function exportDiagnostics(): Promise<void> {
  try {
    const result = await appApi.exportDiagnostics()
    if (result.filePath) toast.success(MSG.DIAGNOSTICS_SAVED)
  } catch {
    // api 已 Toast
  }
}
</script>

<template>
  <section class="about-view">
    <header class="about-view__hero">
      <h1 class="about-view__name">Qizuo 工具箱</h1>
      <p class="about-view__version">版本 v{{ info?.version ?? '0.0.0' }} · {{ mac ? 'macOS' : 'Windows' }}</p>
      <p class="about-view__desc">
        插件式桌面工具箱：所有工具都是可插拔的插件，纯本地离线运行，不联网、不登录、不收集任何数据。
      </p>
    </header>

    <n-card size="small">
      <h2 class="about-section__title">关于本应用</h2>
      <ul class="about-list">
        <li>本地数据全部保存在 <code>qizuo.db</code>（SQLite 单文件数据库），位于数据目录中，随卸载删除。</li>
        <li>不提供账号、付费、云同步与自动更新；应用不会发起任何网络请求（你主动点击外链除外）。</li>
        <li>
          第三方开源组件：Electron、Vue 3、Vite、Pinia、Vue Router、Naive UI、vfonts、xicons（@vicons/ionicons5）（各自遵循其开源许可）。
        </li>
        <li>工具数据上限：单个工具单条 1MB、总计 5MB；数据只属于你，可随时在设置中清空。</li>
      </ul>
    </n-card>

    <n-card v-if="mac" size="small">
      <h2 class="about-section__title">首次打开引导（macOS 未签名版本）</h2>
      <ol class="about-steps">
        <li v-for="step in macSteps" :key="step">{{ step }}</li>
      </ol>
      <p class="qz-hint">以上步骤同样适用于 .pkg 一键安装包与 .dmg 安装包。</p>
    </n-card>

    <n-card size="small">
      <h2 class="about-section__title">诊断与卸载</h2>
      <div class="about-actions">
        <n-button @click="openLogDir">打开日志目录</n-button>
        <n-button @click="exportDiagnostics">导出诊断信息</n-button>
        <n-button @click="router.push('/settings')">前往设置</n-button>
        <n-button type="error" :disabled="uninstalling" @click="startUninstall">
          {{ uninstalling ? '正在卸载…' : '卸载 Qizuo 工具箱…' }}
        </n-button>
      </div>
      <n-alert class="about-copy" type="default" :bordered="false">
        © 2026 Qizuo Toolbox · 本地离线 · 不收集任何数据
      </n-alert>
    </n-card>
  </section>
</template>

<style scoped>
.about-view {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s4);
}

.about-view__hero {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: var(--qz-s2) 0;
}

.about-view__name {
  font-size: var(--qz-fs-2xl);
  font-weight: 700;
}

.about-view__version {
  color: var(--qz-text-2);
  font-size: var(--qz-fs-md);
}

.about-view__desc {
  margin-top: var(--qz-s2);
  max-width: 680px;
  color: var(--qz-text-2);
  font-size: var(--qz-fs-md);
  line-height: 1.6;
}

.about-section__title {
  font-size: var(--qz-fs-lg);
  font-weight: 600;
  margin-bottom: var(--qz-s3);
}

.about-list,
.about-steps {
  margin: 0 0 var(--qz-s2);
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--qz-text);
  font-size: var(--qz-fs-md);
  line-height: 1.6;
}

.about-list code,
.about-steps code {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-sm);
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--qz-surface-2);
}

.about-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--qz-s2);
}

.about-copy {
  margin-top: var(--qz-s4);
}
</style>
