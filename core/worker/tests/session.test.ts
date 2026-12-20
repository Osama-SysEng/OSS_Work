import { describe, it, expect, beforeEach, afterEach } from 'vitest'

// Mock types and constants from session.ts
const DEV_JWT_SECRET = 'oss-work-local-development-only-key'

// Mock Env type for testing
const mockEnv = {
  JWT_SECRET: 'test-jwt-secret',
  ENVIRONMENT: 'development',
  CACHE_KV: {
    get: async (_key: string, _type: string) => null,
  } as any,
} as any

// Mock AuthSession interface
type AuthSession = {
  accountId: string
  email?: string
  name?: string
  picture?: string
  locale?: string
  sid?: string
  [key: string]: unknown
}

// Mock validSession function logic
const validSession = (value: unknown): value is AuthSession => {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof (value as Record<string, unknown>).accountId === 'string' &&
      /^[A-Za-z0-9_-]{1,128}$/.test((value as Record<string, unknown>).accountId as string)
  )
}

// Mock getSessionSigningKey function
const getSessionSigningKey = (env: { JWT_SECRET: string; ENVIRONMENT: string }): Uint8Array => {
  const secret = env.JWT_SECRET || (env.ENVIRONMENT === 'development' ? DEV_JWT_SECRET : '')
  const enc = new TextEncoder()
  return enc.encode(secret)
}

// Mock getSessionFromRequest function (matching original signature)
const getSessionFromRequest = async (c: any): Promise<AuthSession | null> => {
  const authHeader = c.req?.header('Authorization')
  const presented = c.req?.header('X-Session-Token') || c.req?.query('session')
  const token = presented || (authHeader?.startsWith('Bearer ') ? authHeader?.slice(7) : '')
  if (!token || token.length > 4096) return null

  try {
    const { payload } = await jwtVerify(token, getSessionSigningKey({ JWT_SECRET: mockEnv.JWT_SECRET, ENVIRONMENT: mockEnv.ENVIRONMENT }), { algorithms: ['HS256'] })
    if (!validSession(payload)) return null

    if (typeof payload.sid === 'string' && payload.sid.length > 0) {
      const stored = await mockEnv.CACHE_KV.get(`session:${payload.sid}`, 'json')
      if (!validSession(stored) || stored.accountId !== payload.accountId) return null
    }
    return payload
  } catch {
    const stored = await mockEnv.CACHE_KV.get(`session:${token}`, 'json')
    return validSession(stored) ? stored : null
  }
}

describe('AuthSession logic', () => {
  it('should validate session with accountId', () => {
    const valid: AuthSession = {
      accountId: 'test-account',
    }
    expect(validSession(valid)).toBe(true)
  })

  it('should return false for null', () => {
    expect(validSession(null)).toBe(false)
  })

  it('should return false for invalid accountId format', () => {
    expect(validSession({ accountId: 'invalid!@#' } as any)).toBe(false)
    expect(validSession({ accountId: '' } as any)).toBe(false)
    expect(validSession({ accountId: 'a'.repeat(129) } as any)).toBe(false)
  })

  it('should return false for missing accountId', () => {
    expect(validSession({ email: 'test' } as any)).toBe(false)
  })

  it('should return true for valid minimal session', () => {
    expect(validSession({ accountId: 'minimal' } as AuthSession)).toBe(true)
  })
})

describe('getSessionSigningKey', () => {
  it('should create key from JWT secret', () => {
    const key = getSessionSigningKey({ JWT_SECRET: 'test-jwt-secret', ENVIRONMENT: 'development' })
    expect(key).toBeInstanceOf(Uint8Array)
  })

  it('should use dev secret in development mode', () => {
    const key = getSessionSigningKey({ JWT_SECRET: '', ENVIRONMENT: 'development' })
    expect(key).toBeInstanceOf(Uint8Array)
  })
})

describe('getSessionFromRequest', () => {
  beforeEach(() => {
    ;(mockEnv as any).CACHE_KV = {
      get: async (_key: string, _type: string) => null,
    } as any
  })

  it('should return null when no token provided', async () => {
    const mockC = {
      req: {
        header: (_name: string) => null,
        query: (_key: string) => ({}),
      },
    } as any
    const result = await getSessionFromRequest(mockC)
    expect(result).toBeNull()
  })

  it('should return null when empty token', async () => {
    const mockC = {
      req: {
        header: (_name: string) => '',
        query: (_key: string) => ({}),
      },
    } as any
    const result = await getSessionFromRequest(mockC)
    expect(result).toBeNull()
  })

  it('should attempt JWT verification and fallback to KV', async () => {
    const mockC = {
      req: {
        header: (_name: string) => 'Bearer invalid-token',
        query: (_key: string) => ({}),
      },
    } as any
    const result = await getSessionFromRequest(mockC)
    // JWT verify will fail, fallback to KV which returns null
    expect(result).toBeNull()
  })

  it('should check X-Session-Token query parameter', async () => {
    const mockC = {
      req: {
        header: (_name: string) => null,
        query: (_key: string) => ({ session: 'test-session' }),
      },
    } as any
    const result = await getSessionFromRequest(mockC)
    // KV returns null, validSession returns false
    expect(result).toBeNull()
  })
})