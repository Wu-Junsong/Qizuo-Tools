import { app, session } from 'electron'
import type { Logger } from '../shared/logger'

const CSP_PROD = [
  "default-src 'self'",
  "script-src 'self' qizuo-plugin:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: qizuo-plugin:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "media-src 'self' blob: data: file:",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

const ALLOWED_PROTOCOLS = new Set(['file:', 'qizuo-plugin:', 'data:', 'blob:', 'devtools:'])

/**
 * 生产 CSP 注入 + 请求兜底拦截。
 * 仅打包环境启用；开发环境保留 Vite HMR。
 */
export function installCsp(logger: Logger): void {
  if (!app.isPackaged) return
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...(details.responseHeaders ?? {}) }
    headers['Content-Security-Policy'] = [CSP_PROD]
    callback({ responseHeaders: headers })
  })
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    try {
      const url = new URL(details.url)
      if (ALLOWED_PROTOCOLS.has(url.protocol)) {
        callback({ cancel: false })
      } else {
        logger.warn('request-blocked', details.url)
        callback({ cancel: true })
      }
    } catch {
      callback({ cancel: true })
    }
  })
}
