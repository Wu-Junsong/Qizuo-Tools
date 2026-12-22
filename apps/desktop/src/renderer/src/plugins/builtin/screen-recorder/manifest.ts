import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'screen-recorder',
  name: '屏幕录制',
  description: '录制全屏、屏幕区域或指定窗口为 webm 视频',
  icon: 'videocam',
  category: 'media',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    {
      id: 'file',
      reason: '选择录制视频的保存位置，录完后在文件夹中定位结果文件',
      methods: ['chooseSavePath', 'revealInFolder']
    }
  ],
  builtin: true,
  alias: ['录屏', '录制', '屏幕录制', 'recording', 'screenrec'],
  resetLabel: '清空结果'
}
