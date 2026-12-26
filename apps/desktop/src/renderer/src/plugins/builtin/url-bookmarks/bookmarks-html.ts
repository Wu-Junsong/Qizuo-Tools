/**
 * 浏览器书签 HTML（Netscape Bookmark File）导出 / 导入。
 *
 * 只做纯数据转换：不依赖 Vue、Electron，也不直接操作 storage，便于单测。
 * 导出格式与 Chrome / Edge / Firefox 的「导出书签」文件保持一致，
 * 导入时兼容这几种浏览器的结构差异。
 */

/** 分类（文件夹）；parentId 为 null 表示顶级分类，可无限层级 */
export interface BookmarkFolder {
  id: string
  name: string
  parentId: string | null
}

/** 收藏条目；folderId 为 null 表示未分类 */
export interface BookmarkItem {
  id: string
  title: string
  url: string
  folderId: string | null
  createdAt: number
}

/** 解析出的文件夹：path 为「父/子」形式的完整路径 */
export interface ImportedFolder {
  name: string
  path: string
}

/** 解析出的收藏：path 为所属文件夹路径，null 表示在根层（未分类） */
export interface ImportedBookmark {
  title: string
  url: string
  path: string | null
}

export interface ParsedBookmarks {
  folders: ImportedFolder[]
  items: ImportedBookmark[]
}

export interface MergeResult {
  folders: BookmarkFolder[]
  items: BookmarkItem[]
  addedFolders: number
  addedItems: number
  /** 因 URL 已存在而跳过的收藏条数 */
  skipped: number
}

/** 路径分隔符（与浏览器书签文件里的层级无关，仅用于内部按路径复用文件夹） */
const PATH_SEP = '/'
const INDENT = '    '

/** 批量导入时保证 id 唯一（同毫秒内也能区分） */
let idSeq = 0

function newId(): string {
  idSeq = (idSeq + 1) % 46656
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}${idSeq.toString(36)}`
}

/** HTML 转义：文本与属性值共用（& < > " 四个字符） */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 去掉首尾空白并把连续空白压成一个空格（浏览器标签里不会有换行） */
function cleanupText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * 分类名会参与路径拼接，其中的 '/' 会破坏层级还原，统一替换为全角斜杠。
 * 导出与合并都走这里，保证同一份数据算出的路径键一致。
 */
function nameForPath(name: string): string {
  return cleanupText(name).replace(/\//g, '／')
}

/* ------------------------------ 导出 ------------------------------ */

/**
 * 生成 Netscape Bookmark File 格式的 HTML 文本。
 *
 * - 未分类收藏挂在根层（<DL><p> 直接下的 <DT><A>）；
 * - 文件夹按 parentId 递归输出，嵌套层级对应 <DL> 嵌套深度；
 * - 父级不存在的坏数据按顶级处理，成环的文件夹只输出一次。
 */
export function exportBookmarksHtml(folders: BookmarkFolder[], items: BookmarkItem[]): string {
  const folderIds = new Set(folders.map((f) => f.id))

  const childFolders = new Map<string | null, BookmarkFolder[]>()
  for (const folder of folders) {
    const parentId =
      folder.parentId && folder.parentId !== folder.id && folderIds.has(folder.parentId)
        ? folder.parentId
        : null
    const list = childFolders.get(parentId)
    if (list) list.push(folder)
    else childFolders.set(parentId, [folder])
  }

  const folderItems = new Map<string | null, BookmarkItem[]>()
  for (const item of items) {
    const key = item.folderId && folderIds.has(item.folderId) ? item.folderId : null
    const list = folderItems.get(key)
    if (list) list.push(item)
    else folderItems.set(key, [item])
  }

  const out: string[] = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file. -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>'
  ]

  // 先输出子文件夹再输出收藏，与浏览器导出顺序一致
  const emitted = new Set<string>()
  const emitLevel = (parentId: string | null, depth: number): void => {
    const pad = INDENT.repeat(depth)
    for (const folder of childFolders.get(parentId) ?? []) {
      if (emitted.has(folder.id)) continue
      emitted.add(folder.id)
      out.push(`${pad}<DT><H3>${escapeHtml(folder.name)}</H3>`)
      out.push(`${pad}<DL><p>`)
      emitLevel(folder.id, depth + 1)
      out.push(`${pad}</DL><p>`)
    }
    for (const item of folderItems.get(parentId) ?? []) {
      out.push(`${pad}<DT><A HREF="${escapeHtml(item.url)}">${escapeHtml(item.title)}</A>`)
    }
  }

  emitLevel(null, 1)
  out.push('</DL><p>')
  return `${out.join('\n')}\n`
}

/* ------------------------------ 导入 ------------------------------ */

/**
 * 解析浏览器导出的书签 HTML，返回扁平化结果：
 * 文件夹按「父/子」路径重建，收藏带上所属文件夹路径。
 *
 * 结构差异：<DL> 可能在 <DT> 内部（<DT><H3>…</H3><DL>…</DL></DT>），
 * 也可能与 <DT> 同级（<DT><H3>…</H3></DT><DL>…</DL>），
 * 还常被 HTML 解析器用 <P> 包裹（书签文件里到处是 `<DL><p>`）。
 * 因此不依赖父子/兄弟关系，而按文档顺序遍历：
 * 遇到 <H3> 记下它开启的层级路径，随后遇到的第一个 <DL> 就继承这个路径。
 * <DD> 描述、ICON 等无关标签直接忽略。
 */
export function parseBookmarksHtml(html: string): ParsedBookmarks {
  const folders: ImportedFolder[] = []
  const items: ImportedBookmark[] = []
  const doc = new DOMParser().parseFromString(html, 'text/html')

  const pushItem = (anchor: Element, path: string[]): void => {
    const href = (anchor.getAttribute('href') ?? '').trim()
    // 只收 http/https：javascript: / place: / chrome:// 等无法用浏览器安全打开
    if (!/^https?:\/\//i.test(href)) return
    const title = cleanupText(anchor.textContent ?? '') || href
    items.push({ title, url: href, path: path.length > 0 ? path.join(PATH_SEP) : null })
  }

  /** 最近一个 <H3> 开启的层级路径，等待紧随其后的 <DL> 认领 */
  let pendingPath: string[] | null = null

  const walk = (container: Element, path: string[]): void => {
    for (const el of Array.from(container.children)) {
      const tag = el.tagName.toUpperCase()
      if (tag === 'DD' || tag === 'HR') continue

      if (tag === 'H3') {
        const name = nameForPath(el.textContent ?? '')
        if (!name) continue
        const childPath = [...path, name]
        folders.push({ name, path: childPath.join(PATH_SEP) })
        pendingPath = childPath
        continue
      }

      if (tag === 'A') {
        pendingPath = null
        pushItem(el, path)
        continue
      }

      if (tag === 'DL') {
        // 紧跟 H3 的 DL 是它的子项；否则内容仍属于当前层级
        const listPath = pendingPath ?? path
        pendingPath = null
        walk(el, listPath)
        continue
      }

      // <DT> / <P> / <DIV> 等包裹层：向下找，内容仍属于当前层级
      if (el.children.length > 0) walk(el, path)
    }
  }

  const root = doc.querySelector('dl')
  if (root) {
    walk(root, [])
  } else {
    // 不是标准书签结构时退化成「收集全文链接」，尽量让用户拿到内容
    for (const anchor of Array.from(doc.querySelectorAll('a'))) pushItem(anchor, [])
  }

  return { folders, items }
}

/* ------------------------------ 合并 ------------------------------ */

/**
 * 把解析结果合并进现有数据：
 * - 文件夹按完整路径复用已有项，路径不存在时按层级新建；
 * - 收藏按 URL 去重，已存在同 URL 的条目跳过。
 */
export function mergeImported(
  existingFolders: BookmarkFolder[],
  existingItems: BookmarkItem[],
  imported: ParsedBookmarks
): MergeResult {
  const folders = [...existingFolders]
  const items = [...existingItems]

  // 已有文件夹 → 完整路径（用于按路径复用）
  const folderById = new Map(folders.map((f) => [f.id, f]))
  const pathOf = (folder: BookmarkFolder): string => {
    const names: string[] = []
    const seen = new Set<string>()
    let current: BookmarkFolder | undefined = folder
    while (current && !seen.has(current.id)) {
      seen.add(current.id)
      names.unshift(nameForPath(current.name))
      current = current.parentId ? folderById.get(current.parentId) : undefined
    }
    return names.join(PATH_SEP)
  }

  const pathToFolderId = new Map<string, string>()
  for (const folder of folders) {
    const path = pathOf(folder)
    if (path && !pathToFolderId.has(path)) pathToFolderId.set(path, folder.id)
  }

  let addedFolders = 0
  // 先浅后深，保证子分类能找到刚建好的父分类
  const ordered = [...imported.folders].sort(
    (a, b) => a.path.split(PATH_SEP).length - b.path.split(PATH_SEP).length
  )
  for (const folder of ordered) {
    const path = folder.path
    if (!path || pathToFolderId.has(path)) continue
    const segments = path.split(PATH_SEP)
    const parentPath = segments.slice(0, -1).join(PATH_SEP)
    const id = newId()
    folders.push({
      id,
      name: segments[segments.length - 1] || folder.name,
      parentId: parentPath ? (pathToFolderId.get(parentPath) ?? null) : null
    })
    pathToFolderId.set(path, id)
    addedFolders += 1
  }

  const knownUrls = new Set(items.map((item) => item.url))
  const createdAt = Date.now()
  let addedItems = 0
  let skipped = 0
  for (const bookmark of imported.items) {
    if (knownUrls.has(bookmark.url)) {
      skipped += 1
      continue
    }
    knownUrls.add(bookmark.url)
    items.push({
      id: newId(),
      title: bookmark.title || bookmark.url,
      url: bookmark.url,
      folderId: bookmark.path ? (pathToFolderId.get(bookmark.path) ?? null) : null,
      createdAt
    })
    addedItems += 1
  }

  return { folders, items, addedFolders, addedItems, skipped }
}
