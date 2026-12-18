import { confirmDialog, type UiConfirmOptions } from '@qizuo/ui'

export type ConfirmOptions = UiConfirmOptions

/** 统一确认弹窗（Naive UI dialog），返回用户是否点了确认 */
export function confirmModal(options: ConfirmOptions): Promise<boolean> {
  return confirmDialog(options)
}
