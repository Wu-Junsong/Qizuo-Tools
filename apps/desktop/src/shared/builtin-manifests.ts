import type { ToolManifest } from '@qizuo/plugin-sdk'

type ManifestModule = { manifest: ToolManifest }

/**
 * 内置插件 manifest 汇总（单一真源）：main 与 renderer 都从这里读取。
 * 新增内置工具只需新建 `renderer/src/plugins/builtin/<id>/{manifest.ts,index.ts,View.vue}`，
 * 无需改动任何注册代码（T-0.07 验证：electron-vite 的 main 构建同样支持 import.meta.glob）。
 */
const modules = import.meta.glob<ManifestModule>(
  '../renderer/src/plugins/builtin/*/manifest.ts',
  { eager: true }
)

export const BUILTIN_MANIFESTS: ToolManifest[] = Object.values(modules)
  .map((mod) => mod.manifest)
  .sort((a, b) => a.id.localeCompare(b.id))

export function getBuiltinManifest(id: string): ToolManifest | null {
  return BUILTIN_MANIFESTS.find((m) => m.id === id) ?? null
}
