#!/usr/bin/env node
/**
 * stdio MCP Bridge for sEMG Acquisition System
 *
 * Bridges standard MCP stdio clients (Antigravity, Claude Desktop, Cursor, Gemini CLI, VS Code)
 * directly to the live Next.js Streamable HTTP MCP endpoint (`http://127.0.0.1:3000/api/mcp`).
 *
 * Why bridge to `/api/mcp`?
 *   - Shares the exact in-memory ParticipantLiveState & ControlledSession state with the running web app
 *   - Single source of truth for all 21 tools, 5 resources, and 2 prompts in `app/lib/mcp/registry.ts`
 *   - Zero TypeScript compilation step at launch (`node mcp/server.mjs` / `npm run mcp`)
 *
 * Environment variables:
 *   SEMG_MCP_URL  — Target HTTP MCP endpoint (default: http://127.0.0.1:3000/api/mcp)
 *   MCP_API_KEY   — Optional Bearer token (only needed if targeting a remote/LAN server)
 */

import readline from 'node:readline'

const TARGET_URL = (process.env.SEMG_MCP_URL || 'http://127.0.0.1:3000/api/mcp').trim()
const API_KEY = (process.env.MCP_API_KEY || '').trim()

// Prevent corporate/system proxy vars from hijacking localhost requests
delete process.env.http_proxy
delete process.env.https_proxy
delete process.env.HTTP_PROXY
delete process.env.HTTPS_PROXY

function writeStdout(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`)
}

async function forwardJsonRpc(rawLine) {
  let msg
  try {
    msg = JSON.parse(rawLine)
  } catch {
    writeStdout({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error: invalid JSON on stdin' },
    })
    return
  }

  const isNotification = msg.id === undefined || msg.id === null
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  }
  if (API_KEY) {
    headers.Authorization = `Bearer ${API_KEY}`
  }

  try {
    const res = await fetch(TARGET_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(msg),
    })

    if (res.status === 202 || res.status === 204 || isNotification) {
      return
    }

    const contentType = res.headers.get('content-type') || ''
    const text = await res.text()
    if (!text.trim()) return

    if (contentType.includes('text/event-stream')) {
      for (const line of text.split(/\r?\n/)) {
        if (line.startsWith('data:')) {
          const data = line.slice(5).trim()
          if (data) process.stdout.write(`${data}\n`)
        }
      }
      return
    }

    process.stdout.write(`${text.trim()}\n`)
  } catch (err) {
    if (isNotification) return
    const detail = err instanceof Error ? err.message : String(err)
    writeStdout({
      jsonrpc: '2.0',
      id: msg.id,
      error: {
        code: -32000,
        message: `Cannot reach sEMG Acquisition MCP server at ${TARGET_URL} (${detail}). Start the web app first (start-app.bat or npm run start).`,
      },
    })
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
})

rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  void forwardJsonRpc(trimmed)
})

rl.on('close', () => {
  process.exit(0)
})
