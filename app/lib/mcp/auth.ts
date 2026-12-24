import crypto from 'node:crypto'
import type { NextRequest } from 'next/server'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

function stripPort(hostHeader: string): string {
  const trimmed = hostHeader.trim().toLowerCase()
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']')
    return end !== -1 ? trimmed.slice(0, end + 1) : trimmed
  }
  const colon = trimmed.indexOf(':')
  return colon !== -1 ? trimmed.slice(0, colon) : trimmed
}

function isLocalIp(rawIp: string | null | undefined): boolean {
  if (!rawIp) return false
  const first = rawIp.split(',')[0].trim().toLowerCase()
  return (
    first === '127.0.0.1' ||
    first === '::1' ||
    first === '::ffff:127.0.0.1' ||
    first === 'localhost'
  )
}

export function isLocalhostRequest(req: NextRequest): boolean {
  const forwardedFor = req.headers.get('x-forwarded-for')
  const realIp = req.headers.get('x-real-ip')
  if (forwardedFor && !isLocalIp(forwardedFor)) return false
  if (realIp && !isLocalIp(realIp)) return false

  const host = stripPort(req.headers.get('host') || req.nextUrl.hostname || '')
  return LOCAL_HOSTS.has(host)
}

function timingSafeMatch(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ba.length !== bb.length) return false
  return crypto.timingSafeEqual(ba, bb)
}

export interface McpAuthResult {
  allowed: boolean
  status?: number
  error?: string
  via: 'localhost' | 'bearer'
}

/**
 * Policy:
 *  - Localhost requests (127.0.0.1 / ::1 / localhost) are accessible without a token.
 *  - Non-localhost requests (LAN LLM hosts / XR headsets) require `Authorization: Bearer <MCP_API_KEY>`.
 */
export function authorizeMcpRequest(req: NextRequest): McpAuthResult {
  const configuredKey = (process.env.MCP_API_KEY || '').trim()
  const authHeader = req.headers.get('authorization') || ''
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i)
  const presentedToken = bearerMatch ? bearerMatch[1].trim() : ''

  if (configuredKey && presentedToken && timingSafeMatch(presentedToken, configuredKey)) {
    return { allowed: true, via: 'bearer' }
  }

  if (isLocalhostRequest(req)) {
    return { allowed: true, via: 'localhost' }
  }

  if (!configuredKey) {
    return {
      allowed: false,
      status: 401,
      error:
        'Remote MCP access requires MCP_API_KEY in .env (localhost requests work without a token).',
      via: 'bearer',
    }
  }

  return {
    allowed: false,
    status: 401,
    error: 'Unauthorized: missing or invalid Authorization: Bearer <MCP_API_KEY> header.',
    via: 'bearer',
  }
}
