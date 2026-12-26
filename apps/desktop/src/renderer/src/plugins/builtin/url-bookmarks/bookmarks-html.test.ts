import { describe, expect, it } from 'vitest'
import {
  exportBookmarksHtml,
  mergeImported,
  parseBookmarksHtml,
  type BookmarkFolder,
  type BookmarkItem
} from './bookmarks-html'

/**
 * 书签 HTML 转换测试（dom project：happy-dom 提供 DOMParser）。
 * 覆盖导出→解析往返、两种浏览器 DOM 结构，以及导入合并规则。
 */

describe('导出 / 解析往返', () => {
  it('多级分类、未分类收藏与转义字符都能还原', () => {
    const folders: BookmarkFolder[] = [
      { id: 'f1', name: '开发', parentId: null },
      { id: 'f2', name: '前端', parentId: 'f1' },
      { id: 'f3', name: '文档', parentId: null }
    ]
    const items: BookmarkItem[] = [
      { id: 'i1', title: '根层收藏', url: 'https://root.example.com/', folderId: null, createdAt: 1 },
      {
        id: 'i2',
        title: 'A & B <tag> "q"',
        url: 'https://example.com/a?x=1&y=2',
        folderId: 'f2',
        createdAt: 2
      },
      { id: 'i3', title: 'Vue 文档', url: 'https://cn.vuejs.org/', folderId: 'f1', createdAt: 3 }
    ]

    const html = exportBookmarksHtml(folders, items)
    expect(html.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>')).toBe(true)
    // 原始 & / < / " 必须转义后再输出
    expect(html).toContain('A &amp; B &lt;tag&gt; &quot;q&quot;')
    expect(html).toContain('HREF="https://example.com/a?x=1&amp;y=2"')

    const parsed = parseBookmarksHtml(html)
    expect(parsed.folders.map((f) => f.path).sort()).toEqual(['开发', '开发/前端', '文档'])
    expect(parsed.items).toHaveLength(3)

    const byUrl = new Map(parsed.items.map((item) => [item.url, item]))
    expect(byUrl.get('https://root.example.com/')).toMatchObject({ title: '根层收藏', path: null })
    expect(byUrl.get('https://example.com/a?x=1&y=2')).toMatchObject({
      title: 'A & B <tag> "q"',
      path: '开发/前端'
    })
    expect(byUrl.get('https://cn.vuejs.org/')).toMatchObject({ title: 'Vue 文档', path: '开发' })
  })

  it('同名分类不会被合并（各自成树）', () => {
    const folders: BookmarkFolder[] = [
      { id: 'f1', name: '常用', parentId: null },
      { id: 'f2', name: '子', parentId: 'f1' },
      { id: 'f3', name: '常用', parentId: 'f2' }
    ]
    const parsed = parseBookmarksHtml(exportBookmarksHtml(folders, []))
    expect(parsed.folders.map((f) => f.path).sort()).toEqual(['常用', '常用/子', '常用/子/常用'])
  })
})

describe('解析浏览器导出的结构', () => {
  /** 两种结构下解析结果应一致 */
  const expectResult = (html: string): void => {
    const parsed = parseBookmarksHtml(html)
    expect(parsed.folders.map((f) => f.path)).toEqual(['工具', '工具/子目录'])
    expect(parsed.items).toHaveLength(3)
    const byUrl = new Map(parsed.items.map((item) => [item.url, item]))
    expect(byUrl.get('https://a.example.com')?.path).toBe('工具')
    expect(byUrl.get('https://b.example.com')?.path).toBe('工具/子目录')
    // 根层收藏不属于任何分类
    expect(byUrl.get('https://c.example.com')?.path).toBeNull()
  }

  it('兼容 <DT><H3> 后跟同级 <DL>（DT 显式闭合）', () => {
    expectResult(`<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000">工具</H3></DT>
    <DL><p>
        <DT><A HREF="https://a.example.com" ADD_DATE="1700000001">A</A>
        <DD>A 的描述应被忽略
        <DT><H3>子目录</H3></DT>
        <DL><p>
            <DT><A HREF="https://b.example.com">B</A>
        </DL><p>
    </DL><p>
    <DT><A HREF="https://c.example.com">C</A>
</DL><p>`)
  })

  it('兼容 <DL> 嵌在同一个 <DT> 内的结构', () => {
    expectResult(`<DL><p>
    <DT><H3>工具</H3>
        <DL><p>
            <DT><A HREF="https://a.example.com">A</A>
            <DT><H3>子目录</H3>
                <DL><p>
                    <DT><A HREF="https://b.example.com">B</A>
                </DL><p>
        </DL><p>
    </DT>
    <DT><A HREF="https://c.example.com">C</A>
</DL><p>`)
  })
})

describe('mergeImported', () => {
  it('按路径复用已有分类、按 URL 跳过重复、新数据 id 唯一', () => {
    const existingFolders: BookmarkFolder[] = [
      { id: 'f1', name: '开发', parentId: null },
      { id: 'f2', name: '前端', parentId: 'f1' }
    ]
    const existingItems: BookmarkItem[] = [
      { id: 'i1', title: 'A', url: 'https://a.example.com', folderId: 'f2', createdAt: 1 }
    ]

    const merged = mergeImported(existingFolders, existingItems, {
      folders: [
        { name: '开发', path: '开发' },
        { name: '前端', path: '开发/前端' },
        { name: '后端', path: '开发/后端' },
        { name: '新顶级', path: '新顶级' }
      ],
      items: [
        { title: 'A 重复', url: 'https://a.example.com', path: '开发/前端' },
        { title: 'B', url: 'https://b.example.com', path: '开发/后端' },
        { title: 'B 重复', url: 'https://b.example.com', path: null },
        { title: 'C', url: 'https://c.example.com', path: '新顶级' },
        { title: 'D', url: 'https://d.example.com', path: null }
      ]
    })

    // 开发 / 前端 复用已有分类，只新增「后端」与「新顶级」
    expect(merged.addedFolders).toBe(2)
    expect(merged.addedItems).toBe(3)
    expect(merged.skipped).toBe(2)

    expect(merged.folders.find((f) => f.name === '前端')?.id).toBe('f2')
    const backend = merged.folders.find((f) => f.name === '后端')
    expect(backend?.parentId).toBe('f1')
    const topLevel = merged.folders.find((f) => f.name === '新顶级')
    expect(topLevel?.parentId).toBeNull()

    // 收藏落到正确分类
    expect(merged.items.find((i) => i.title === 'B')?.folderId).toBe(backend?.id)
    expect(merged.items.find((i) => i.title === 'C')?.folderId).toBe(topLevel?.id)
    expect(merged.items.find((i) => i.title === 'D')?.folderId).toBeNull()

    // 新 id 唯一
    const ids = [...merged.folders.map((f) => f.id), ...merged.items.map((i) => i.id)]
    expect(new Set(ids).size).toBe(ids.length)

    // 不修改入参
    expect(existingFolders).toHaveLength(2)
    expect(existingItems).toHaveLength(1)
  })
})
