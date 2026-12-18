import { computed, ref } from 'vue'
import {
  createDiscreteApi,
  darkTheme,
  dateZhCN,
  zhCN,
  type ConfigProviderProps
} from 'naive-ui'
import { themeOverrides } from './theme'

/** 脱离组件上下文的全局反馈 API（message / dialog）：在 api.ts、store、任意模块中可用 */
export type UiToastKind = 'info' | 'success' | 'error'

const feedbackDark = ref(false)

export function setFeedbackDark(value: boolean): void {
  feedbackDark.value = value
}

export function isFeedbackDark(): boolean {
  return feedbackDark.value
}

const configProviderProps = computed<ConfigProviderProps>(() => ({
  theme: feedbackDark.value ? darkTheme : null,
  themeOverrides,
  locale: zhCN,
  dateLocale: dateZhCN
}))

export const { message: uiMessage, dialog: uiDialog } = createDiscreteApi(['message', 'dialog'], {
  configProviderProps
})

export const uiToast = {
  info(text: string): void {
    uiMessage.info(text)
  },
  success(text: string): void {
    uiMessage.success(text)
  },
  error(text: string): void {
    uiMessage.error(text, { duration: 4200 })
  }
}

export interface UiConfirmOptions {
  title: string
  message: string
  confirmText?: string
  cancelText?: string
  danger?: boolean
}

/** Naive UI 确认弹窗 → Promise<boolean>（替代自建 QzModal.confirm） */
export function confirmDialog(options: UiConfirmOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false
    const done = (value: boolean): void => {
      if (!settled) {
        settled = true
        resolve(value)
      }
    }
    uiDialog[options.danger ? 'warning' : 'info']({
      title: options.title,
      content: options.message,
      positiveText: options.confirmText ?? '确定',
      negativeText: options.cancelText ?? '取消',
      onPositiveClick: () => done(true),
      onNegativeClick: () => done(false),
      onClose: () => done(false),
      onMaskClick: () => done(false),
      onEsc: () => done(false)
    })
  })
}
