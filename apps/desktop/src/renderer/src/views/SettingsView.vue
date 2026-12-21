<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { MSG, type SettingsPatch, type ShortcutScope } from '@qizuo/plugin-sdk'
import {
  NButton,
  NCard,
  NInput,
  NModal,
  NRadioButton,
  NRadioGroup,
  NSwitch,
  NTag
} from '@qizuo/ui'
import McpPanel from '@/components/McpPanel.vue'
import { playNotifySound } from '@/composables/useSound'
import { appApi, shortcutApi } from '@/services/api'
import { confirmModal } from '@/services/confirm'
import { formatShortcut, isMac } from '@/services/platform'
import { useAppStore } from '@/stores/app'
import { usePluginsStore } from '@/stores/plugins'
import { useSettingsStore } from '@/stores/settings'
import { useToastStore } from '@/stores/toast'

const router = useRouter()
const appStore = useAppStore()
const settingsStore = useSettingsStore()
const pluginsStore = usePluginsStore()
const toast = useToastStore()

const settings = computed(() => settingsStore.settings)
const info = computed(() => appStore.info)
const isWindows = computed(() => !isMac())

const uninstalling = ref(false)
const editing = ref<{ scope: ShortcutScope; value: string } | null>(null)
const savingShortcut = ref(false)

const openModeOverrides = computed(() => {
  const map = settings.value?.toolOpenModes ?? {}
  return Object.entries(map).map(
    ([id, mode]) =>
      `${pluginsStore.byId(id)?.manifest.name ?? id}：${mode === 'workspace' ? '当前工作区' : '独立窗口'}`
  )
})

async function update(patch: SettingsPatch): Promise<boolean> {
  try {
    await settingsStore.patch(patch)
    return true
  } catch {
    return false
  }
}

function setTheme(value: string): void {
  if (value === 'light' || value === 'dark' || value === 'system') {
    void update({ theme: value })
  }
}

function setDefaultOpenMode(value: string): void {
  if (value === 'window' || value === 'workspace') {
    void update({ defaultOpenMode: value })
  }
}

function previewSound(): void {
  playNotifySound({ force: true })
}

function startEdit(scope: ShortcutScope): void {
  if (!settings.value) return
  editing.value = { scope, value: settings.value.shortcuts[scope] }
}

function onShortcutModalShow(value: boolean): void {
  if (!value) editing.value = null
}

async function saveShortcut(): Promise<void> {
  const current = editing.value
  if (!current || savingShortcut.value) return
  const value = current.value.trim()
  if (!value) {
    toast.error('请输入快捷键组合')
    return
  }
  savingShortcut.value = true
  try {
    const check = await shortcutApi.validate({ scope: current.scope, accelerator: value })
    if (!check.ok) {
      toast.error(check.message ?? MSG.SHORTCUT_TAKEN)
      return
    }
    const ok = await update({ shortcuts: { [current.scope]: value } })
    if (ok) editing.value = null
  } catch {
    // api 已 Toast
  } finally {
    savingShortcut.value = false
  }
}

async function openUserDataDir(): Promise<void> {
  try {
    await appApi.openUserDataDir()
  } catch {
    // api 已 Toast
  }
}

async function showDbFile(): Promise<void> {
  try {
    await appApi.showDbFile()
  } catch {
    // api 已 Toast
  }
}

async function resetAllToolData(): Promise<void> {
  const ok = await confirmModal({
    title: '清空全部工具数据',
    message: MSG.RESET_ALL_CONFIRM,
    confirmText: '清空',
    danger: true
  })
  if (!ok) return
  try {
    await appApi.resetAllToolData()
    toast.success('已清空全部工具数据')
  } catch {
    // api 已 Toast
  }
}

async function startUninstall(): Promise<void> {
  // 二次确认防误触；确认后才唤起卸载器，清理细节由卸载器自己的界面完成
  const ok = await confirmModal({
    title: MSG.UNINSTALL_TITLE,
    message: MSG.UNINSTALL_ACK,
    confirmText: MSG.UNINSTALL_CONFIRM,
    danger: true
  })
  if (!ok) return
  uninstalling.value = true
  try {
    // 直接唤起卸载器：确认与清理都在卸载器里完成，应用随后自行退出
    await appApi.uninstall()
    toast.success(MSG.UNINSTALL_DONE)
  } catch {
    // api 已 Toast
    uninstalling.value = false
  }
}

async function restoreDefaults(): Promise<void> {
  const ok = await confirmModal({
    title: '恢复默认设置',
    message: MSG.RESTORE_DEFAULT_CONFIRM,
    confirmText: '恢复默认',
    danger: true
  })
  if (!ok) return
  try {
    await settingsStore.reset()
    toast.success('已恢复默认设置')
  } catch {
    // api 已 Toast
  }
}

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
  <section v-if="settings" class="settings-view">
    <header>
      <h1 class="settings-view__title">设置</h1>
      <p class="settings-view__sub">所有设置保存在本地数据库，不联网、不上传</p>
    </header>

    <!-- 基础设置 -->
    <n-card size="small" class="settings-section">
      <h2 class="settings-section__title">基础设置</h2>

      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">
            开机自启
            <span class="setting-row__badge">仅在当前电脑生效</span>
          </span>
          <span class="setting-row__desc">开启后登录系统自动启动，静默驻留托盘、不弹主窗口</span>
        </div>
        <n-switch
          :value="settings.launchAtLogin"
          aria-label="开机自启"
          @update:value="update({ launchAtLogin: $event })"
        />
      </div>

      <div v-if="isWindows" class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">关闭窗口时最小化到托盘</span>
          <span class="setting-row__desc">关闭后仅隐藏到托盘，托盘菜单「退出」才会真正退出</span>
        </div>
        <n-switch
          :value="settings.closeToTray"
          aria-label="关闭窗口时最小化到托盘"
          @update:value="update({ closeToTray: $event })"
        />
      </div>

      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">系统通知</span>
          <span class="setting-row__desc">关闭后工具通知不再弹出系统通知，仅记录本地日志；不影响提示音</span>
        </div>
        <n-switch
          :value="settings.notificationsEnabled"
          aria-label="系统通知"
          @update:value="update({ notificationsEnabled: $event })"
        />
      </div>

      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">提示音</span>
          <span class="setting-row__desc">工具发送通知或长任务完成时播放一次提示音；与系统通知开关互不影响</span>
        </div>
        <div class="setting-row__control">
          <n-button size="small" @click="previewSound">试听</n-button>
          <n-switch
            :value="settings.soundEnabled"
            aria-label="提示音"
            @update:value="update({ soundEnabled: $event })"
          />
        </div>
      </div>
    </n-card>

    <!-- 外观 -->
    <n-card size="small" class="settings-section">
      <h2 class="settings-section__title">外观</h2>
      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">主题</span>
          <span class="setting-row__desc">跟随系统时会随系统深浅色自动切换</span>
        </div>
        <n-radio-group :value="settings.theme" size="small" @update:value="setTheme">
          <n-radio-button value="light">浅色</n-radio-button>
          <n-radio-button value="dark">深色</n-radio-button>
          <n-radio-button value="system">跟随系统</n-radio-button>
        </n-radio-group>
      </div>
    </n-card>

    <!-- 使用习惯 -->
    <n-card size="small" class="settings-section">
      <h2 class="settings-section__title">使用习惯</h2>
      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">工具打开方式</span>
          <span class="setting-row__desc">默认所有工具都在独立窗口打开；单个工具可在「工具管理 → 工具详情」里单独设为当前工作区</span>
        </div>
        <n-radio-group :value="settings.defaultOpenMode" size="small" @update:value="setDefaultOpenMode">
          <n-radio-button value="window">独立窗口</n-radio-button>
          <n-radio-button value="workspace">当前工作区</n-radio-button>
        </n-radio-group>
      </div>
      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">单个工具打开方式</span>
          <span class="setting-row__desc">
            {{
              openModeOverrides.length > 0
                ? openModeOverrides.join('、')
                : '暂无单独设置，全部跟随上面的默认方式'
            }}
          </span>
        </div>
        <n-button size="small" @click="router.push('/manager')">去工具管理</n-button>
      </div>
      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">启动时恢复上次打开的工具</span>
          <span class="setting-row__desc">按该工具的实际打开方式恢复；开机自启静默驻留托盘时不适用</span>
        </div>
        <n-switch
          :value="settings.restoreLastTool"
          aria-label="启动时恢复上次打开的工具"
          @update:value="update({ restoreLastTool: $event })"
        />
      </div>
    </n-card>

    <!-- 快捷键 -->
    <n-card size="small" class="settings-section">
      <h2 class="settings-section__title">快捷键</h2>
      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">唤起窗口（系统级）</span>
          <span class="setting-row__desc">应用未聚焦时也生效；已在前台时再次按下会隐藏窗口</span>
        </div>
        <div class="setting-row__control">
          <n-tag class="kbd" size="small">{{ formatShortcut(settings.shortcuts.toggleWindow) }}</n-tag>
          <n-button size="small" @click="startEdit('toggleWindow')">修改</n-button>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">搜索浮层（仅本应用内）</span>
          <span class="setting-row__desc">仅窗口聚焦时生效；光标在输入框或文本域内时不抢占</span>
        </div>
        <div class="setting-row__control">
          <n-tag class="kbd" size="small">{{ formatShortcut(settings.shortcuts.openSearch) }}</n-tag>
          <n-button size="small" @click="startEdit('openSearch')">修改</n-button>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">唤起窗口后自动打开搜索</span>
          <span class="setting-row__desc">用系统级快捷键唤起窗口时同时打开搜索浮层</span>
        </div>
        <n-switch
          :value="settings.shortcuts.focusSearchOnShow"
          aria-label="唤起窗口后自动打开搜索"
          @update:value="update({ shortcuts: { focusSearchOnShow: $event } })"
        />
      </div>
    </n-card>

    <!-- MCP -->
    <McpPanel />

    <!-- 数据 -->
    <n-card size="small" class="settings-section">
      <h2 class="settings-section__title">数据</h2>
      <p class="qz-hint">数据库、日志、本地插件与备份都保存在安装目录内的 data 文件夹（不写入系统 AppData）。</p>
      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">数据目录</span>
          <span class="setting-row__desc qz-mono">{{ info?.userDataDir }}</span>
        </div>
        <n-button size="small" @click="openUserDataDir">打开文件夹</n-button>
      </div>
      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">数据库文件</span>
          <span class="setting-row__desc qz-mono">{{ info?.dbPath }}</span>
        </div>
        <n-button size="small" @click="showDbFile">打开文件夹</n-button>
      </div>
      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">清空全部工具数据</span>
          <span class="setting-row__desc">清空各工具保存的数据，收藏与启停状态不受影响，不删除数据库文件</span>
        </div>
        <n-button size="small" @click="resetAllToolData">清空…</n-button>
      </div>
      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">恢复默认设置</span>
          <span class="setting-row__desc">主题、快捷键等恢复初始值，不会删除工具数据</span>
        </div>
        <n-button size="small" @click="restoreDefaults">恢复…</n-button>
      </div>
    </n-card>

    <!-- 关于与诊断 -->
    <n-card size="small" class="settings-section">
      <h2 class="settings-section__title">关于</h2>
      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">版本 v{{ info?.version ?? '0.0.0' }}</span>
          <span class="setting-row__desc">Qizuo 工具箱 · 本地离线 · 不收集任何数据</span>
        </div>
        <n-button size="small" @click="router.push('/about')">关于与许可</n-button>
      </div>
      <div class="setting-row">
        <div class="setting-row__label">
          <span class="setting-row__name">日志与诊断</span>
          <span class="setting-row__desc">导出文件仅包含版本、平台、设置摘要与日志，不含工具内容与剪贴板</span>
        </div>
        <div class="setting-row__control">
          <n-button size="small" @click="openLogDir">打开日志目录</n-button>
          <n-button size="small" @click="exportDiagnostics">导出诊断信息</n-button>
        </div>
      </div>
    </n-card>

    <!-- 卸载 -->
    <n-card size="small" class="settings-section settings-section--danger">
      <div class="setting-row setting-row--only">
        <div class="setting-row__label">
          <span class="setting-row__name">卸载 Qizuo 工具箱</span>
          <span class="setting-row__desc">将删除程序、设置、工具数据、本地插件、数据库与全部备份文件，不可恢复</span>
        </div>
        <n-button type="error" :disabled="uninstalling" @click="startUninstall">
          {{ uninstalling ? '正在卸载…' : '卸载 Qizuo 工具箱…' }}
        </n-button>
      </div>
    </n-card>


    <n-modal :show="editing !== null" :mask-closable="false" @update:show="onShortcutModalShow">
      <n-card
        v-if="editing"
        class="shortcut-card"
        :title="editing.scope === 'toggleWindow' ? '修改唤起窗口快捷键' : '修改搜索浮层快捷键'"
        :bordered="false"
      >
        <p class="shortcut-tip">
          输入组合键，例如 <code>CommandOrControl+Shift+Q</code> 或 <code>Alt+Shift+K</code>（必须包含修饰键）。
        </p>
        <n-input
          v-model:value="editing.value"
          placeholder="例如 CommandOrControl+Shift+Q"
          aria-label="快捷键组合"
        />
        <template #footer>
          <div class="shortcut-actions">
            <n-button :disabled="savingShortcut" @click="editing = null">取消</n-button>
            <n-button
              type="primary"
              :disabled="savingShortcut"
              :loading="savingShortcut"
              @click="saveShortcut"
            >
              保存
            </n-button>
          </div>
        </template>
      </n-card>
    </n-modal>
  </section>
  <section v-else class="settings-view">
    <p class="qz-hint">正在加载设置…</p>
  </section>
</template>

<style scoped>
.settings-view {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s4);
}

.settings-view__title {
  font-size: var(--qz-fs-2xl);
  font-weight: 700;
}

.settings-view__sub {
  margin-top: 4px;
  color: var(--qz-text-2);
  font-size: var(--qz-fs-md);
}

.settings-section--danger {
  border-color: var(--qz-danger-weak);
}

.settings-section__title {
  font-size: var(--qz-fs-md);
  font-weight: 600;
  color: var(--qz-text-2);
  margin-bottom: var(--qz-s1);
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s4);
  padding: var(--qz-s3) 0;
  border-top: 1px solid var(--qz-border);
}

.setting-row:first-of-type,
.setting-row--only {
  border-top: none;
}

.setting-row__label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.setting-row__name {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  font-size: var(--qz-fs-lg);
  color: var(--qz-text);
}

.setting-row__badge {
  padding: 1px 6px;
  border-radius: var(--qz-r-full);
  background: var(--qz-surface-2);
  color: var(--qz-text-2);
  font-size: var(--qz-fs-xs);
  font-weight: 400;
}

.setting-row__desc {
  color: var(--qz-text-2);
  font-size: var(--qz-fs-sm);
  line-height: 1.5;
  word-break: break-all;
}

.setting-row__control {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex: none;
}

.kbd {
  font-family: var(--qz-mono);
  white-space: nowrap;
}

.shortcut-card {
  width: 420px;
  max-width: calc(100vw - 48px);
}

.shortcut-tip {
  margin: 0 0 var(--qz-s3);
  color: var(--qz-text-2);
  font-size: var(--qz-fs-sm);
  line-height: 1.6;
}

.shortcut-tip code {
  font-family: var(--qz-mono);
  color: var(--qz-text);
}

.shortcut-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--qz-s2);
}
</style>
