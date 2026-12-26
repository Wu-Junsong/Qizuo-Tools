<template>
  <div class="iis-tool">
    <div v-if="!isWindows" class="iis-tool__center">
      <n-empty description="IIS 管理仅支持 Windows" />
    </div>

    <template v-else>
      <!-- 状态栏 -->
      <div class="iis-tool__status">
        <template v-if="statusLoading">
          <n-tag size="small" :bordered="false">检测中…</n-tag>
        </template>
        <template v-else-if="status">
          <n-tag size="small" :bordered="false" :type="status.installed ? 'success' : 'default'">
            <template #icon>
              <n-icon :size="13" :component="status.installed ? CheckmarkOutline : WarningOutline" />
            </template>
            {{ status.installed ? `IIS ${status.version}` : 'IIS 未安装' }}
          </n-tag>
          <n-tag v-if="status.installed" size="small" :bordered="false" :type="serviceTagType(status.w3svc)">
            W3SVC {{ serviceStateLabel(status.w3svc) }}
          </n-tag>
          <n-tag v-if="status.installed" size="small" :bordered="false" :type="serviceTagType(status.was)">
            WAS {{ serviceStateLabel(status.was) }}
          </n-tag>
          <n-tag size="small" :bordered="false" :type="status.isAdmin ? 'success' : 'warning'">
            {{ status.isAdmin ? '管理员身份' : '非管理员（操作将弹 UAC）' }}
          </n-tag>
          <span v-if="status.installPath" class="iis-tool__status-path" :title="status.installPath">
            {{ status.installPath }}
          </span>
        </template>
        <n-button size="tiny" quaternary :loading="statusLoading || detailLoading" @click="refreshAll">
          <template #icon>
            <n-icon :size="13" :component="RefreshOutline" />
          </template>
          刷新
        </n-button>
      </div>

      <n-alert v-if="statusError" type="warning" :bordered="false" :title="statusError" />
      <n-alert
        v-if="queryError"
        type="warning"
        :bordered="false"
        :title="`IIS 配置查询失败：${queryError}`"
        description="查询应用池 / 模块 / 功能组件状态需要管理员权限。请点「刷新」并在弹出的 UAC 框中点「是」重试。"
      />
      <n-alert
        v-if="status && status.installed && !status.isAdmin"
        type="info"
        :bordered="false"
        title="查询 IIS 配置与管理操作需要管理员权限：首次执行时会弹出 UAC 确认框，请在弹窗中点「是」。"
      />

      <n-tabs v-model:value="activeTab" type="line" animated>
        <!-- ------------------------- 网站项目（部署 / 卸载） ------------------------- -->
        <n-tab-pane name="sites" tab="网站项目">
          <div class="iis-tool__card">
            <div class="iis-tool__card-title">部署网站项目</div>
            <div class="iis-tool__grid">
              <label class="iis-tool__field iis-tool__field--wide">
                <span>站点名称</span>
                <n-input v-model:value="siteForm.siteName" size="small" placeholder="如 MySite（不能含引号，不超过 64 字符）" />
              </label>
              <label class="iis-tool__field iis-tool__field--wide">
                <span>物理路径（项目目录）</span>
                <div class="iis-tool__path-row">
                  <n-input v-model:value="siteForm.physicalPath" size="small" placeholder="如 D:\www\mysite，或点右侧选择目录" />
                  <n-button size="small" secondary @click="choosePath">
                    <template #icon>
                      <n-icon :size="14" :component="FolderOpenOutline" />
                    </template>
                    选择目录
                  </n-button>
                </div>
              </label>
              <label class="iis-tool__field">
                <span>端口</span>
                <n-input-number v-model:value="siteForm.port" size="small" :min="1" :max="65535" :show-button="false" />
              </label>
              <label class="iis-tool__field">
                <span>主机名（可选）</span>
                <n-input v-model:value="siteForm.host" size="small" placeholder="留空绑定全部主机" />
              </label>
              <label class="iis-tool__field iis-tool__field--wide">
                <span>应用程序池</span>
                <n-radio-group v-model:value="siteForm.poolMode" size="small">
                  <n-radio-button value="new">新建应用池</n-radio-button>
                  <n-radio-button value="existing">使用现有</n-radio-button>
                </n-radio-group>
              </label>
              <template v-if="siteForm.poolMode === 'existing'">
                <label class="iis-tool__field iis-tool__field--wide">
                  <span>选择应用池</span>
                  <n-select
                    v-model:value="siteForm.appPoolName"
                    size="small"
                    :options="poolNameOptions"
                    :placeholder="pools.length === 0 ? '尚未加载到应用池，请先刷新' : '选择已存在的应用池'"
                  />
                </label>
              </template>
              <template v-else>
                <label class="iis-tool__field">
                  <span>新应用池名称</span>
                  <n-input v-model:value="siteForm.newPoolName" size="small" placeholder="默认与站点名称一致，可手动修改" />
                </label>
                <label class="iis-tool__field">
                  <span>CLR 版本</span>
                  <n-select v-model:value="siteForm.runtimeVersion" size="small" :options="runtimeOptions" />
                </label>
                <label class="iis-tool__field">
                  <span>托管管道模式</span>
                  <n-select v-model:value="siteForm.pipelineMode" size="small" :options="pipelineOptions" />
                </label>
                <label class="iis-tool__field">
                  <span>启用 32 位应用</span>
                  <n-switch v-model:value="siteForm.enable32Bit" size="small" />
                </label>
              </template>
            </div>
            <div class="iis-tool__row">
              <n-button type="primary" :loading="siteDeployBusy" :disabled="uninstallBusy" @click="askSiteDeploy">
                <template #icon>
                  <n-icon :size="15" :component="AddOutline" />
                </template>
                部署项目
              </n-button>
              <span v-if="siteDeployBusy" class="iis-tool__hint">正在部署… 请勿关闭窗口</span>
              <span v-else class="iis-tool__hint">站点已存在时会更新物理路径与应用池；部署需管理员授权（UAC）</span>
            </div>
            <n-alert
              v-if="siteDeployResult"
              :type="siteDeployResult.ok ? 'success' : 'error'"
              :bordered="false"
              :title="siteDeployResult.ok ? '部署完成' : '部署失败'"
            >
              <div class="iis-tool__log">
                <div v-for="line in siteDeployResult.lines" :key="line" class="iis-tool__log-row">
                  <span class="iis-tool__log-detail">{{ line }}</span>
                </div>
              </div>
            </n-alert>
          </div>

          <div class="iis-tool__row">
            <span class="iis-tool__hint">{{ sites.length }} 个站点</span>
          </div>

          <n-empty v-if="detailLoading && sites.length === 0" description="正在查询站点…（需要管理员授权）" class="iis-tool__empty" />
          <n-empty v-else-if="sites.length === 0" description="没有站点，先在上方部署一个项目" class="iis-tool__empty" />

          <div v-else class="iis-tool__table">
            <div class="iis-tool__thead iis-tool__thead--sites">
              <span>站点名称</span>
              <span>状态</span>
              <span>绑定</span>
              <span>应用池</span>
              <span>物理路径</span>
              <span>操作</span>
            </div>
            <div v-for="s in sites" :key="s.name" class="iis-tool__tr iis-tool__tr--sites">
              <span class="iis-tool__strong">{{ s.name }}</span>
              <span>
                <n-tag size="tiny" :bordered="false" :type="poolTagType(s.state)">
                  {{ siteStateLabel(s.state) }}
                </n-tag>
              </span>
              <span class="iis-tool__muted iis-tool__path" :title="s.bindings.join(' | ')">
                {{ s.bindings.join(' | ') || '—' }}
              </span>
              <span class="iis-tool__muted">{{ s.appPool || '—' }}</span>
              <span class="iis-tool__muted iis-tool__path" :title="s.physicalPath">{{ s.physicalPath || '—' }}</span>
              <span class="iis-tool__ops">
                <n-button
                  v-if="s.state === 'Started'"
                  size="tiny"
                  quaternary
                  :disabled="siteBusyName === s.name"
                  @click="siteAction(s, 'stop')"
                >
                  停止
                </n-button>
                <n-button
                  v-else
                  size="tiny"
                  quaternary
                  type="primary"
                  :disabled="siteBusyName === s.name"
                  @click="siteAction(s, 'start')"
                >
                  启动
                </n-button>
                <n-button
                  size="tiny"
                  quaternary
                  :disabled="siteBusyName === s.name || !siteUrl(s)"
                  @click="openSite(s)"
                >
                  打开
                </n-button>
                <n-button
                  size="tiny"
                  quaternary
                  :disabled="siteBusyName === s.name || !s.physicalPath"
                  @click="openSiteFolder(s)"
                >
                  文件夹
                </n-button>
                <n-button size="tiny" quaternary type="error" :disabled="siteBusyName === s.name" @click="askRemoveSite(s)">
                  卸载
                </n-button>
              </span>
            </div>
          </div>
        </n-tab-pane>

        <!-- ------------------------- IIS 环境（功能组件） ------------------------- -->
        <n-tab-pane name="deploy" tab="IIS 环境">
          <n-alert
            type="info"
            :bordered="false"
            title="此页部署 / 卸载的是 IIS 运行环境本身（Windows 功能组件）。部署网站项目请到「网站项目」页签。"
            class="iis-tool__env-tip"
          />
          <div class="iis-tool__row">
            <n-radio-group v-model:value="presetKey" size="small" @update:value="applyPreset">
              <n-radio-button value="core">核心（静态站点）</n-radio-button>
              <n-radio-button value="aspnet">ASP.NET（.NET Framework 4.x）</n-radio-button>
              <n-radio-button value="custom">自定义</n-radio-button>
            </n-radio-group>
          </div>

          <div class="iis-tool__groups">
            <div v-for="group in featureGroups" :key="group.name" class="iis-tool__group">
              <div class="iis-tool__group-name">{{ group.name }}</div>
              <div class="iis-tool__feature-grid">
                <n-checkbox
                  v-for="f in group.items"
                  :key="f.id"
                  v-model:checked="checkedMap[f.id]"
                  size="small"
                  class="iis-tool__feature"
                >
                  {{ f.label }}
                  <n-tag
                    v-if="featureStateOf(f.id)"
                    size="tiny"
                    :bordered="false"
                    :type="featureStateOf(f.id) === 'Enabled' ? 'success' : 'default'"
                  >
                    {{ featureStateLabel(featureStateOf(f.id)) }}
                  </n-tag>
                </n-checkbox>
              </div>
            </div>
          </div>

          <div class="iis-tool__row">
            <n-button type="primary" :loading="deployBusy" :disabled="selectedCount === 0 || uninstallBusy" @click="askDeploy">
              <template #icon>
                <n-icon :size="15" :component="AddOutline" />
              </template>
              部署选中的 {{ selectedCount }} 项
            </n-button>
            <n-button type="error" secondary :loading="uninstallBusy" :disabled="deployBusy || !status?.installed" @click="askUninstall">
              <template #icon>
                <n-icon :size="15" :component="TrashOutline" />
              </template>
              卸载 IIS
            </n-button>
            <span v-if="deployBusy" class="iis-tool__hint">DISM 正在执行… 已耗时 {{ elapsedText }}，请勿关闭窗口</span>
          </div>

          <n-alert
            v-if="deployResults.length > 0"
            :type="deployResults.every((r) => r.ok) ? 'success' : 'warning'"
            :bordered="false"
            :title="deployResults.every((r) => r.ok) ? '部署完成' : '部分组件部署失败'"
          >
            <div class="iis-tool__log">
              <div v-for="r in deployResults" :key="r.feature" class="iis-tool__log-row">
                <n-icon :size="13" :component="r.ok ? CheckmarkOutline : WarningOutline" :class="r.ok ? 'iis-tool__ok' : 'iis-tool__bad'" />
                <span class="iis-tool__log-id">{{ r.feature }}</span>
                <span v-if="r.ok && r.restartNeeded" class="iis-tool__log-warn">需要重启系统</span>
                <span v-else-if="r.ok" class="iis-tool__log-ok">完成</span>
                <span v-else class="iis-tool__log-detail" :title="r.detail">{{ r.detail }}</span>
              </div>
            </div>
          </n-alert>
        </n-tab-pane>

        <!-- ------------------------- 模块检查 ------------------------- -->
        <n-tab-pane name="modules" tab="模块检查">
          <div class="iis-tool__row">
            <n-input v-model:value="moduleSearch" size="small" placeholder="按模块名 / 路径过滤" clearable class="iis-tool__search">
              <template #prefix>
                <n-icon :size="14" :component="SearchOutline" />
              </template>
            </n-input>
            <span class="iis-tool__hint">
              {{ filteredModules.length }} / {{ modules.length }} 个全局模块
            </span>
          </div>

          <n-empty v-if="detailLoading && modules.length === 0" description="正在查询全局模块…（需要管理员授权）" class="iis-tool__empty" />
          <n-empty v-else-if="modules.length === 0" description="没有可显示的模块" class="iis-tool__empty" />

          <div v-else class="iis-tool__table">
            <div class="iis-tool__thead iis-tool__thead--modules">
              <span>模块名</span>
              <span>前置条件</span>
              <span>DLL 路径</span>
            </div>
            <div v-for="m in filteredModules" :key="m.name" class="iis-tool__tr iis-tool__tr--modules">
              <span class="iis-tool__strong">{{ m.name }}</span>
              <span class="iis-tool__muted">{{ m.preCondition || '—' }}</span>
              <span class="iis-tool__muted iis-tool__path" :title="m.image">{{ m.image || '—' }}</span>
            </div>
          </div>
        </n-tab-pane>

        <!-- ------------------------- 应用程序池 ------------------------- -->
        <n-tab-pane name="pools" tab="应用程序池">
          <div class="iis-tool__row">
            <n-button size="small" secondary @click="openCreate">
              <template #icon>
                <n-icon :size="15" :component="AddOutline" />
              </template>
              新建应用池
            </n-button>
            <span class="iis-tool__hint">{{ pools.length }} 个应用池</span>
          </div>

          <n-empty v-if="detailLoading && pools.length === 0" description="正在查询应用程序池…（需要管理员授权）" class="iis-tool__empty" />
          <n-empty v-else-if="pools.length === 0" description="没有应用程序池" class="iis-tool__empty" />

          <div v-else class="iis-tool__table">
            <div class="iis-tool__thead iis-tool__thead--pools">
              <span>名称</span>
              <span>状态</span>
              <span>CLR</span>
              <span>管道</span>
              <span>标识</span>
              <span>32 位</span>
              <span>操作</span>
            </div>
            <div v-for="p in pools" :key="p.name" class="iis-tool__tr iis-tool__tr--pools">
              <span class="iis-tool__strong">{{ p.name }}</span>
              <span>
                <n-tag size="tiny" :bordered="false" :type="poolTagType(p.state)">
                  {{ poolStateLabel(p.state) }}
                </n-tag>
              </span>
              <span class="iis-tool__muted">{{ p.runtimeVersion || '无托管' }}</span>
              <span class="iis-tool__muted">{{ p.pipelineMode === 'Integrated' ? '集成' : '经典' }}</span>
              <span class="iis-tool__muted iis-tool__path" :title="identityText(p)">
                {{ identityShort(p) }}
              </span>
              <span class="iis-tool__muted">{{ p.enable32Bit ? '是' : '否' }}</span>
              <span class="iis-tool__ops">
                <n-button
                  v-if="p.state === 'Started'"
                  size="tiny"
                  quaternary
                  :disabled="poolBusyName === p.name"
                  @click="poolAction(p, 'stop')"
                >
                  停止
                </n-button>
                <n-button
                  v-else
                  size="tiny"
                  quaternary
                  type="primary"
                  :disabled="poolBusyName === p.name"
                  @click="poolAction(p, 'start')"
                >
                  启动
                </n-button>
                <n-button
                  v-if="p.state === 'Started'"
                  size="tiny"
                  quaternary
                  :disabled="poolBusyName === p.name"
                  @click="poolAction(p, 'recycle')"
                >
                  回收
                </n-button>
                <n-button size="tiny" quaternary :disabled="poolBusyName === p.name" @click="openEdit(p)">
                  <template #icon>
                    <n-icon :size="13" :component="CreateOutline" />
                  </template>
                  编辑
                </n-button>
                <n-button size="tiny" quaternary type="error" :disabled="poolBusyName === p.name" @click="askDeletePool(p)">
                  删除
                </n-button>
              </span>
            </div>
          </div>
        </n-tab-pane>
      </n-tabs>

      <!-- ------------------------- 确认弹窗 ------------------------- -->
      <n-modal
        v-model:show="confirm.show"
        preset="dialog"
        type="warning"
        :title="confirm.title"
        :content="confirm.content"
        :positive-text="confirm.okText"
        negative-text="取消"
        :loading="confirmBusy"
        @positive-click="confirm.onConfirm"
      />

      <!-- ------------------------- 编辑 / 新建弹窗 ------------------------- -->
      <n-modal v-model:show="editVisible" preset="card" :title="editingPool ? `编辑应用池：${editingPool.name}` : '新建应用池'" class="iis-tool__modal">
        <div class="iis-tool__grid">
          <label v-if="editIsCreate" class="iis-tool__field iis-tool__field--wide">
            <span>应用池名称</span>
            <n-input v-model:value="newPoolName" size="small" placeholder="如 SiteAppPool（不能含引号，不超过 64 字符）" />
          </label>
          <label class="iis-tool__field">
            <span>CLR 版本</span>
            <n-select v-model:value="form.runtimeVersion" size="small" :options="runtimeOptions" />
          </label>
          <label class="iis-tool__field">
            <span>托管管道模式</span>
            <n-select v-model:value="form.pipelineMode" size="small" :options="pipelineOptions" />
          </label>
          <label class="iis-tool__field">
            <span>标识类型</span>
            <n-select v-model:value="form.identityType" size="small" :options="identityOptions" />
          </label>
          <label class="iis-tool__field">
            <span>启用 32 位应用</span>
            <n-switch v-model:value="form.enable32Bit" size="small" />
          </label>
          <label class="iis-tool__field">
            <span>自动启动</span>
            <n-switch v-model:value="form.autoStart" size="small" />
          </label>
          <template v-if="form.identityType === 'SpecificUser'">
            <label class="iis-tool__field">
              <span>用户名（DOMAIN\\user）</span>
              <n-input v-model:value="form.userName" size="small" placeholder="DOMAIN\\user" />
            </label>
            <label class="iis-tool__field">
              <span>密码</span>
              <n-input v-model:value="form.password" type="password" show-password-on="click" size="small" placeholder="留空表示不修改" />
            </label>
          </template>
        </div>
        <template #footer>
          <div class="iis-tool__row iis-tool__row--end">
            <n-button size="small" quaternary @click="editVisible = false">取消</n-button>
            <n-button size="small" type="primary" :loading="editSaving" @click="saveEdit">
              <template #icon>
                <n-icon :size="14" :component="SaveOutline" />
              </template>
              保存
            </n-button>
          </div>
        </template>
      </n-modal>
      <!-- ------------------------- 卸载网站项目弹窗 ------------------------- -->
      <n-modal v-model:show="removeSiteVisible" preset="dialog" type="warning" :loading="removeSiteBusy">
        <template #header>
          卸载网站项目
        </template>
        <div class="iis-tool__remove-body">
          <p>将下线并移除站点「{{ removingSite?.name }}」，站点配置与绑定会一并删除且不可恢复。</p>
          <p v-if="removingSite?.appPool" class="iis-tool__muted">
            站点使用的应用池：{{ removingSite.appPool }}
          </p>
          <n-checkbox v-model:checked="removeSiteAlsoPool" size="small">
            同时删除应用池「{{ removingSite?.appPool }}」（仅当没有其他站点使用时才会真正删除）
          </n-checkbox>
        </div>
        <template #action>
          <n-button size="small" quaternary @click="removeSiteVisible = false">取消</n-button>
          <n-button size="small" type="error" :loading="removeSiteBusy" @click="runSiteRemove">卸载站点</n-button>
        </template>
      </n-modal>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  AddOutline,
  CheckmarkOutline,
  CreateOutline,
  FolderOpenOutline,
  NAlert,
  NButton,
  NCheckbox,
  NEmpty,
  NIcon,
  NInput,
  NInputNumber,
  NModal,
  NRadioButton,
  NRadioGroup,
  NSelect,
  NSwitch,
  NTabPane,
  NTabs,
  NTag,
  RefreshOutline,
  SaveOutline,
  SearchOutline,
  TrashOutline,
  WarningOutline
} from '@qizuo/ui'
import { PermissionDeniedError } from '@qizuo/plugin-sdk'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import {
  buildIisDeployScript,
  buildIisPoolActionScript,
  buildIisPoolCreateScript,
  buildIisPoolEditScript,
  buildIisQueryScript,
  buildIisSiteActionScript,
  buildIisSiteDeployScript,
  buildIisSiteRemoveScript,
  buildIisStatusScript,
  buildIisUninstallScript,
  extractQueryData,
  featureStateLabel,
  IIS_FEATURE_OPTIONS,
  IIS_IDENTITY_TYPES,
  IIS_PIPELINE_MODES,
  IIS_PRESETS,
  IIS_RUNTIME_VERSIONS,
  isKnownFeatureId,
  isValidIisPoolName,
  parseIisEnvelope,
  poolStateLabel,
  serviceStateLabel,
  siteStateLabel,
  siteUrlFromBindings,
  validatePoolPatch,
  validateSiteDeployOptions,
  type IisAppPool,
  type IisFeatureOption,
  type IisFeatureState,
  type IisGlobalModule,
  type IisIdentityType,
  type IisPipelineMode,
  type IisPoolAction,
  type IisPoolPatch,
  type IisRuntimeVersion,
  type IisSite,
  type IisSiteAction,
  type IisStatus
} from '@shared/toolkit/iis'

const ctx = useToolContext()
const toast = useToastStore()

const isWindows = navigator.platform.toLowerCase().includes('win') || /win/i.test(navigator.userAgent)

const activeTab = ref<'sites' | 'deploy' | 'modules' | 'pools'>('sites')

/* ------------------------------ 状态栏 ------------------------------ */

const statusLoading = ref(false)
const statusError = ref('')
const status = ref<IisStatus | null>(null)

/* ------------------------------ 综合查询 ------------------------------ */

const detailLoading = ref(false)
const queryError = ref('')
const sites = ref<IisSite[]>([])
const pools = ref<IisAppPool[]>([])
const modules = ref<IisGlobalModule[]>([])
const features = ref<IisFeatureState[]>([])

const QUERY_TIMEOUT_MS = 90_000
const DEPLOY_TIMEOUT_MS = 15 * 60_000

async function refreshStatus(): Promise<void> {
  statusLoading.value = true
  statusError.value = ''
  try {
    const res = await ctx.iis.execScript(buildIisStatusScript(), { timeoutMs: 30_000 })
    const env = parseIisEnvelope<IisStatus>(res.stdout)
    if (!env.ok) {
      statusError.value = env.error
      status.value = null
      return
    }
    status.value = env.data
  } catch (err) {
    statusError.value = describeError(err)
    status.value = null
  } finally {
    statusLoading.value = false
  }
}

async function loadDetail(): Promise<void> {
  detailLoading.value = true
  queryError.value = ''
  try {
    const res = await ctx.iis.execScript(buildIisQueryScript(), { timeoutMs: QUERY_TIMEOUT_MS, elevate: true })
    const env = parseIisEnvelope(res.stdout)
    if (!env.ok) {
      queryError.value = env.error
      return
    }
    const data = extractQueryData(env)
    sites.value = data.sites
    pools.value = data.pools
    modules.value = data.modules
    features.value = data.features
    syncCheckedFromFeatures()
  } catch (err) {
    queryError.value = describeError(err)
  } finally {
    detailLoading.value = false
  }
}

async function refreshAll(): Promise<void> {
  await refreshStatus()
  if (status.value?.installed) {
    await loadDetail()
  } else {
    sites.value = []
    pools.value = []
    modules.value = []
    features.value = []
  }
}

onMounted(() => {
  applyPreset()
  void refreshAll()
})

onBeforeUnmount(() => {
  stopElapsed()
})

function describeError(err: unknown): string {
  if (err instanceof PermissionDeniedError) {
    return err.message || '能力未授权'
  }
  return err instanceof Error ? err.message : '操作失败'
}

/* ------------------------------ 网站项目（部署 / 卸载） ------------------------------ */

const siteForm = reactive({
  siteName: '',
  physicalPath: '',
  port: 8080,
  host: '',
  poolMode: 'new' as 'existing' | 'new',
  appPoolName: '',
  newPoolName: '',
  runtimeVersion: 'v4.0' as IisRuntimeVersion,
  pipelineMode: 'Integrated' as IisPipelineMode,
  enable32Bit: false
})

/* 新应用池名称默认跟随站点名称；用户手动改过（或清空后重填）就不再覆盖 */
let lastAutoPoolName = ''
watch(
  () => [siteForm.siteName, siteForm.poolMode] as const,
  ([name, mode]) => {
    if (mode !== 'new') return
    const n = name.trim()
    if (!n) return
    if (siteForm.newPoolName === '' || siteForm.newPoolName === lastAutoPoolName) siteForm.newPoolName = n
    lastAutoPoolName = n
  }
)

const siteDeployBusy = ref(false)
const siteBusyName = ref('')
const siteDeployResult = ref<{ ok: boolean; lines: string[] } | null>(null)
const removeSiteVisible = ref(false)
const removeSiteBusy = ref(false)
const removeSiteAlsoPool = ref(false)
const removingSite = ref<IisSite | null>(null)

const poolNameOptions = computed(() => pools.value.map((p) => ({ label: p.name, value: p.name })))

async function choosePath(): Promise<void> {
  try {
    const dir = await ctx.file.openDirectory()
    if (dir?.path) {
      siteForm.physicalPath = dir.path
    }
  } catch (err) {
    toast.push(describeError(err), 'error')
  }
}

function askSiteDeploy(): void {
  const opts = {
    siteName: siteForm.siteName.trim(),
    physicalPath: siteForm.physicalPath.trim(),
    port: siteForm.port,
    host: siteForm.host.trim(),
    appPoolName: (siteForm.poolMode === 'new' ? siteForm.newPoolName : siteForm.appPoolName).trim(),
    createPool: siteForm.poolMode === 'new',
    poolPatch:
      siteForm.poolMode === 'new'
        ? {
            runtimeVersion: siteForm.runtimeVersion,
            pipelineMode: siteForm.pipelineMode,
            enable32Bit: siteForm.enable32Bit
          }
        : undefined
  }
  const invalid = validateSiteDeployOptions(opts)
  if (invalid) {
    toast.push(invalid, 'error')
    return
  }
  const existed = sites.value.some((s) => s.name === opts.siteName)
  confirm.title = existed ? `更新站点：${opts.siteName}` : `部署站点：${opts.siteName}`
  confirm.content = existed
    ? `站点「${opts.siteName}」已存在，将更新其物理路径与应用池为 ${opts.physicalPath} / ${opts.appPoolName}，并尝试启动站点。继续吗？`
    : `将${opts.createPool ? `新建应用池「${opts.appPoolName}」并` : ''}创建站点「${opts.siteName}」，指向 ${opts.physicalPath}，监听端口 ${opts.port}。继续吗？`
  confirm.okText = existed ? '更新站点' : '部署站点'
  confirm.onConfirm = () => {
    void runSiteDeploy(opts)
    return Promise.resolve(true)
  }
  confirm.show = true
}

async function runSiteDeploy(opts: {
  siteName: string
  physicalPath: string
  port: number
  host: string
  appPoolName: string
  createPool: boolean
  poolPatch?: { runtimeVersion: IisRuntimeVersion; pipelineMode: IisPipelineMode; enable32Bit: boolean }
}): Promise<void> {
  siteDeployBusy.value = true
  siteDeployResult.value = null
  try {
    const res = await ctx.iis.execScript(buildIisSiteDeployScript(opts), { timeoutMs: QUERY_TIMEOUT_MS, elevate: true })
    const env = parseIisEnvelope<{
      created: boolean
      updated: boolean
      poolCreated: boolean
      poolExisted?: boolean
      applied?: unknown
      errors?: unknown
    }>(res.stdout)
    if (!env.ok) {
      siteDeployResult.value = { ok: false, lines: [env.error] }
      toast.push(`部署失败：${env.error}`, 'error')
      return
    }
    const d = env.data ?? ({} as Record<string, unknown>)
    const errors = Array.isArray(d.errors) ? (d.errors as string[]) : d.errors ? [String(d.errors)] : []
    const lines: string[] = []
    if (d.poolCreated) lines.push(`已新建应用池 ${opts.appPoolName}`)
    if (d.poolExisted) lines.push(`应用池 ${opts.appPoolName} 已存在，直接复用`)
    if (d.updated) lines.push(`站点 ${opts.siteName} 已存在，已更新物理路径与应用池`)
    if (d.created) lines.push(`已创建站点 ${opts.siteName}（端口 ${opts.port}${opts.host ? `，主机名 ${opts.host}` : ''}）`)
    lines.push(...errors.map((e) => `警告：${e}`))
    if (lines.length === 0) lines.push('操作完成')
    const ok = env.ok && errors.length === 0
    siteDeployResult.value = { ok, lines }
    toast.push(ok ? '部署完成' : '部署完成，但有警告', ok ? 'success' : 'error')
    await loadDetail()
  } catch (err) {
    siteDeployResult.value = { ok: false, lines: [describeError(err)] }
    toast.push(describeError(err), 'error')
  } finally {
    siteDeployBusy.value = false
  }
}

function siteAction(s: IisSite, action: IisSiteAction): Promise<void> {
  siteBusyName.value = s.name
  return execIis(buildIisSiteActionScript(s.name, action), `站点${action === 'start' ? '启动' : '停止'}`)
    .then(() => {
      toast.push(`已${action === 'start' ? '启动' : '停止'}站点 ${s.name}`, 'success')
      return loadDetail()
    })
    .catch((err) => toast.push(describeError(err), 'error'))
    .finally(() => {
      siteBusyName.value = ''
    })
}

function siteUrl(s: IisSite): string {
  return siteUrlFromBindings(s.bindings)
}

function openSite(s: IisSite): void {
  const url = siteUrl(s)
  if (!url) return
  ctx.shell.openExternal(url).catch((err) => toast.push(describeError(err), 'error'))
}

/** 打开站点部署文件夹（资源管理器打开物理路径） */
function openSiteFolder(s: IisSite): void {
  const p = s.physicalPath.trim()
  if (!p) return
  ctx.shell.openPath(p).catch((err) => toast.push(describeError(err), 'error'))
}

function askRemoveSite(s: IisSite): void {
  removingSite.value = s
  removeSiteAlsoPool.value = false
  removeSiteVisible.value = true
}

async function runSiteRemove(): Promise<void> {
  const target = removingSite.value
  if (!target) return
  removeSiteBusy.value = true
  try {
    const res = await ctx.iis.execScript(
      buildIisSiteRemoveScript({
        siteName: target.name,
        removePool: removeSiteAlsoPool.value,
        poolName: target.appPool
      }),
      { timeoutMs: QUERY_TIMEOUT_MS, elevate: true }
    )
    const env = parseIisEnvelope<{ poolError?: string; poolKept?: boolean }>(res.stdout)
    if (!env.ok) {
      toast.push(`卸载失败：${env.error}`, 'error')
      return
    }
    if (env.data?.poolError) {
      toast.push(`站点已卸载，但应用池删除失败：${env.data.poolError}`, 'error')
    } else if (env.data?.poolKept) {
      toast.push(`站点已卸载；应用池 ${target.appPool} 仍被其他站点使用，已保留`, 'success')
    } else {
      toast.push(`已卸载站点 ${target.name}`, 'success')
    }
    removeSiteVisible.value = false
    await loadDetail()
  } catch (err) {
    toast.push(describeError(err), 'error')
  } finally {
    removeSiteBusy.value = false
  }
}

/* ------------------------------ IIS 环境（功能组件部署 / 卸载） ------------------------------ */

type PresetKey = keyof typeof IIS_PRESETS | 'custom'

const presetKey = ref<PresetKey>('core')
const checkedMap = reactive<Record<string, boolean>>({})
const deployBusy = ref(false)
const uninstallBusy = ref(false)
const deployResults = ref<DeployResult[]>([])

interface DeployResult {
  feature: string
  ok: boolean
  restartNeeded: boolean
  detail: string
}

const featureGroups = computed(() => {
  const groups = new Map<string, IisFeatureOption[]>()
  for (const f of IIS_FEATURE_OPTIONS) {
    const list = groups.get(f.group) ?? []
    list.push(f)
    groups.set(f.group, list)
  }
  return Array.from(groups.entries()).map(([name, items]) => ({ name, items }))
})

const selectedFeatures = computed(() => IIS_FEATURE_OPTIONS.filter((f) => checkedMap[f.id]).map((f) => f.id))
const selectedCount = computed(() => selectedFeatures.value.length)

function applyPreset(): void {
  if (presetKey.value === 'custom') return
  const ids = IIS_PRESETS[presetKey.value].features
  for (const f of IIS_FEATURE_OPTIONS) {
    checkedMap[f.id] = ids.includes(f.id)
  }
}

function syncCheckedFromFeatures(): void {
  // 勾选状态是「要部署什么」的独立选择，不跟随查询结果；
  // 只在首次查询后把预设之外已启用的组件补勾上，减少部署时重复操作
  if (Object.keys(checkedMap).length === 0) return
}

function featureLabel(id: string): string {
  return IIS_FEATURE_OPTIONS.find((f) => f.id === id)?.label ?? id
}

function featureStateOf(id: string): string {
  return features.value.find((f) => f.id === id)?.state ?? ''
}

/* ------------------------------ 部署执行 ------------------------------ */

const confirm = reactive({
  show: false,
  title: '',
  content: '',
  okText: '确定',
  onConfirm: () => Promise.resolve(true)
})
const confirmBusy = ref(false)

let elapsedTimer: ReturnType<typeof setInterval> | null = null
const elapsedSeconds = ref(0)

const elapsedText = computed(() => {
  const s = elapsedSeconds.value
  if (s < 60) return `${s} 秒`
  return `${Math.floor(s / 60)} 分 ${s % 60} 秒`
})

function startElapsed(): void {
  elapsedSeconds.value = 0
  elapsedTimer = setInterval(() => {
    elapsedSeconds.value += 1
  }, 1000)
}

function stopElapsed(): void {
  if (elapsedTimer) {
    clearInterval(elapsedTimer)
    elapsedTimer = null
  }
}

function askDeploy(): void {
  const ids = selectedFeatures.value.filter((id) => isKnownFeatureId(id))
  if (ids.length === 0) return
  confirm.title = '部署 IIS 功能组件'
  confirm.content =
    `将启用 ${ids.length} 个功能组件（${ids.slice(0, 4).map(featureLabel).join('、')}…）。` +
    'DISM 部署通常需要几分钟，期间会弹出 UAC 授权框且系统可能变慢。继续吗？'
  confirm.okText = '开始部署'
  confirm.onConfirm = () => {
    void runDeploy(ids)
    return Promise.resolve(true)
  }
  confirm.show = true
}

async function runDeploy(ids: string[]): Promise<void> {
  deployBusy.value = true
  deployResults.value = []
  startElapsed()
  try {
    const res = await ctx.iis.execScript(buildIisDeployScript(ids), { timeoutMs: DEPLOY_TIMEOUT_MS, elevate: true })
    const env = parseIisEnvelope<{ results: unknown; restartNeeded: boolean }>(res.stdout)
    if (!env.ok) {
      toast.push(`部署失败：${env.error}`, 'error')
      return
    }
    const results = Array.isArray(env.data?.results) ? env.data.results : env.data?.results ? [env.data.results] : []
    deployResults.value = (results as Record<string, unknown>[]).map((r) => ({
      feature: String(r.feature ?? ''),
      ok: r.ok === true,
      restartNeeded: r.restartNeeded === true,
      detail: String(r.detail ?? '')
    }))
    const failed = deployResults.value.filter((r) => !r.ok)
    if (deployResults.value.every((r) => r.ok)) {
      toast.push('部署完成', 'success')
    } else {
      toast.push(`${failed.length} 个组件部署失败`, 'error')
    }
    await refreshStatus()
    await loadDetail()
  } catch (err) {
    toast.push(describeError(err), 'error')
  } finally {
    stopElapsed()
    deployBusy.value = false
  }
}

function askUninstall(): void {
  confirm.title = '卸载 IIS'
  confirm.content =
    '将移除 IIS（WebServerRole），全部站点、应用程序池与模块配置会一并删除且不可恢复。' +
    '服务器上的网站会立即下线。确定继续吗？'
  confirm.okText = '卸载 IIS'
  confirm.onConfirm = () => {
    void runUninstall()
    return Promise.resolve(true)
  }
  confirm.show = true
}

async function runUninstall(): Promise<void> {
  uninstallBusy.value = true
  startElapsed()
  try {
    const res = await ctx.iis.execScript(buildIisUninstallScript(), { timeoutMs: DEPLOY_TIMEOUT_MS, elevate: true })
    const env = parseIisEnvelope<{ restartNeeded: boolean }>(res.stdout)
    if (!env.ok) {
      toast.push(`卸载失败：${env.error}`, 'error')
      return
    }
    toast.push(env.data?.restartNeeded ? '卸载完成，需要重启系统生效' : '卸载完成', 'success')
    await refreshAll()
  } catch (err) {
    toast.push(describeError(err), 'error')
  } finally {
    stopElapsed()
    uninstallBusy.value = false
  }
}

/* ------------------------------ 模块检查 ------------------------------ */

const moduleSearch = ref('')

const filteredModules = computed(() => {
  const kw = moduleSearch.value.trim().toLowerCase()
  if (!kw) return modules.value
  return modules.value.filter(
    (m) => m.name.toLowerCase().includes(kw) || m.image.toLowerCase().includes(kw)
  )
})

/* ------------------------------ 应用程序池 ------------------------------ */

const poolBusyName = ref('')
const editVisible = ref(false)
const editSaving = ref(false)
const editingPool = ref<IisAppPool | null>(null)
const editIsCreate = ref(false)
const newPoolName = ref('')

const form = reactive<{
  runtimeVersion: IisRuntimeVersion
  pipelineMode: IisPipelineMode
  identityType: IisIdentityType
  userName: string
  password: string
  enable32Bit: boolean
  autoStart: boolean
}>({
  runtimeVersion: 'v4.0',
  pipelineMode: 'Integrated',
  identityType: 'ApplicationPoolIdentity',
  userName: '',
  password: '',
  enable32Bit: false,
  autoStart: true
})

const runtimeOptions = IIS_RUNTIME_VERSIONS.map((v) => ({ label: v || '无托管代码', value: v }))
const pipelineOptions = IIS_PIPELINE_MODES.map((v) =>
  v === 'Integrated' ? { label: '集成（Integrated）', value: v } : { label: '经典（Classic）', value: v }
)
const identityOptions = [
  { label: '应用程序池标识', value: 'ApplicationPoolIdentity' },
  { label: '本地系统', value: 'LocalSystem' },
  { label: '本地服务', value: 'LocalService' },
  { label: '网络服务', value: 'NetworkService' },
  { label: '自定义账户', value: 'SpecificUser' }
]

function identityText(p: IisAppPool): string {
  if (p.identityType === 'SpecificUser') return p.userName || '自定义账户（未设置用户名）'
  return identityOptions.find((o) => o.value === p.identityType)?.label ?? p.identityType
}

function identityShort(p: IisAppPool): string {
  if (p.identityType === 'SpecificUser') return p.userName || '自定义'
  if (p.identityType === 'ApplicationPoolIdentity') return '应用池标识'
  if (p.identityType === 'LocalSystem') return '本地系统'
  if (p.identityType === 'LocalService') return '本地服务'
  if (p.identityType === 'NetworkService') return '网络服务'
  return p.identityType
}

function poolTagType(state: string): 'success' | 'default' | 'warning' {
  if (state === 'Started') return 'success'
  if (state === 'Stopped') return 'default'
  return 'warning'
}

function serviceTagType(state: string): 'success' | 'default' | 'warning' {
  if (state === 'Running') return 'success'
  if (state === 'NotInstalled') return 'default'
  return 'warning'
}

function openEdit(p: IisAppPool): void {
  editingPool.value = p
  editIsCreate.value = false
  form.runtimeVersion = (IIS_RUNTIME_VERSIONS as readonly string[]).includes(p.runtimeVersion)
    ? (p.runtimeVersion as IisRuntimeVersion)
    : ''
  form.pipelineMode = p.pipelineMode === 'Classic' ? 'Classic' : 'Integrated'
  form.identityType = (IIS_IDENTITY_TYPES as readonly string[]).includes(p.identityType)
    ? (p.identityType as IisIdentityType)
    : 'ApplicationPoolIdentity'
  form.userName = p.userName
  form.password = ''
  form.enable32Bit = p.enable32Bit
  form.autoStart = p.autoStart
  editVisible.value = true
}

function openCreate(): void {
  editingPool.value = null
  editIsCreate.value = true
  newPoolName.value = ''
  form.runtimeVersion = 'v4.0'
  form.pipelineMode = 'Integrated'
  form.identityType = 'ApplicationPoolIdentity'
  form.userName = ''
  form.password = ''
  form.enable32Bit = false
  form.autoStart = true
  editVisible.value = true
}

function saveEdit(): Promise<void> {
  if (editIsCreate.value) {
    const name = newPoolName.value.trim()
    if (!isValidIisPoolName(name)) {
      toast.push('应用池名称不合法（不能含引号 / 换行，不超过 64 字符）', 'error')
      return Promise.resolve()
    }
    return runPoolCreate(name)
  }
  const target = editingPool.value
  if (!target) return Promise.resolve()
  return runPoolEdit(target.name)
}

async function runPoolCreate(name: string): Promise<void> {
  const patch = currentPatch(true)
  const patchError = validatePoolPatch(patch)
  if (patchError) {
    toast.push(patchError, 'error')
    return
  }
  editSaving.value = true
  try {
    await execIis(buildIisPoolCreateScript(name, patch), '新建应用池')
    editVisible.value = false
    toast.push(`已新建应用池 ${name}`, 'success')
    await loadDetail()
  } catch (err) {
    toast.push(describeError(err), 'error')
  } finally {
    editSaving.value = false
  }
}

async function runPoolEdit(name: string): Promise<void> {
  const patch = currentPatch(false)
  const patchError = validatePoolPatch(patch)
  if (patchError) {
    toast.push(patchError, 'error')
    return
  }
  editSaving.value = true
  try {
    await execIis(buildIisPoolEditScript(name, patch), '保存应用池设置')
    editVisible.value = false
    toast.push('应用池设置已保存', 'success')
    await loadDetail()
  } catch (err) {
    toast.push(describeError(err), 'error')
  } finally {
    editSaving.value = false
  }
}

function currentPatch(isCreate: boolean): IisPoolPatch {
  const patch: IisPoolPatch = {
    runtimeVersion: form.runtimeVersion,
    pipelineMode: form.pipelineMode,
    identityType: form.identityType,
    enable32Bit: form.enable32Bit,
    autoStart: form.autoStart
  }
  if (form.identityType === 'SpecificUser') {
    patch.userName = form.userName.trim()
    if (isCreate || form.password.length > 0) {
      patch.password = form.password
    }
  }
  return patch
}

function askDeletePool(p: IisAppPool): void {
  confirm.title = `删除应用池：${p.name}`
  confirm.content = `将删除应用程序池「${p.name}」。使用该池的站点会一并下线（站点配置保留但无法启动）。确定删除吗？`
  confirm.okText = '删除'
  confirm.onConfirm = () => {
    void poolAction(p, 'delete')
    return Promise.resolve(true)
  }
  confirm.show = true
}

async function poolAction(p: IisAppPool, action: IisPoolAction): Promise<void> {
  poolBusyName.value = p.name
  try {
    await execIis(buildIisPoolActionScript(p.name, action), '应用池操作')
    const label = action === 'start' ? '启动' : action === 'stop' ? '停止' : action === 'recycle' ? '回收' : '删除'
    toast.push(`已${label}应用池 ${p.name}`, 'success')
    await loadDetail()
  } catch (err) {
    toast.push(describeError(err), 'error')
  } finally {
    poolBusyName.value = ''
  }
}

/** 执行 IIS 脚本并校验信封；失败时抛错（调用方 toast）。管理操作默认走管理员提权 */
async function execIis(script: string, label: string, timeoutMs = QUERY_TIMEOUT_MS): Promise<void> {
  const res = await ctx.iis.execScript(script, { timeoutMs, elevate: true })
  const env = parseIisEnvelope(res.stdout)
  if (!env.ok) {
    throw new Error(`${label}失败：${env.error}`)
  }
}
</script>

<style scoped>
.iis-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.iis-tool__center {
  display: flex;
  justify-content: center;
  padding: 48px 0;
}

.iis-tool__status {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.iis-tool__status-path {
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
  font-family: var(--qz-mono);
  word-break: break-all;
}

.iis-tool__row {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
  margin-bottom: var(--qz-s2);
  margin-top: var(--qz-s2);
}

.iis-tool__row--end {
  justify-content: flex-end;
  margin-bottom: 0;
}

.iis-tool__hint {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-3);
}

.iis-tool__search {
  max-width: 280px;
}

/* 功能组件勾选 */
.iis-tool__groups {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
  margin-bottom: var(--qz-s3);
}

.iis-tool__group-name {
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
  margin-bottom: var(--qz-s1);
}

.iis-tool__feature-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: var(--qz-s2) var(--qz-s3);
}

.iis-tool__feature {
  min-width: 0;
}

/* 表格 */
.iis-tool__table {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--qz-border);
  border-radius: 6px;
  overflow: hidden;
}

.iis-tool__thead {
  display: grid;
  gap: var(--qz-s2);
  padding: 6px 10px;
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
  background: var(--qz-fill-1);
}

.iis-tool__thead--modules {
  grid-template-columns: 200px 140px 1fr;
}

.iis-tool__thead--pools {
  grid-template-columns: minmax(120px, 1.4fr) 72px 72px 64px 120px 56px minmax(150px, auto);
  align-items: center;
}

.iis-tool__tr {
  display: grid;
  gap: var(--qz-s2);
  padding: 6px 10px;
  font-size: var(--qz-fs-sm);
  border-top: 1px solid var(--qz-border);
  align-items: center;
  min-width: 0;
}

.iis-tool__tr--modules {
  grid-template-columns: 200px 140px 1fr;
}

.iis-tool__tr--pools {
  grid-template-columns: minmax(120px, 1.4fr) 72px 72px 64px 120px 56px minmax(150px, auto);
}

.iis-tool__strong {
  color: var(--qz-text-1);
  font-weight: 500;
  word-break: break-all;
}

.iis-tool__muted {
  color: var(--qz-text-3);
  min-width: 0;
}

.iis-tool__path {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-xs);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.iis-tool__ops {
  display: flex;
  gap: 2px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.iis-tool__empty {
  padding: 24px 0;
}

/* 部署日志 */
.iis-tool__log {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 220px;
  overflow: auto;
}

.iis-tool__log-row {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  font-size: var(--qz-fs-sm);
  min-width: 0;
}

.iis-tool__log-id {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-xs);
}

.iis-tool__ok {
  color: var(--qz-success);
}

.iis-tool__bad {
  color: var(--qz-danger);
}

.iis-tool__log-ok {
  color: var(--qz-text-3);
}

.iis-tool__log-warn {
  color: var(--qz-warning);
  font-size: var(--qz-fs-xs);
}

.iis-tool__log-detail {
  color: var(--qz-text-3);
  font-size: var(--qz-fs-xs);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.iis-tool__modal {
  width: min(560px, calc(100vw - 48px));
}

/* 表单 */
.iis-tool__grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: var(--qz-s3);
}

.iis-tool__card {
  border: 1px solid var(--qz-border);
  border-radius: 6px;
  padding: var(--qz-s3);
  margin-bottom: var(--qz-s3);
}

.iis-tool__card-title {
  font-size: var(--qz-fs-sm);
  font-weight: 500;
  color: var(--qz-text-1);
  margin-bottom: var(--qz-s3);
}

.iis-tool__path-row {
  display: flex;
  gap: var(--qz-s2);
  align-items: center;
}

.iis-tool__path-row > .n-input {
  flex: 1;
}

.iis-tool__env-tip {
  margin-bottom: var(--qz-s2);
}

/* 站点表格 */
.iis-tool__thead--sites,
.iis-tool__tr--sites {
  grid-template-columns: minmax(110px, 1.1fr) 64px minmax(120px, 1fr) minmax(100px, 0.9fr) minmax(140px, 1.2fr) minmax(130px, auto);
}

.iis-tool__remove-body {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.iis-tool__remove-body p {
  margin: 0;
}

.iis-tool__field--wide {
  grid-column: 1 / -1;
}

.iis-tool__field {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s1);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}
</style>
