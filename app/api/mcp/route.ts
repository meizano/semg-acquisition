import { NextRequest, NextResponse } from 'next/server'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { authorizeMcpRequest } from '@/app/lib/mcp/auth'
import { createSemgMcpServer } from '@/app/lib/mcp/registry'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, Mcp-Session-Id, Last-Event-Id',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
}

function withCors(res: Response): Response {
  const headers = new Headers(res.headers)
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v)
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}

async function handleMcp(req: NextRequest): Promise<Response> {
  const auth = authorizeMcpRequest(req)
  if (!auth.allowed) {
    return NextResponse.json(
      {
        jsonrpc: '2.0',
        error: {
          code: -32001,
          message: auth.error || 'Unauthorized',
        },
        id: null,
      },
      { status: auth.status ?? 401, headers: CORS_HEADERS },
    )
  }

  // Stateless per-request Streamable HTTP transport (works reliably in Next.js App Router,
  // supports JSON-RPC over HTTP for LAN LLMs, XR headsets, and the local stdio bridge).
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  const server = createSemgMcpServer()

  try {
    await server.connect(transport)
    const response = await transport.handleRequest(req)
    return withCors(response)
  } catch (err) {
    return NextResponse.json(
      {
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : 'Internal MCP server error',
        },
        id: null,
      },
      { status: 500, headers: CORS_HEADERS },
    )
  } finally {
    await server.close().catch(() => {})
  }
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS })
}

export async function POST(req: NextRequest) {
  return handleMcp(req)
}

export async function GET(req: NextRequest) {
  // Friendly discovery info if opened directly in a browser without Accept: text/event-stream
  const accept = req.headers.get('accept') || ''
  if (!accept.includes('text/event-stream')) {
    const auth = authorizeMcpRequest(req)
    if (!auth.allowed) {
      return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status ?? 401, headers: CORS_HEADERS })
    }
    return NextResponse.json(
      {
        ok: true,
        name: 'semg-acquisition',
        protocol: 'MCP Streamable HTTP (JSON-RPC 2.0)',
        endpoint: '/api/mcp',
        authVia: auth.via,
        hint: 'Send MCP JSON-RPC POST requests (initialize, tools/list, tools/call, resources/list, prompts/list) or run `npm run mcp` for stdio transport.',
      },
      { headers: CORS_HEADERS },
    )
  }
  return handleMcp(req)
}

export async function DELETE(req: NextRequest) {
  return handleMcp(req)
}
