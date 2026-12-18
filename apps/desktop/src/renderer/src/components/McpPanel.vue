<script setup lang="ts">
/**
 * MCP 设置面板：
 * 1. 对外——本机作为 MCP Server，把「声明支持 MCP 的插件」暴露给外部 MCP 客户端；
 * 2. 对内——配置外部 MCP Server，插件可通过 ctx.mcp.callTool() 调用它们的工具。
 */
import { computed, onActivated, onMounted, ref, watch } from 'vue'
import type { McpServerConfig, McpServerState, McpStatus, McpToolInfo } from '@qizuo/plugin-sdk'
import {
  NAlert,
  NButton,
  NCard,
  NEmpty,
  NInput,
  NModal,
  NPopconfirm,
  NSwitch,
  NTag
} from '@qizuo/ui'
import { mcpApi } from '@/services/api'
import { usePluginsStore } from '@/stores/plugins'
import { useToastStore } from '@/stores/toast'
import { copyText } from '@/utils/clipboard'

const toast = useToastStore()
const pluginsStore = usePluginsStore()

const status = ref<McpStatus | null>(null)
const tools = ref<McpToolInfo[]>([])
const servers = ref<McpServerState[]>([])
const loading = ref(false)
const testingId = ref<string | null>(null)

const editorOpen = ref(false)
const saving = ref(false)
const form = ref({ id: '', name: '', command: '', args: '', enabled: true })

/** 复制给 MCP 客户端的配置片段（Claude Desktop / Cursor / WorkBuddy 通用格式） */
const clientConfig = computed(() =>
  JSON.stringify(
    {
      mcpServers: {
        'qizuo-toolbox': {
          command: status.value?.command ?? 'node',
          args: status.value?.args ?? []
        }
      }
    },
    null,
    2
  )
)

const statusText: Record<McpServerState['status'], string> = {
  unknown: '未连接',
  connecting: '连接中',
  ready: '正常',
  error: '异常'
}

const statusTagType: Record<McpServerState['status'], 'default' | 'success' | 'error' | 'warning'> = {
  unknown: 'default',
  connecting: 'warning',
  ready: 'success',
  error: 'error'
}

async function refresh(): Promise<void> {
  loading.value = true
  try {
    const [s, t, list] = await Promise.all([
      mcpApi.status(),
      mcpApi.listTools(),
      mcpApi.listServers()
    ])
    status.value = s
    tools.value = t
    servers.value = list
  } catch {
    // api 已 Toast
  } finally {
    loading.value = false
  }
}

async function copyConfig(): Promise<void> {
  const ok = await copyText(clientConfig.value)
  if (ok) toast.success('客户端配置已复制')
  else toast.error('复制失败，请手动选择文本复制')
}

function openEditor(server?: McpServerState): void {
  if (server) {
    const cfg = server.config
    form.value = {
      id: cfg.id,
      name: cfg.name,
      command: cfg.command,
      args: cfg.args.join(' '),
      enabled: cfg.enabled
    }
  } else {
    form.value = { id: '', name: '', command: '', args: '', enabled: true }
  }
  editorOpen.value = true
}

async function saveServer(): Promise<void> {
  if (saving.value) return
  const id = form.value.id.trim()
  const name = form.value.name.trim()
  const command = form.value.command.trim()
  if (!/^[a-z][a-z0-9-]{2,31}$/.test(id)) {
    toast.error('ID 需以小写字母开头，仅含小写字母/数字/连字符，长度 3~32')
    return
  }
  if (!name) {
    toast.error('请填写名称')
    return
  }
  if (!command) {
    toast.error('请填写启动命令')
    return
  }
  saving.value = true
  try {
    const config: McpServerConfig = {
      id,
      name,
      transport: 'stdio',
      command,
      args: form.value.args.split(/\s+/).filter((a) => a.length > 0),
      enabled: form.value.enabled
    }
    servers.value = await mcpApi.upsertServer(config)
    editorOpen.value = false
    toast.success('已保存')
  } catch {
    // api 已 Toast
  } finally {
    saving.value = false
  }
}

async function removeServer(id: string): Promise<void> {
  try {
    servers.value = await mcpApi.removeServer(id)
    toast.success('已删除')
  } catch {
    // api 已 Toast
  }
}

async function testServer(id: string): Promise<void> {
  if (testingId.value) return
  testingId.value = id
  try {
    const state = await mcpApi.testServer(id)
    servers.value = await mcpApi.listServers()
    if (state.status === 'ready') toast.success(`连接正常，发现 ${state.tools.length} 个工具`)
    else toast.error(state.error ?? '连接失败')
  } catch {
    // api 已 Toast
  } finally {
    testingId.value = null
  }
}

onMounted(() => {
  void refresh()
})

// 面板被缓存复用时（如设置页与其它页来回切换）重新拉一次，避免显示过期数据
onActivated(() => {
  void refresh()
})

// 插件的安装 / 启停 / 信任状态变化后，宿主会重建 MCP 工具注册表，这里跟着刷新清单
watch(
  () => pluginsStore.revision,
  () => {
    void refresh()
  }
)
</script>

<template>
  <n-card size="small" class="settings-section">
    <h2 class="settings-section__title">MCP</h2>
    <p class="qz-hint">
      MCP（Model Context Protocol）让外部 AI 客户端（Claude Desktop、Cursor、WorkBuddy 等）
      直接调用本机的工具能力。插件在 manifest 里声明 <code>mcp.enabled</code> 后，其工具就会被登记到这里。
    </p>

    <!-- 对外：本机作为 MCP Server -->
    <div class="setting-row">
      <div class="setting-row__label">
        <span class="setting-row__name">
          本机 MCP 服务
          <span class="setting-row__badge">stdio</span>
        </span>
        <span class="setting-row__desc">
          已登记 {{ status?.toolCount ?? 0 }} 个工具 · 配置外部 MCP server {{ status?.serverCount ?? 0 }} 个
        </span>
      </div>
      <div class="setting-row__control">
        <n-button size="small" :loading="loading" @click="refresh">刷新</n-button>
      </div>
    </div>

    <div class="mcp-config">
      <div class="mcp-config__head">
        <span class="mcp-config__title">客户端配置（复制到 MCP 客户端即可使用）</span>
        <n-button size="small" @click="copyConfig">复制配置</n-button>
      </div>
      <pre class="mcp-config__code qz-mono">{{ clientConfig }}</pre>
    </div>

    <div class="mcp-list">
      <div class="mcp-list__title">已登记的 MCP 工具</div>
      <n-empty v-if="tools.length === 0" description="暂无工具：插件需在 manifest 中声明 mcp.enabled" size="small" />
      <div v-for="tool in tools" :key="tool.name" class="mcp-tool">
        <div class="mcp-tool__head">
          <code class="mcp-tool__name qz-mono">{{ tool.name }}</code>
          <n-tag v-if="tool.pluginId" size="small" :bordered="false">来自插件</n-tag>
        </div>
        <span class="mcp-tool__desc">{{ tool.description }}</span>
      </div>
    </div>

    <!-- 对内：外部 MCP Server -->
    <div class="setting-row">
      <div class="setting-row__label">
        <span class="setting-row__name">外部 MCP Server</span>
        <span class="setting-row__desc">
          配置后，插件可通过 ctx.mcp.callTool() 调用这些服务提供的工具（需在插件 manifest 声明 mcp 能力）
        </span>
      </div>
      <div class="setting-row__control">
        <n-button size="small" @click="openEditor()">新增…</n-button>
      </div>
    </div>

    <n-empty v-if="servers.length === 0" description="尚未配置外部 MCP Server" size="small" />
    <div v-for="server in servers" :key="server.config.id" class="mcp-server">
      <div class="mcp-server__head">
        <span class="mcp-server__name">{{ server.config.name }}</span>
        <n-tag size="small" :bordered="false" :type="statusTagType[server.status]">
          {{ statusText[server.status] }}
        </n-tag>
        <n-tag v-if="server.tools.length > 0" size="small" :bordered="false">
          {{ server.tools.length }} 个工具
        </n-tag>
      </div>
      <code class="mcp-server__cmd qz-mono">
        {{ server.config.command }} {{ server.config.args.join(' ') }}
      </code>
      <p v-if="server.error" class="mcp-server__error">{{ server.error }}</p>
      <div class="mcp-server__actions">
        <n-button size="tiny" :loading="testingId === server.config.id" @click="testServer(server.config.id)">
          测试连接
        </n-button>
        <n-button size="tiny" @click="openEditor(server)">编辑</n-button>
        <n-popconfirm positive-text="删除" negative-text="取消" @positive-click="removeServer(server.config.id)">
          <template #trigger>
            <n-button size="tiny" type="error">删除</n-button>
          </template>
          删除后该 MCP Server 将不可用，插件调用会失败
        </n-popconfirm>
      </div>
    </div>

    <n-modal
      :show="editorOpen"
      preset="card"
      title="外部 MCP Server"
      style="width: 480px; max-width: calc(100vw - 48px)"
      @update:show="editorOpen = $event"
    >
      <div class="mcp-form">
        <label class="mcp-form__label">ID</label>
        <n-input v-model:value="form.id" placeholder="如 my-docs（小写字母开头，3~32 位）" />
        <label class="mcp-form__label">名称</label>
        <n-input v-model:value="form.name" placeholder="如 文档检索" />
        <label class="mcp-form__label">启动命令</label>
        <n-input v-model:value="form.command" placeholder="如 npx 或 python" />
        <label class="mcp-form__label">参数（空格分隔）</label>
        <n-input v-model:value="form.args" placeholder="如 -y @some/mcp-server" />
        <label class="mcp-form__label">启用</label>
        <n-switch v-model:value="form.enabled" />
      </div>
      <n-alert v-if="!form.command" type="info" :bordered="false" class="mcp-form__tip">
        外部 MCP Server 以 stdio 方式启动，需要本机已安装对应的运行时（通常是 Node.js / Python）。
      </n-alert>
      <template #footer>
        <div class="mcp-form__actions">
          <n-button @click="editorOpen = false">取消</n-button>
          <n-button type="primary" :loading="saving" @click="saveServer">保存</n-button>
        </div>
      </template>
    </n-modal>
  </n-card>
</template>

<style scoped>
/* 与设置页一致的排版（面板是独立组件，scoped 样式不共享，故在此自带一份） */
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

.mcp-config {
  margin: var(--qz-s2) 0 var(--qz-s3);
  padding: var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface-2);
}

.mcp-config__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s2);
  margin-bottom: var(--qz-s2);
}

.mcp-config__title {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.mcp-config__code {
  margin: 0;
  padding: var(--qz-s2);
  border-radius: var(--qz-r-sm);
  background: var(--qz-surface);
  border: 1px solid var(--qz-border);
  font-size: var(--qz-fs-xs);
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 220px;
  overflow: auto;
}

.mcp-list__title {
  margin-bottom: var(--qz-s2);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.mcp-tool {
  padding: var(--qz-s2) 0;
  border-top: 1px solid var(--qz-border);
}

.mcp-tool__head {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
}

.mcp-tool__name {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text);
}

.mcp-tool__desc {
  display: block;
  margin-top: 2px;
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-2);
  line-height: 1.5;
}

.mcp-server {
  padding: var(--qz-s3) 0;
  border-top: 1px solid var(--qz-border);
}

.mcp-server__head {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
}

.mcp-server__name {
  font-size: var(--qz-fs-lg);
  color: var(--qz-text);
}

.mcp-server__cmd {
  display: block;
  margin-top: 4px;
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-2);
  word-break: break-all;
}

.mcp-server__error {
  margin: 4px 0 0;
  font-size: var(--qz-fs-xs);
  color: var(--qz-danger);
}

.mcp-server__actions {
  display: flex;
  gap: var(--qz-s2);
  margin-top: var(--qz-s2);
}

.mcp-form {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s1);
}

.mcp-form__label {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
  margin-top: var(--qz-s2);
}

.mcp-form__tip {
  margin-top: var(--qz-s3);
}

.mcp-form__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--qz-s2);
}
</style>
