import type { ToolManifest } from './manifest'

/** 内置工具的模块形状（component 由渲染层传入，SDK 本身不依赖 Vue）。 */
export interface BuiltinToolModule<C = unknown> {
  manifest: ToolManifest
  component: C
}

export function defineTool<C>(definition: { manifest: ToolManifest; component: C }): BuiltinToolModule<C> {
  return definition
}
