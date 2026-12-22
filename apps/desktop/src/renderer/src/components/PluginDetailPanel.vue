<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  CAPABILITY_LABELS,
  CATEGORY_LABELS,
  MSG,
  describePlatforms,
  resolveToolOpenMode,
  type OpenMode,
  type PermissionRecord,
  type ToolManifest
} from '@qizuo/plugin-sdk'
import {
  NButton,
  NCard,
  NCheckbox,
  NDrawer,
  NDrawerContent,
  NModal,
  NRadioButton,
  NRadioGroup,
  NTag
} from '@qizuo/ui'
import { pluginsApi, permApi } from '@/services/api'
import { confirmModal } from '@/services/confirm'
import PluginIcon from '@/components/PluginIcon.vue'
import { usePluginsStore } from '@/stores/plugins'
import { useSettingsStore } from '@/stores/settings'
import { useToastStore } from '@/stores/toast'
import { useUiStore } from '@/stores/ui'

const props = defineProps<{ pluginId: string }>()
const emit = defineEmits<{ close: [] }>()

const pluginsStore = usePluginsStore()
const settingsStore = useSettingsStore()
const uiStore = useUiStore()
const toast = useToastStore()
const permissions = ref<PermissionRecord[]>([])
const updating = ref(false)
const removeOpen = ref(false)
const removeHasData = ref(false)
const removing = ref(false)

const descriptor = computed(() => pluginsStore.byId(props.pluginId))
const manifest = computed<ToolManifest | null>(() => descriptor.value?.manifest ?? null)

const effectiveMode = computed<OpenMode>(() => {
  const s = settingsStore.settings
  return s ? resolveToolOpenMode(s, props.pluginId) : 'window'
})
const hasOverride = computed(() => Boolean(settingsStore.settings?.toolOpenModes[props.pluginId]))
const defaultModeLabel = computed(() =>
  settingsStore.settings?.defaultOpenMode === 'workspace' ? '当前工作区' : '独立窗口'
)

function onShowUpdate(value: boolean): void {
  if (!value) emit('close')
}

async function loadPermissions(): Promise<void> {
  try {
    permissions.value = await permApi.list(props.pluginId)
  } catch {
    permissions.value = []
  }
}

async function revoke(capability: PermissionRecord['capability']): Promise<void> {
  try {
    await permApi.revoke(props.pluginId, capability)
    await loadPermissions()
  } catch {
    // api 已 Toast
  }
}

async function toggleTrust(value: boolean): Promise<void> {
  try {
    await pluginsStore.setTrusted(props.pluginId, value)
  } catch {
    // api 已 Toast
  }
}

async function setOpenMode(mode: OpenMode): Promise<void> {
  const s = settingsStore.settings
  if (uiStore.standalone || !s) return
  try {
    await settingsStore.patch({ toolOpenModes: { ...s.toolOpenModes, [props.pluginId]: mode } })
  } catch {
    // api 已 Toast
  }
}

function onOpenModeChange(value: string): void {
  if (value === 'window' || value === 'workspace') void setOpenMode(value)
}

async function resetOpenMode(): Promise<void> {
  const s = settingsStore.settings
  if (uiStore.standalone || !s) return
  const next = { ...s.toolOpenModes }
  delete next[props.pluginId]
  try {
    await settingsStore.patch({ toolOpenModes: next })
  } catch {
    // api 已 Toast
  }
}

async function updatePlugin(): Promise<void> {
  if (updating.value || uiStore.standalone) return
  const ok = await confirmModal({
    title: '更新本地插件',
    message: `将用你选择的新版本文件夹覆盖当前「${manifest.value?.name ?? ''}」（版本号未变化也会覆盖）；更新后保持原来的信任与启用状态。`,
    confirmText: '选择文件夹'
  })
  if (!ok) return
  updating.value = true
  try {
    const result = await pluginsApi.update(props.pluginId)
    if (!result) return
    await pluginsStore.refresh()
    toast.success(`已更新到 v${result.descriptor.manifest.version}`)
  } catch {
    // api 已 Toast
  } finally {
    updating.value = false
  }
}

async function askRemove(): Promise<void> {
  if (uiStore.standalone) return
  try {
    removeHasData.value = await pluginsApi.hasData(props.pluginId)
  } catch {
    removeHasData.value = false
  }
  removeOpen.value = true
}

function closeRemove(): void {
  if (removing.value) return
  removeOpen.value = false
}

async function confirmRemove(): Promise<void> {
  if (removing.value) return
  const deleteData = removeHasData.value
  removing.value = true
  try {
    await pluginsApi.remove(props.pluginId, deleteData)
    await pluginsStore.refresh()
    removeOpen.value = false
    toast.success(deleteData ? '已移除插件并删除数据' : '已移除插件')
    emit('close')
  } catch {
    // api 已 Toast
  } finally {
    removing.value = false
  }
}

async function revealFolder(): Promise<void> {
  try {
    await pluginsApi.revealFolder(props.pluginId)
  } catch {
    // api 已 Toast
  }
}

function permissionTagType(decision: PermissionRecord['decision']): 'success' | 'error' {
  return decision === 'granted' ? 'success' : 'error'
}

onMounted(loadPermissions)
</script>

<template>
  <n-drawer :show="true" :width="460" placement="right" @update:show="onShowUpdate">
    <n-drawer-content :title="manifest?.name ?? '工具详情'" closable :native-scrollbar="true">
      <div v-if="manifest && descriptor" class="detail-body">
        <div class="detail-hero">
          <span class="detail-hero__icon" aria-hidden="true">
            <PluginIcon v-if="manifest && descriptor" :manifest="manifest" :kind="descriptor.kind" :size="24" />
          </span>
          <p class="detail-hero__desc">{{ manifest.description }}</p>
        </div>

        <div class="detail-tags">
          <n-tag size="small" :bordered="false" :type="descriptor.kind === 'builtin' ? 'info' : 'warning'">
            {{ descriptor.kind === 'builtin' ? '内置' : '本地' }}
          </n-tag>
          <n-tag size="small" :bordered="false" :type="descriptor.enabled ? 'success' : 'default'">
            {{ descriptor.enabled ? '已启用' : '已停用' }}
          </n-tag>
          <n-tag size="small" :bordered="false">v{{ manifest.version }}</n-tag>
          <n-tag v-if="!descriptor.platformSupported" size="small" :bordered="false" type="warning">
            仅支持 {{ describePlatforms(manifest?.platforms ?? 'all').replace(/^仅 /, '') }}
          </n-tag>
          <n-tag v-if="descriptor.missingFiles" size="small" :bordered="false" type="error">
            插件文件缺失
          </n-tag>
          <n-tag v-if="manifest.mcp?.enabled" size="small" :bordered="false" type="success">
            支持 MCP
          </n-tag>
        </div>

        <section class="detail-section">
          <h3 class="detail-section__title">基本信息</h3>
          <dl class="detail-kv">
            <div><dt>ID</dt><dd class="qz-mono">{{ manifest.id }}</dd></div>
            <div><dt>版本</dt><dd>v{{ manifest.version }}</dd></div>
            <div><dt>作者</dt><dd>{{ manifest.author }}</dd></div>
            <div><dt>分类</dt><dd>{{ CATEGORY_LABELS[manifest.category] }}</dd></div>
            <div>
              <dt>支持平台</dt>
              <dd>{{ describePlatforms(manifest.platforms) }}</dd>
            </div>
          </dl>
        </section>

        <section class="detail-section">
          <h3 class="detail-section__title">能力声明</h3>
          <p v-if="manifest.capabilities.length === 0" class="detail-empty">该工具不需要任何系统能力</p>
          <ul v-else class="detail-caps">
            <li v-for="cap in manifest.capabilities" :key="cap.id" class="detail-cap">
              <span class="detail-cap__name">{{ CAPABILITY_LABELS[cap.id] }}</span>
              <span class="detail-cap__reason">{{ cap.reason }}</span>
            </li>
          </ul>
        </section>

        <section class="detail-section">
          <h3 class="detail-section__title">MCP 工具</h3>
          <p v-if="!manifest.mcp?.enabled" class="detail-empty">
            该工具未声明支持 MCP，外部 MCP 客户端无法调用它的功能
          </p>
          <ul v-else class="detail-caps">
            <li v-for="tool in manifest.mcp.tools ?? []" :key="tool.name" class="detail-cap">
              <span class="detail-cap__name qz-mono">{{ tool.name }}</span>
              <span class="detail-cap__reason">{{ tool.description }}</span>
            </li>
          </ul>
        </section>

        <section class="detail-section">
          <h3 class="detail-section__title">权限状态</h3>
          <p v-if="permissions.length === 0" class="detail-empty">暂无授权记录</p>
          <ul v-else class="detail-perms">
            <li v-for="perm in permissions" :key="`${perm.pluginId}:${perm.capability}`" class="detail-perm">
              <n-tag size="small" :bordered="false" :type="permissionTagType(perm.decision)">
                {{ perm.decision === 'granted' ? '已允许' : '已拒绝（本次会话）' }}
              </n-tag>
              <span class="detail-perm__name">{{ CAPABILITY_LABELS[perm.capability] }}</span>
              <n-button
                v-if="perm.decision === 'granted'"
                text
                size="tiny"
                :disabled="uiStore.standalone"
                @click="revoke(perm.capability)"
              >
                撤回
              </n-button>
            </li>
          </ul>
          <p class="qz-hint">
            {{
              permissions.some((p) => p.decision === 'granted')
                ? '撤回后，工具下次使用该能力时会重新询问。'
                : '拒绝仅本次会话生效，重启应用（或下次打开工具申请时选择「允许」）即可恢复。'
            }}
          </p>
        </section>

        <section class="detail-section">
          <h3 class="detail-section__title">打开方式</h3>
          <div class="detail-mode">
            <n-radio-group
              :value="effectiveMode"
              size="small"
              :disabled="uiStore.standalone"
              @update:value="onOpenModeChange"
            >
              <n-radio-button value="window">独立窗口</n-radio-button>
              <n-radio-button value="workspace">当前工作区</n-radio-button>
            </n-radio-group>
            <n-button
              v-if="hasOverride"
              text
              size="tiny"
              :disabled="uiStore.standalone"
              @click="resetOpenMode"
            >
              恢复默认
            </n-button>
          </div>
          <p class="qz-hint">
            默认跟随全局设置（{{ defaultModeLabel }}）{{ hasOverride ? '；当前为单独设置' : '' }}。
            {{
              uiStore.standalone
                ? '请在主窗口的工具管理中修改。'
                : `在这里修改只影响“${manifest.name}”这一个工具。`
            }}
          </p>
        </section>

        <section v-if="descriptor.kind === 'local'" class="detail-section">
          <h3 class="detail-section__title">本地插件</h3>
          <div class="detail-trust">
            <n-checkbox
              :checked="descriptor.trusted"
              :disabled="uiStore.standalone"
              @update:checked="toggleTrust"
            >
              我已了解风险并信任该插件
            </n-checkbox>
            <p class="qz-hint">
              本地插件与宿主页面运行在同一个渲染进程中，可以访问页面内容与受控 API；不能访问 Node 或联网，敏感能力仍需你授权。未信任的插件无法启用。
            </p>
          </div>
          <div class="detail-actions">
            <n-button
              size="small"
              :disabled="uiStore.standalone || updating"
              :loading="updating"
              @click="updatePlugin"
            >
              更新插件
            </n-button>
            <n-button size="small" :disabled="uiStore.standalone" @click="revealFolder">
              打开插件目录
            </n-button>
            <n-button
              size="small"
              type="error"
              ghost
              :disabled="uiStore.standalone"
              @click="askRemove"
            >
              移除插件
            </n-button>
          </div>
          <p class="qz-hint">
            更新会用新版本文件夹覆盖安装并保留当前信任与启用状态；移除时可选择是否同时删除该工具的数据。
          </p>
        </section>

        <section v-else class="detail-section">
          <p class="qz-hint">内置工具不可删除；如需隐藏，可在「工具管理」中停用，停用不会删除该工具的数据。</p>
        </section>
      </div>

      <div v-else class="detail-empty">{{ MSG.SEARCH_EMPTY }}</div>
    </n-drawer-content>
  </n-drawer>

  <n-modal :show="removeOpen" :mask-closable="!removing" @update:show="(v: boolean) => !v && closeRemove()">
    <n-card
      class="remove-modal"
      :bordered="false"
      role="dialog"
      aria-modal="true"
      :title="`移除插件「${manifest?.name ?? ''}」？`"
    >
      <p class="remove-modal__text">
        {{
          removeHasData
            ? '该插件保存了工具数据。仅移除插件会保留这些数据（以后重装同 ID 插件仍可读回）；同时删除数据将不可恢复。'
            : '移除后需要重新导入才能使用；该插件当前没有保存工具数据。'
        }}
      </p>
      <template #footer>
        <div class="remove-modal__actions">
          <n-button :disabled="removing" @click="closeRemove">取消</n-button>
          <n-button v-if="removeHasData" :disabled="removing" @click="confirmRemove">
            仅移除插件
          </n-button>
          <n-button type="error" :loading="removing" @click="confirmRemove">
            {{ removeHasData ? '移除插件并删除数据' : '移除插件' }}
          </n-button>
        </div>
      </template>
    </n-card>
  </n-modal>
</template>

<style scoped>
.detail-body {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s4);
}

.detail-hero {
  display: flex;
  align-items: center;
  gap: var(--qz-s3);
}

.detail-hero__icon {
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

.detail-hero__desc {
  color: var(--qz-text-2);
  font-size: var(--qz-fs-md);
}

.detail-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--qz-s1);
}

.detail-section__title {
  font-size: var(--qz-fs-md);
  font-weight: 600;
  color: var(--qz-text-2);
  margin-bottom: var(--qz-s2);
}

.detail-kv {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: var(--qz-fs-md);
}

.detail-kv > div {
  display: flex;
  gap: var(--qz-s3);
}

.detail-kv dt {
  width: 64px;
  color: var(--qz-text-2);
  flex: none;
}

.detail-kv dd {
  margin: 0;
  word-break: break-all;
}

.detail-caps,
.detail-perms {
  list-style: none;
  margin: 0 0 var(--qz-s2);
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.detail-cap {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-sm);
  background: var(--qz-surface-2);
}

.detail-cap__name {
  font-weight: 600;
  font-size: var(--qz-fs-md);
}

.detail-cap__reason {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.detail-perm {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  font-size: var(--qz-fs-md);
}

.detail-perm__name {
  flex: 1;
}

.detail-empty {
  color: var(--qz-text-2);
  font-size: var(--qz-fs-md);
}

.detail-mode {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--qz-s2);
  margin-bottom: var(--qz-s2);
}

.detail-trust {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
}

.detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--qz-s2);
  margin-top: var(--qz-s3);
  margin-bottom: var(--qz-s2);
}

.remove-modal {
  width: 480px;
  max-width: calc(100vw - 48px);
}

.remove-modal__text {
  margin: 0;
  color: var(--qz-text-2);
  font-size: var(--qz-fs-md);
  line-height: 1.6;
}

.remove-modal__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--qz-s2);
}
</style>
