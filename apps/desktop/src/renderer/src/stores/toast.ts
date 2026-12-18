import type { ToastKind } from '@qizuo/plugin-sdk'
import { uiToast } from '@qizuo/ui'
import { defineStore } from 'pinia'

/**
 * 全局提示的薄封装：实际提示由 @qizuo/ui 的 Naive UI message（离散 API）渲染，
 * 这样 api.ts / store / 组件里都可以统一调用 useToastStore().error(...)。
 */
export const useToastStore = defineStore('toast', () => {
  function push(message: string, kind: ToastKind = 'info'): void {
    if (kind === 'error') uiToast.error(message)
    else if (kind === 'success') uiToast.success(message)
    else uiToast.info(message)
  }

  return {
    push,
    info: (message: string): void => push(message, 'info'),
    success: (message: string): void => push(message, 'success'),
    error: (message: string): void => push(message, 'error')
  }
})
