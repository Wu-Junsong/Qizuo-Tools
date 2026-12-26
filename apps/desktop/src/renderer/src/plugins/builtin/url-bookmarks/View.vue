<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import {
  AddOutline,
  CloudUploadOutline,
  CopyOutline,
  CreateOutline,
  DownloadOutline,
  LinkOutline,
  NButton,
  NDropdown,
  NEmpty,
  NIcon,
  NInput,
  NModal,
  NTooltip,
  NTree,
  NTreeSelect,
  TrashOutline
} from '@qizuo/ui'
import type { BrowserOption } from '@qizuo/plugin-sdk'
import { useToolContext } from '@/composables/useCapability'
import { confirmModal } from '@/services/confirm'
import { useToastStore } from '@/stores/toast'
import { copyText } from '@/utils/clipboard'
import {
  exportBookmarksHtml,
  mergeImported,
  parseBookmarksHtml,
  type BookmarkFolder,
  type BookmarkItem
} from './bookmarks-html'

/**
 * 网址收藏。
 *
 * 数据保存走 storage 能力（本地数据库）；打开网址走 shell 能力：
 * 宿主探测本机已安装浏览器，插件只传 browserId，拿不到可执行文件路径。
 * 浏览器在「打开」时选择（下拉菜单），收藏本身不绑定浏览器。
 *
 * 分类为多级树（parentId 串起来），收藏可以挂在任意分类下或保持未分类；
 * 「导入 / 导出」走浏览器通用的 Netscape Bookmark File（书签 HTML）格式。
 */

/** 树的虚拟根节点：全部收藏 / 未分类 */
const ALL_KEY = '__all__'
const NONE_KEY = '__none__'
/** 真实分类节点 key 前缀，避免与虚拟节点冲突 */
const FOLDER_PREFIX = 'f:'

interface FolderTreeNode {
  /** naive-ui 的树节点要求可带任意扩展字段 */
  [key: string]: unknown
  key: string
  label: string
  children?: FolderTreeNode[]
}

const ctx = useToolContext()
const toast = useToastStore()

const folders = ref<BookmarkFolder[]>([])
const items = ref<BookmarkItem[]>([])
const browsers = ref<BrowserOption[]>([])
const keyword = ref('')
const loading = ref(true)
const openingId = ref('')
const editingId = ref<string | null>(null)
const exporting = ref(false)
const importing = ref(false)

/** 左栏选中的节点 key（虚拟节点或分类） */
const selectedKey = ref<string>(ALL_KEY)
const expandedKeys = ref<Array<string | number>>([])

/* ------------------------------ 表单 ------------------------------ */

const fTitle = ref('')
const fUrl = ref('')
const fFolderId = ref<string | null>(null)

/** 「打开」下拉菜单：列出已探测到的浏览器 */
const browserMenu = computed(() =>
  browsers.value.map((b) => ({ label: b.isDefault ? `${b.name}（系统默认）` : b.name, key: b.id }))
)

/** 探测失败时的兜底（如 Linux 环境） */
const FALLBACK_BROWSERS: BrowserOption[] = [{ id: 'default', name: '系统默认浏览器', isDefault: true }]

/* ------------------------------ 分类树 ------------------------------ */

function folderKey(id: string): string {
  return `${FOLDER_PREFIX}${id}`
}

/** 节点 key → 分类 id；虚拟节点返回 null */
function keyToFolderId(key: string): string | null {
  return key.startsWith(FOLDER_PREFIX) ? key.slice(FOLDER_PREFIX.length) : null
}

const folderIndex = computed(() => new Map(folders.value.map((f) => [f.id, f])))

/** 当前选中的分类 id；选中虚拟节点时为 null */
const scopeFolderId = computed(() => keyToFolderId(selectedKey.value))

/** 分类自身 + 祖先链（从顶级到自身） */
function folderChain(id: string): BookmarkFolder[] {
  const chain: BookmarkFolder[] = []
  const seen = new Set<string>()
  let current = folderIndex.value.get(id)
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    chain.unshift(current)
    current = current.parentId ? folderIndex.value.get(current.parentId) : undefined
  }
  return chain
}

/** 「开发 / 前端」形式的分类路径 */
function folderPathLabel(id: string | null): string {
  if (!id) return '未分类'
  const chain = folderChain(id)
  return chain.length > 0 ? chain.map((f) => f.name).join(' / ') : '未分类'
}

/** 分类自身及其所有子孙分类的 id 集合 */
function descendantIds(id: string): Set<string> {
  const result = new Set<string>([id])
  let changed = true
  while (changed) {
    changed = false
    for (const folder of folders.value) {
      if (folder.parentId && result.has(folder.parentId) && !result.has(folder.id)) {
        result.add(folder.id)
        changed = true
      }
    }
  }
  return result
}

/** 分类树（真实分类部分），父子关系按 parentId 递归构建 */
const folderNodes = computed<FolderTreeNode[]>(() => {
  const ids = new Set(folders.value.map((f) => f.id))
  const childrenOf = new Map<string | null, BookmarkFolder[]>()
  for (const folder of folders.value) {
    // 父级丢失的坏数据按顶级处理
    const parentId =
      folder.parentId && folder.parentId !== folder.id && ids.has(folder.parentId)
        ? folder.parentId
        : null
    const list = childrenOf.get(parentId)
    if (list) list.push(folder)
    else childrenOf.set(parentId, [folder])
  }
  const build = (parentId: string | null): FolderTreeNode[] =>
    (childrenOf.get(parentId) ?? []).map((folder) => {
      const children = build(folder.id)
      return children.length > 0
        ? { key: folderKey(folder.id), label: folder.name, children }
        : { key: folderKey(folder.id), label: folder.name }
    })
  return build(null)
})

/** 左栏树：固定「全部收藏 / 未分类」+ 真实分类 */
const treeData = computed<FolderTreeNode[]>(() => [
  { key: ALL_KEY, label: '全部收藏' },
  { key: NONE_KEY, label: '未分类' },
  ...folderNodes.value
])

/** 表单里的分类选择（只能是真实分类，清空即未分类） */
const folderOptions = computed(() => folderNodes.value)

const selectedKeys = computed<Array<string | number>>(() => [selectedKey.value])

const scopeName = computed(() => {
  if (selectedKey.value === NONE_KEY) return '未分类'
  const id = scopeFolderId.value
  return id ? folderPathLabel(id) : '全部收藏'
})

function onSelectKeys(keys: Array<string | number>): void {
  // 支持再次点击取消选中：退回「全部收藏」
  selectedKey.value = keys.length > 0 ? String(keys[keys.length - 1]) : ALL_KEY
}

function onExpandKeys(keys: Array<string | number>): void {
  expandedKeys.value = keys
}

/** 展开某个分类所在层级（新建子分类后让新节点可见） */
function expandFolder(id: string | null): void {
  if (!id) return
  const key = folderKey(id)
  if (!expandedKeys.value.includes(key)) expandedKeys.value = [...expandedKeys.value, key]
}

/** 展开全部分类（首次加载 / 导入后） */
function expandAllFolders(): void {
  expandedKeys.value = folders.value.map((f) => folderKey(f.id))
}

/* ------------------------------ 过滤 ------------------------------ */

const filtered = computed(() => {
  let scoped = items.value
  if (selectedKey.value === NONE_KEY) {
    scoped = items.value.filter((i) => !i.folderId)
  } else {
    const id = scopeFolderId.value
    if (id) {
      // 选中分类时包含其所有子孙分类里的收藏
      const ids = descendantIds(id)
      scoped = items.value.filter((i) => i.folderId !== null && ids.has(i.folderId))
    }
  }
  const k = keyword.value.trim().toLowerCase()
  if (!k) return scoped
  return scoped.filter((i) => i.title.toLowerCase().includes(k) || i.url.toLowerCase().includes(k))
})

/** 补全协议头：只允许 http/https，其他协议不自动拼 https 前缀 */
function normalizeUrl(raw: string): string {
  const t = raw.trim()
  if (!t) return ''
  if (/^https?:\/\//i.test(t)) return t
  return `https://${t}`
}

/* ------------------------------ 读写 ------------------------------ */

/** 逐条校验：缺字段或类型不对的坏数据丢弃 */
function normalizeFolder(value: unknown): BookmarkFolder | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<BookmarkFolder>
  if (typeof v.id !== 'string' || typeof v.name !== 'string' || !v.name.trim()) return null
  return {
    id: v.id,
    name: v.name,
    // 旧数据没有 parentId：按顶级处理
    parentId: typeof v.parentId === 'string' && v.parentId !== v.id ? v.parentId : null
  }
}

/** 逐条校验：旧数据没有 folderId 时按未分类处理 */
function normalizeItem(value: unknown): BookmarkItem | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<BookmarkItem>
  if (typeof v.id !== 'string' || typeof v.title !== 'string' || typeof v.url !== 'string') return null
  return {
    id: v.id,
    title: v.title,
    url: v.url,
    folderId: typeof v.folderId === 'string' ? v.folderId : null,
    createdAt: typeof v.createdAt === 'number' ? v.createdAt : Date.now()
  }
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const [savedFolders, savedItems] = await Promise.all([
      ctx.storage.get<unknown>('folders'),
      ctx.storage.get<unknown>('items')
    ])
    const folderList = Array.isArray(savedFolders)
      ? savedFolders.map(normalizeFolder).filter((f): f is BookmarkFolder => f !== null)
      : []
    const folderIds = new Set(folderList.map((f) => f.id))
    // 父分类已被丢弃时退回顶级，避免出现孤立节点
    folders.value = folderList.map((f) =>
      f.parentId && !folderIds.has(f.parentId) ? { ...f, parentId: null } : f
    )
    const itemList = Array.isArray(savedItems)
      ? savedItems.map(normalizeItem).filter((i): i is BookmarkItem => i !== null)
      : []
    items.value = itemList.map((i) =>
      i.folderId && !folderIds.has(i.folderId) ? { ...i, folderId: null } : i
    )
    expandAllFolders()
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '读取收藏失败')
  } finally {
    loading.value = false
  }
}

async function loadBrowsers(): Promise<void> {
  try {
    const list = await ctx.shell.listBrowsers()
    browsers.value = list.length > 0 ? list : FALLBACK_BROWSERS
  } catch {
    browsers.value = FALLBACK_BROWSERS
  }
}

async function persistFolders(): Promise<boolean> {
  try {
    await ctx.storage.set('folders', folders.value)
    return true
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '保存分类失败')
    return false
  }
}

async function persistItems(): Promise<boolean> {
  try {
    await ctx.storage.set('items', items.value)
    return true
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '保存失败')
    return false
  }
}

/* ------------------------------ 分类增删改 ------------------------------ */

const folderModal = reactive({
  show: false,
  mode: 'create' as 'create' | 'rename',
  /** 重命名时的目标分类 */
  targetId: '',
  /** 新建时挂在哪个分类下（null = 顶级） */
  parentId: null as string | null,
  name: ''
})

const folderModalTitle = computed(() => {
  if (folderModal.mode === 'rename') return '重命名分类'
  return folderModal.parentId ? '新建子分类' : '新建分类'
})

function openCreateFolder(): void {
  folderModal.mode = 'create'
  folderModal.targetId = ''
  // 选中某个分类时建为它的子分类，否则建顶级分类
  folderModal.parentId = scopeFolderId.value
  folderModal.name = ''
  folderModal.show = true
}

function openRenameFolder(): void {
  const id = scopeFolderId.value
  const folder = id ? folderIndex.value.get(id) : undefined
  if (!id || !folder) return
  folderModal.mode = 'rename'
  folderModal.targetId = id
  folderModal.parentId = folder.parentId
  folderModal.name = folder.name
  folderModal.show = true
}

async function confirmFolderModal(): Promise<void> {
  const name = folderModal.name.trim()
  if (!name) {
    toast.error('分类名不能为空')
    return
  }
  const parentId = folderModal.parentId
  const duplicated = folders.value.some(
    (f) => (f.parentId ?? null) === parentId && f.id !== folderModal.targetId && f.name === name
  )
  if (duplicated) {
    toast.error('同一层级下已有同名分类')
    return
  }

  const prev = folders.value
  if (folderModal.mode === 'create') {
    const folder: BookmarkFolder = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      parentId
    }
    folders.value = [...folders.value, folder]
    folderModal.show = false
    if (!(await persistFolders())) {
      folders.value = prev
      return
    }
    expandFolder(parentId)
    selectedKey.value = folderKey(folder.id)
    toast.success('已新建分类')
    return
  }

  const targetId = folderModal.targetId
  folders.value = folders.value.map((f) => (f.id === targetId ? { ...f, name } : f))
  folderModal.show = false
  if (!(await persistFolders())) {
    folders.value = prev
    return
  }
  toast.success('已重命名分类')
}

/** 删除分类：级联删子分类，其中的收藏移到「未分类」 */
async function removeFolder(): Promise<void> {
  const id = scopeFolderId.value
  const folder = id ? folderIndex.value.get(id) : undefined
  if (!id || !folder) return
  const ids = descendantIds(id)
  const affected = items.value.filter((i) => i.folderId !== null && ids.has(i.folderId))
  const ok = await confirmModal({
    title: '删除分类',
    message: `确定删除分类「${folderPathLabel(id)}」及其 ${ids.size - 1} 个子分类吗？其中 ${affected.length} 条收藏会被移到「未分类」。`,
    confirmText: '删除',
    danger: true
  })
  if (!ok) return

  const prevFolders = folders.value
  const prevItems = items.value
  folders.value = folders.value.filter((f) => !ids.has(f.id))
  items.value = items.value.map((i) =>
    i.folderId && ids.has(i.folderId) ? { ...i, folderId: null } : i
  )
  if (fFolderId.value && ids.has(fFolderId.value)) fFolderId.value = null
  selectedKey.value = ALL_KEY

  const saved = (await persistFolders()) && (await persistItems())
  if (!saved) {
    folders.value = prevFolders
    items.value = prevItems
    return
  }
  toast.success('已删除分类')
}

/* ------------------------------ 收藏增删改 ------------------------------ */

function resetForm(): void {
  editingId.value = null
  fTitle.value = ''
  fUrl.value = ''
  // 新建时默认放到当前选中的分类里
  fFolderId.value = scopeFolderId.value
}

async function submit(): Promise<void> {
  const title = fTitle.value.trim()
  const url = normalizeUrl(fUrl.value)
  if (!title) {
    toast.error('请填写名称')
    return
  }
  if (!/^https?:\/\/\S+$/i.test(url)) {
    toast.error('网址格式不正确')
    return
  }
  // 分类可能已被删除，兜底为未分类
  const folderId = fFolderId.value && folderIndex.value.has(fFolderId.value) ? fFolderId.value : null

  const prev = items.value
  if (editingId.value) {
    items.value = items.value.map((i) =>
      i.id === editingId.value ? { ...i, title, url, folderId } : i
    )
  } else {
    const item: BookmarkItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title,
      url,
      folderId,
      createdAt: Date.now()
    }
    items.value = [item, ...items.value]
  }
  if (!(await persistItems())) {
    items.value = prev
    return
  }
  const wasEditing = editingId.value !== null
  resetForm()
  toast.success(wasEditing ? '已保存' : '已收藏')
}

function startEdit(item: BookmarkItem): void {
  editingId.value = item.id
  fTitle.value = item.title
  fUrl.value = item.url
  fFolderId.value = item.folderId
}

function onPickFolder(value: string | number | Array<string | number> | null): void {
  fFolderId.value = typeof value === 'string' ? value : null
}

async function remove(item: BookmarkItem): Promise<void> {
  const ok = await confirmModal({
    title: '删除收藏',
    message: `确定删除「${item.title}」吗？`,
    confirmText: '删除',
    danger: true
  })
  if (!ok) return
  const prev = items.value
  items.value = items.value.filter((i) => i.id !== item.id)
  if (!(await persistItems())) {
    items.value = prev
    return
  }
  if (editingId.value === item.id) resetForm()
  toast.success('已删除')
}

/* ------------------------------ 导入 / 导出 ------------------------------ */

const HTML_FILTERS = [{ name: 'HTML 书签文件', extensions: ['html', 'htm'] }]

/** 本地日期 YYYY-MM-DD（toISOString 用的是 UTC，跨时会差一天） */
function todayStamp(): string {
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

async function exportHtml(): Promise<void> {
  if (items.value.length === 0 && folders.value.length === 0) {
    toast.error('还没有可导出的收藏')
    return
  }
  exporting.value = true
  try {
    const html = exportBookmarksHtml(folders.value, items.value)
    const path = await ctx.file.saveFile({
      suggestedName: `bookmarks_${todayStamp()}.html`,
      data: new TextEncoder().encode(html),
      mime: 'text/html',
      filters: HTML_FILTERS
    })
    if (path) toast.success(`已导出 ${items.value.length} 条收藏、${folders.value.length} 个分类`)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '导出失败')
  } finally {
    exporting.value = false
  }
}

async function importHtml(): Promise<void> {
  importing.value = true
  try {
    const file = await ctx.file.openFile({ filters: HTML_FILTERS })
    if (!file) return

    let html = ''
    try {
      html = new TextDecoder('utf-8').decode(file.data)
    } catch {
      toast.error('文件不是 UTF-8 文本，无法解析为书签文件')
      return
    }

    const parsed = parseBookmarksHtml(html)
    if (parsed.items.length === 0 && parsed.folders.length === 0) {
      toast.error('没有解析到书签内容，请确认是浏览器导出的 HTML 书签文件')
      return
    }

    const merged = mergeImported(folders.value, items.value, parsed)
    const prevFolders = folders.value
    const prevItems = items.value
    folders.value = merged.folders
    items.value = merged.items
    const saved = (await persistFolders()) && (await persistItems())
    if (!saved) {
      folders.value = prevFolders
      items.value = prevItems
      return
    }
    expandAllFolders()
    toast.success(
      `导入 ${merged.addedItems} 条收藏、${merged.addedFolders} 个分类，跳过 ${merged.skipped} 条重复`
    )
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '导入失败')
  } finally {
    importing.value = false
  }
}

/* ------------------------------ 打开 / 复制 ------------------------------ */

/** 打开：browserId 由「打开」下拉菜单选择（'default' = 系统默认浏览器） */
async function open(item: BookmarkItem, browserId: string): Promise<void> {
  openingId.value = item.id
  try {
    await ctx.shell.openExternalWith(item.url, browserId)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '打开失败')
  } finally {
    openingId.value = ''
  }
}

async function copy(item: BookmarkItem): Promise<void> {
  const ok = await copyText(item.url)
  if (ok) toast.success('已复制链接')
  else toast.error('复制失败')
}

onMounted(async () => {
  await Promise.all([load(), loadBrowsers()])
})
</script>

<template>
  <div class="bm">
    <div class="bm__body">
      <!-- 左栏：分类树 -->
      <aside class="bm__side">
        <div class="bm__side-head">
          <span class="bm__card-title">分类</span>
          <div class="bm__side-tools">
            <n-tooltip trigger="hover">
              <template #trigger>
                <n-button size="tiny" quaternary @click="openCreateFolder">
                  <template #icon>
                    <n-icon :size="14" :component="AddOutline" />
                  </template>
                </n-button>
              </template>
              新建分类（选中分类时建为其子分类）
            </n-tooltip>
            <n-tooltip trigger="hover">
              <template #trigger>
                <n-button size="tiny" quaternary :disabled="!scopeFolderId" @click="openRenameFolder">
                  <template #icon>
                    <n-icon :size="14" :component="CreateOutline" />
                  </template>
                </n-button>
              </template>
              重命名选中的分类
            </n-tooltip>
            <n-tooltip trigger="hover">
              <template #trigger>
                <n-button size="tiny" quaternary :disabled="!scopeFolderId" @click="removeFolder">
                  <template #icon>
                    <n-icon :size="14" :component="TrashOutline" />
                  </template>
                </n-button>
              </template>
              删除选中的分类（子分类一并删除）
            </n-tooltip>
          </div>
        </div>
        <n-tree
          block-line
          :data="treeData"
          :selected-keys="selectedKeys"
          :expanded-keys="expandedKeys"
          @update:selected-keys="onSelectKeys"
          @update:expanded-keys="onExpandKeys"
        />
      </aside>

      <!-- 右栏：表单 + 列表 -->
      <div class="bm__main">
        <div class="bm__card">
          <div class="bm__card-title">{{ editingId ? '编辑收藏' : '添加收藏' }}</div>
          <div class="bm__form">
            <label class="bm__field">
              <span>名称</span>
              <n-input v-model:value="fTitle" size="small" placeholder="如 GitHub" />
            </label>
            <label class="bm__field bm__field--url">
              <span>网址</span>
              <n-input
                v-model:value="fUrl"
                size="small"
                placeholder="如 github.com（自动补 https://）"
                @keyup.enter="submit"
              />
            </label>
            <div class="bm__field bm__field--folder">
              <span>分类</span>
              <n-tree-select
                :value="fFolderId"
                size="small"
                :options="folderOptions"
                default-expand-all
                clearable
                placeholder="未分类"
                @update:value="onPickFolder"
              />
            </div>
            <div class="bm__actions">
              <n-button type="primary" size="small" @click="submit">
                <template #icon>
                  <n-icon :size="15" :component="editingId ? CreateOutline : AddOutline" />
                </template>
                {{ editingId ? '保存修改' : '添加收藏' }}
              </n-button>
              <n-button v-if="editingId" size="small" quaternary @click="resetForm">取消</n-button>
            </div>
          </div>
        </div>

        <div class="bm__card bm__card--list">
          <div class="bm__list-head">
            <div class="bm__card-title">{{ scopeName }}（{{ filtered.length }}）</div>
            <div class="bm__tools">
              <n-input
                v-model:value="keyword"
                size="small"
                class="bm__search"
                placeholder="搜索名称或网址"
                clearable
              />
              <n-button size="small" secondary :loading="importing" @click="importHtml">
                <template #icon>
                  <n-icon :size="14" :component="CloudUploadOutline" />
                </template>
                导入
              </n-button>
              <n-button size="small" secondary :loading="exporting" @click="exportHtml">
                <template #icon>
                  <n-icon :size="14" :component="DownloadOutline" />
                </template>
                导出
              </n-button>
            </div>
          </div>

          <n-empty
            v-if="!loading && filtered.length === 0"
            description="这里还没有收藏，在上方添加一个网址"
            class="bm__empty"
          />

          <ul v-else class="bm__list">
            <li v-for="item in filtered" :key="item.id" class="bm__item">
              <div class="bm__info">
                <div class="bm__line">
                  <span class="bm__title" :title="item.title">{{ item.title }}</span>
                  <span v-if="item.folderId" class="bm__path" :title="folderPathLabel(item.folderId)">
                    {{ folderPathLabel(item.folderId) }}
                  </span>
                </div>
                <span class="bm__url" :title="item.url">{{ item.url }}</span>
              </div>
              <div class="bm__ops">
                <n-dropdown
                  trigger="click"
                  :options="browserMenu"
                  placement="bottom-end"
                  @select="(key: string | number) => open(item, String(key))"
                >
                  <n-button size="tiny" type="primary" quaternary :loading="openingId === item.id">
                    <template #icon>
                      <n-icon :size="14" :component="LinkOutline" />
                    </template>
                    打开
                  </n-button>
                </n-dropdown>
                <n-button size="tiny" quaternary @click="copy(item)">
                  <template #icon>
                    <n-icon :size="14" :component="CopyOutline" />
                  </template>
                  复制
                </n-button>
                <n-button size="tiny" quaternary @click="startEdit(item)">
                  <template #icon>
                    <n-icon :size="14" :component="CreateOutline" />
                  </template>
                  编辑
                </n-button>
                <n-button size="tiny" quaternary type="error" @click="remove(item)">
                  <template #icon>
                    <n-icon :size="14" :component="TrashOutline" />
                  </template>
                  删除
                </n-button>
              </div>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <n-modal
      v-model:show="folderModal.show"
      preset="card"
      :title="folderModalTitle"
      style="width: 380px; max-width: 92vw"
    >
      <n-input
        v-model:value="folderModal.name"
        size="small"
        placeholder="如：开发"
        @keyup.enter="confirmFolderModal"
      />
      <template #footer>
        <div class="bm__modal-foot">
          <n-button size="small" quaternary @click="folderModal.show = false">取消</n-button>
          <n-button size="small" type="primary" @click="confirmFolderModal">确定</n-button>
        </div>
      </template>
    </n-modal>
  </div>
</template>

<style scoped>
.bm {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
  /* 撑满工具页可用高度：左栏分类树与右栏收藏列表各自独立滚动 */
  height: 100%;
  min-height: 0;
}

.bm__body {
  display: flex;
  flex: 1;
  align-items: stretch;
  gap: var(--qz-s3);
  min-height: 0;
  /* 子级超出时不撑高页面：滚动只发生在左栏树与右栏列表内部 */
  overflow: hidden;
}

.bm__side {
  display: flex;
  flex: 0 0 200px;
  flex-direction: column;
  gap: 6px;
  max-width: 200px;
  padding: var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  /* 分类树独立滚动，不跟随右侧列表 */
  overflow-y: auto;
  min-height: 0;
}

.bm__side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s2);
}

.bm__side-tools {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
}

.bm__main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--qz-s3);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.bm__card {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
  padding: var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
}

/* 列表卡占满剩余高度，内部列表滚动（表头与导入导出按钮固定） */
.bm__card--list {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.bm__card-title {
  font-size: var(--qz-fs-sm);
  font-weight: 600;
  color: var(--qz-text-2);
}

/* 表单与按钮同一行：flex 换行，宽度不够时按钮自然落到下一行 */
.bm__form {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--qz-s2);
}

.bm__field {
  display: flex;
  flex: 1 1 140px;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.bm__field--url {
  flex: 2 1 220px;
}

.bm__field--folder {
  flex: 1 1 140px;
}

.bm__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--qz-s2);
}

.bm__list-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s2);
}

.bm__tools {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
}

.bm__search {
  width: 200px;
}

.bm__empty {
  flex: 1;
  padding: var(--qz-s5) 0;
  overflow-y: auto;
}

/* 列表独立滚动：表头（范围名 / 搜索 / 导入导出）保持可见 */
.bm__list {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.bm__item {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  padding: 8px 4px;
  border-bottom: 1px solid var(--qz-border);
}

.bm__item:last-child {
  border-bottom: none;
}

.bm__info {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

/* 标题与分类同处第一行：分类靠后小字展示，避免每行占三行过高 */
.bm__line {
  display: flex;
  align-items: baseline;
  gap: var(--qz-s2);
  min-width: 0;
}

.bm__title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: var(--qz-fs-md);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bm__url {
  overflow: hidden;
  color: var(--qz-text-2);
  font-size: var(--qz-fs-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bm__path {
  flex: none;
  max-width: 40%;
  overflow: hidden;
  color: var(--qz-text-3);
  font-size: var(--qz-fs-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bm__ops {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
}

.bm__modal-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--qz-s2);
}

@media (max-width: 860px) {
  .bm__body {
    flex-direction: column;
    align-items: stretch;
  }

  .bm__side {
    flex: none;
    max-width: none;
    /* 窄屏上下堆叠：分类树限高，超出自身滚动 */
    max-height: 220px;
  }

  .bm__field,
  .bm__field--url,
  .bm__field--folder {
    flex: 1 1 100%;
  }
}
</style>
