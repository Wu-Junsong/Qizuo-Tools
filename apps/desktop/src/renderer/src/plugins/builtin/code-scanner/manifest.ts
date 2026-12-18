import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'code-scanner',
  name: '二维码条码',
  description: '生成并识别二维码与条形码',
  icon: 'grid',
  category: 'media',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    {
      id: 'file',
      reason: '选择要识别的图片，并把生成的码图导出为 PNG',
      methods: ['openFile', 'saveFile']
    }
  ],
  builtin: true,
  alias: ['二维码', '条形码', 'qrcode', 'barcode', '扫码', 'qr'],
  resetLabel: '清空内容'
}
