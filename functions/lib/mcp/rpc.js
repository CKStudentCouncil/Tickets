// MCP 唯讀連線: the MCP protocol itself (JSON-RPC 2.0 over Streamable HTTP,
// stateless: every POST is answered with JSON, no session, no SSE stream).
// Only tools are offered. Pure apart from the tools it calls, which get
// `ctx` (tools.js).
import { TOOL_MAP, toolList } from './tools.js'
import { ToolError } from './values.js'
import { GUIDE } from './guide.js'

// Newest first; a client asking for one of these gets it, others the newest
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

export const SERVER_INFO = { name: 'cksc-tickets-readonly', title: 'CK Tickets（唯讀）', version: '1.0.0' }

const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result })

const isRequest = (message) =>
  message && typeof message === 'object' && !Array.isArray(message) && message.jsonrpc === '2.0' && typeof message.method === 'string'

// The tool's output as an MCP result
function toolResult(out) {
  if (out && Array.isArray(out.content)) return { content: out.content, isError: false }
  return { content: [{ type: 'text', text: JSON.stringify(out) }], isError: false }
}

const failure = (text) => ({ content: [{ type: 'text', text }], isError: true })

// One message: the response, or null for a notification.
// hooks.onToolCall({ tool, args, ms, ok, error }) is told of every call.
export async function handleMessage(message, ctx, hooks = {}) {
  if (!isRequest(message)) return rpcError(message?.id, -32600, 'Invalid Request')
  const { id, method, params = {} } = message
  const notification = !('id' in message)
  if (notification) return null

  switch (method) {
    case 'initialize': {
      const asked = params?.protocolVersion
      return rpcResult(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: GUIDE
      })
    }
    case 'ping':
      return rpcResult(id, {})
    case 'tools/list':
      return rpcResult(id, { tools: toolList() })
    case 'tools/call': {
      const tool = TOOL_MAP.get(params?.name)
      if (!tool) return rpcError(id, -32602, `Unknown tool: ${params?.name}`)
      const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {}
      const started = Date.now()
      try {
        const out = await tool.run(args, ctx)
        hooks.onToolCall?.({ tool: tool.name, args, ms: Date.now() - started, ok: true })
        return rpcResult(id, toolResult(out))
      } catch (error) {
        hooks.onToolCall?.({ tool: tool.name, args, ms: Date.now() - started, ok: false, error })
        if (error instanceof ToolError) return rpcResult(id, failure(error.message))
        // Firestore's own message says what was wrong (a missing index comes
        // with the link to create it), so the AI can change its query
        const code = error?.code !== undefined ? `[${error.code}] ` : ''
        return rpcResult(id, failure(`${code}${error?.message || String(error)}`))
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method}`)
  }
}

// A POST body (one message or a batch): { status, body } to send, body
// null when there is nothing to answer (notifications only: 202)
export async function handleBody(body, ctx, hooks) {
  if (Array.isArray(body)) {
    if (!body.length) return { status: 400, body: rpcError(null, -32600, 'Invalid Request') }
    const responses = (await Promise.all(body.map((message) => handleMessage(message, ctx, hooks)))).filter(Boolean)
    return responses.length ? { status: 200, body: responses } : { status: 202, body: null }
  }
  if (!body || typeof body !== 'object') return { status: 400, body: rpcError(null, -32700, 'Parse error') }
  const response = await handleMessage(body, ctx, hooks)
  return response ? { status: 200, body: response } : { status: 202, body: null }
}
