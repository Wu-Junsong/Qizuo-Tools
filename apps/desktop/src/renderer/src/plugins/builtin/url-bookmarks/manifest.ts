import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'url-bookmarks',
  name: '网址收藏',
  description: '收藏常用网址，选择浏览器一键打开',
  icon: 'link',
  category: 'system',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    { id: 'storage', reason: '把收藏的网址、分类与默认浏览器保存在本地数据库中' },
    { id: 'shell', reason: '用你选择的浏览器打开收藏的网址' },
    {
      id: 'file',
      reason: '导入浏览器书签 HTML 与导出收藏文件',
      methods: ['openFile', 'saveFile']
    }
  ],
  builtin: true,
  alias: ['bookmark', 'url', 'shoucang', '收藏夹', '书签', '网址'],
  resetLabel: '清空收藏',
  // 内容区锁定为可用高度：左栏分类树与右栏收藏列表各自独立滚动（宿主据此关掉整页滚动）
  layout: 'fill'
}
