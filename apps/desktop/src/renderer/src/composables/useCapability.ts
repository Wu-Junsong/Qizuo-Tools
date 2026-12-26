import {
  PermissionDeniedError,
  type BrowserOption,
  type CapabilityId,
  type DirEntry,
  type FileOpenOptions,
  type FileSaveOptions,
  type FileSavePathOptions,
  type FileSelectOptions,
  type IisExecOptions,
  type IisExecResult,
  type LanLocalInfo,
  type LanPeer,
  type LanSendOptions,
  type LanSendResult,
  type LanShareOptions,
  type LanShareState,
  type ListDirectoryOptions,
  type LocalHttpRequestOptions,
  type LocalHttpResponse,
  type McpCallRequest,
  type McpServerState,
  type McpToolResult,
  type NotifyInput,
  type OpenedDirectory,
  type OpenedFile,
  type ProcessExecOptions,
  type ProcessExecProgress,
  type ProcessExecResult,
  type RenameFileOptions,
  type ScreenSnapshot,
  type ScreenSnapshotOptions,
  type SelectedPath,
  type SystemInfo,
  type ToolContext,
  type WriteFileOptions
} from '@qizuo/plugin-sdk'
import { inject, type InjectionKey } from 'vue'
import { ApiError, capApi } from '@/services/api'
import { useToastStore } from '@/stores/toast'

export const TOOL_CONTEXT_KEY: InjectionKey<ToolContext> = Symbol('qizuo-tool-context')

/**
 * 渲染层 ToolContext：闭包绑定 pluginId，所有能力调用统一经 qizuo:cap:invoke。
 * PERMISSION_DENIED → PermissionDeniedError（工具自行 catch 并展示 message，不白屏）。
 */
/** 去掉 Vue 响应式 Proxy（contextBridge 只能克隆纯数据；无法序列化的值原样交给 main 校验报错） */
function toPlainData(value: unknown): unknown {
  try {
    const text = JSON.stringify(value)
    return text === undefined ? value : (JSON.parse(text) as unknown)
  } catch {
    return value
  }
}

export function createToolContext(pluginId: string): ToolContext {
  async function invoke(capability: CapabilityId, method: string, args: unknown[]): Promise<unknown> {
    try {
      return await capApi.invoke({ pluginId, capability, method, args })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PERMISSION_DENIED') {
        throw new PermissionDeniedError(capability, err.message)
      }
      throw err
    }
  }

  return {
    pluginId,
    storage: {
      get: async <T = unknown>(key: string): Promise<T | undefined> => {
        const value = await invoke('storage', 'get', [key])
        return value === null || value === undefined ? undefined : (value as T)
      },
      set: async (key: string, value: unknown): Promise<void> => {
        await invoke('storage', 'set', [key, toPlainData(value)])
      },
      remove: async (key: string): Promise<void> => {
        await invoke('storage', 'remove', [key])
      },
      keys: async (): Promise<string[]> => (await invoke('storage', 'keys', [])) as string[],
      clear: async (): Promise<void> => {
        await invoke('storage', 'clear', [])
      }
    },
    file: {
      openFile: async (opts?: FileOpenOptions): Promise<OpenedFile | null> => {
        const value = await invoke('file', 'openFile', opts ? [opts] : [])
        return (value ?? null) as OpenedFile | null
      },
      saveFile: async (opts: FileSaveOptions): Promise<string | null> => {
        const value = await invoke('file', 'saveFile', [opts])
        return value === null || value === undefined ? null : String(value)
      },
      chooseSavePath: async (opts: FileSavePathOptions): Promise<string | null> => {
        const value = await invoke('file', 'chooseSavePath', [opts])
        return value === null || value === undefined ? null : String(value)
      },
      selectPaths: async (opts?: FileSelectOptions): Promise<SelectedPath[]> => {
        return (await invoke('file', 'selectPaths', opts ? [opts] : [])) as SelectedPath[]
      },
      openDirectory: async (): Promise<OpenedDirectory | null> => {
        const value = await invoke('file', 'openDirectory', [])
        return (value ?? null) as OpenedDirectory | null
      },
      listDirectory: async (opts: ListDirectoryOptions): Promise<DirEntry[]> => {
        return (await invoke('file', 'listDirectory', [opts])) as DirEntry[]
      },
      ensureDirectory: async (dir: string): Promise<boolean> => {
        return Boolean(await invoke('file', 'ensureDirectory', [dir]))
      },
      rename: async (opts: RenameFileOptions): Promise<string> => {
        return String(await invoke('file', 'rename', [opts]))
      },
      writeFile: async (opts: WriteFileOptions): Promise<boolean> => {
        return Boolean(await invoke('file', 'writeFile', [opts]))
      },
      revealInFolder: async (path: string): Promise<boolean> => {
        return Boolean(await invoke('file', 'revealInFolder', [path]))
      }
    },
    clipboard: {
      readText: async (): Promise<string> => (await invoke('clipboard', 'readText', [])) as string,
      writeText: async (text: string): Promise<void> => {
        await invoke('clipboard', 'writeText', [text])
      },
      writeImage: async (dataUrl: string): Promise<void> => {
        // Electron 45 的主进程 ClipboardItem 转不了 Node Blob（运行时抛 INTERNAL_ERROR），
        // 图片写入走渲染进程的 Web Clipboard API；失败再回退主进程通道兜底
        try {
          const blob = await (await fetch(dataUrl)).blob()
          await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })])
          return
        } catch {
          // 回退
        }
        await invoke('clipboard', 'writeImage', [dataUrl])
      }
    },
    notification: {
      notify: async (input: NotifyInput): Promise<void> => {
        await invoke('notification', 'notify', [input])
      }
    },
    shell: {
      openExternal: async (url: string): Promise<void> => {
        await invoke('shell', 'openExternal', [url])
      },
      openPath: async (path: string): Promise<boolean> => {
        return Boolean(await invoke('shell', 'openPath', [path]))
      },
      listBrowsers: async () => {
        return (await invoke('shell', 'listBrowsers', [])) as BrowserOption[]
      },
      openExternalWith: async (url: string, browserId: string): Promise<void> => {
        await invoke('shell', 'openExternalWith', [url, browserId])
      }
    },
    systemInfo: {
      get: async (): Promise<SystemInfo> => (await invoke('systemInfo', 'get', [])) as SystemInfo
    },
    screenColor: {
      snapshot: async (options?: ScreenSnapshotOptions): Promise<ScreenSnapshot> => {
        return (await invoke('screenColor', 'snapshot', options ? [options] : [])) as ScreenSnapshot
      },
      capture: async (): Promise<string | null> => {
        return (await invoke('screenColor', 'capture', [])) as string | null
      },
      pickColor: async (): Promise<string | null> => {
        return (await invoke('screenColor', 'pickColor', [])) as string | null
      }
    },
    mcp: {
      listServers: async (): Promise<McpServerState[]> => {
        return (await invoke('mcp', 'listServers', [])) as McpServerState[]
      },
      callTool: async (request: McpCallRequest): Promise<McpToolResult> => {
        return (await invoke('mcp', 'callTool', [request])) as McpToolResult
      }
    },
    process: {
      exec: async (options: ProcessExecOptions): Promise<ProcessExecResult> => {
        return (await invoke('process', 'exec', [options])) as ProcessExecResult
      },
      which: async (command: string): Promise<string | null> => {
        const value = await invoke('process', 'which', [command])
        return value === null || value === undefined ? null : String(value)
      },
      progress: async (token: string): Promise<ProcessExecProgress> => {
        return (await invoke('process', 'progress', [token])) as ProcessExecProgress
      },
      cancel: async (token: string): Promise<boolean> => {
        return Boolean(await invoke('process', 'cancel', [token]))
      }
    },
    localHttp: {
      request: async (options: LocalHttpRequestOptions): Promise<LocalHttpResponse> => {
        return (await invoke('localHttp', 'request', [options])) as LocalHttpResponse
      }
    },
    iis: {
      execScript: async (script: string, options?: IisExecOptions): Promise<IisExecResult> => {
        return (await invoke('iis', 'execScript', [script, options?.timeoutMs, options?.elevate === true])) as IisExecResult
      }
    },
    lan: {
      getLocalInfo: async (): Promise<LanLocalInfo> => {
        return (await invoke('lan', 'getLocalInfo', [])) as LanLocalInfo
      },
      shareState: async (): Promise<LanShareState> => {
        return (await invoke('lan', 'shareState', [])) as LanShareState
      },
      startShare: async (options: LanShareOptions): Promise<LanShareState> => {
        return (await invoke('lan', 'startShare', [toPlainData(options)])) as LanShareState
      },
      stopShare: async (): Promise<void> => {
        await invoke('lan', 'stopShare', [])
      },
      discoverPeers: async (timeoutMs?: number): Promise<LanPeer[]> => {
        return (await invoke('lan', 'discoverPeers', timeoutMs ? [timeoutMs] : [])) as LanPeer[]
      },
      sendToPeer: async (options: LanSendOptions): Promise<LanSendResult> => {
        return (await invoke('lan', 'sendToPeer', [toPlainData(options)])) as LanSendResult
      }
    },
    logger: {
      info: (...args: unknown[]): void => console.info(`[${pluginId}]`, ...args),
      warn: (...args: unknown[]): void => console.warn(`[${pluginId}]`, ...args),
      error: (...args: unknown[]): void => console.error(`[${pluginId}]`, ...args)
    },
    ui: {
      toast: (message: string, kind = 'info'): void => {
        useToastStore().push(message, kind)
      }
    }
  }
}

/** 内置工具组件内获取宿主注入的 ctx */
export function useToolContext(): ToolContext {
  const ctx = inject(TOOL_CONTEXT_KEY, null)
  if (!ctx) throw new Error('ToolContext 未注入')
  return ctx
}
