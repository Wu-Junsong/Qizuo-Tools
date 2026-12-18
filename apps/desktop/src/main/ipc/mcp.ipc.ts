import { AppError, CH, isMcpServerConfig, type McpServerConfig, type McpServerState, type McpStatus, type McpToolInfo } from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { handleInvoke, isRecord } from './guard'

function requireServerConfig(payload: unknown): McpServerConfig {
  if (!isRecord(payload) || !isMcpServerConfig(payload)) {
    throw new AppError('INVALID_ARG', 'MCP server 配置不合法')
  }
  return {
    id: payload.id,
    name: payload.name.trim(),
    transport: 'stdio',
    command: payload.command.trim(),
    args: [...payload.args],
    ...(payload.env ? { env: { ...payload.env } } : {}),
    enabled: payload.enabled
  }
}

export function registerMcpIpc(): void {
  handleInvoke<McpStatus>(CH.MCP_STATUS, () => getRuntime().mcp.status())

  handleInvoke<McpToolInfo[]>(CH.MCP_LIST_TOOLS, () => getRuntime().mcp.listTools())

  handleInvoke<McpServerState[]>(CH.MCP_LIST_SERVERS, () => getRuntime().mcp.listServers())

  handleInvoke<McpServerState[]>(CH.MCP_UPSERT_SERVER, async (payload) => {
    const config = requireServerConfig(payload)
    return getRuntime().mcp.upsertServer(config)
  })

  handleInvoke<McpServerState[]>(CH.MCP_REMOVE_SERVER, async (payload) => {
    if (!isRecord(payload) || typeof payload.id !== 'string' || payload.id.length === 0) {
      throw new AppError('INVALID_ARG', '缺少 MCP server ID')
    }
    return getRuntime().mcp.removeServer(payload.id)
  })

  handleInvoke<McpServerState>(CH.MCP_TEST_SERVER, async (payload) => {
    if (!isRecord(payload) || typeof payload.id !== 'string' || payload.id.length === 0) {
      throw new AppError('INVALID_ARG', '缺少 MCP server ID')
    }
    return getRuntime().mcp.testServer(payload.id)
  })
}
