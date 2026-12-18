import { protocol } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Logger } from '../shared/logger'
import { resolvePluginAsset } from './plugin-asset'

/** 必须在 app.whenReady() 之前调用（Electron 要求） */
export function registerPluginScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'qizuo-plugin',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true
      }
    }
  ])
}

/** 注册 qizuo-plugin:// 处理器：只读 <data>/plugins/<id>/ 下的静态资源（带穿越防护与类型白名单） */
export function installPluginProtocol(userDataDir: string, logger: Logger): void {
  const pluginsRoot = join(userDataDir, 'plugins')
  protocol.handle('qizuo-plugin', async (request) => {
    const res = resolvePluginAsset(pluginsRoot, request.url)
    if (!res.ok || !res.filePath || !res.mime) {
      logger.warn('plugin-protocol-denied', `${res.status} ${request.url}`)
      const text = res.status === 403 ? 'Forbidden' : res.status === 404 ? 'Not Found' : 'Bad Request'
      return new Response(text, {
        status: res.status,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      })
    }
    try {
      const data = readFileSync(res.filePath)
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'Content-Type': res.mime,
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store'
        }
      })
    } catch (err) {
      logger.warn('plugin-protocol-read-failed', err)
      return new Response('Internal Error', { status: 500 })
    }
  })
  logger.info('plugin-protocol-ready', pluginsRoot)
}
