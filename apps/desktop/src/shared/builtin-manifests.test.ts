import { validateManifest } from '@qizuo/plugin-sdk'
import { describe, expect, it } from 'vitest'
import { BUILTIN_MANIFESTS } from './builtin-manifests'

describe('内置插件 manifest', () => {
  it('全部通过 SDK 校验', () => {
    for (const manifest of BUILTIN_MANIFESTS) {
      const result = validateManifest(manifest)
      expect(result.ok, `${manifest.id}: ${result.ok ? '' : result.message}`).toBe(true)
    }
  })

  it('ID 唯一', () => {
    const ids = BUILTIN_MANIFESTS.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('能力方法白名单只用已实现的方法名', () => {
    const known = new Set([
      'storage.get',
      'storage.set',
      'storage.remove',
      'storage.keys',
      'storage.clear',
      'file.openFile',
      'file.saveFile',
      'file.chooseSavePath',
      'file.selectPaths',
      'file.openDirectory',
      'file.listDirectory',
      'file.ensureDirectory',
      'file.rename',
      'file.writeFile',
      'file.revealInFolder',
      'clipboard.readText',
      'clipboard.writeText',
      'clipboard.writeImage',
      'notification.notify',
      'shell.openExternal',
      'shell.openPath',
      'shell.listBrowsers',
      'shell.openExternalWith',
      'systemInfo.get',
      'screenColor.snapshot',
      'screenColor.capture',
      'screenColor.pickColor',
      'mcp.listServers',
      'mcp.callTool',
      'process.exec',
      'process.which',
      'process.progress',
      'process.cancel',
      'localHttp.request',
      'lan.getLocalInfo',
      'lan.shareState',
      'lan.startShare',
      'lan.stopShare',
      'lan.discoverPeers',
      'lan.sendToPeer',
      'iis.execScript'
    ])
    for (const manifest of BUILTIN_MANIFESTS) {
      for (const cap of manifest.capabilities) {
        for (const method of cap.methods ?? []) {
          expect(known.has(`${cap.id}.${method}`), `${manifest.id}: ${cap.id}.${method}`).toBe(true)
        }
      }
    }
  })
})
