export const PLUGIN_SDK_VERSION = '0.1.0' as const

export function getSdkVersion(): string {
  return PLUGIN_SDK_VERSION
}

export * from './types'
export * from './errors'
export * from './manifest'
export * from './settings'
export * from './format'
export * from './capability'
export * from './mcp'
export * from './channels'
export * from './validate'
export * from './define-tool'
export * from './api'
export { PROBE_PING_CHANNEL, type SdkRuntime } from './probe'
