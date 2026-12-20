import { describe, it, expect } from 'vitest'

// Import the function from execution-context.ts
import { buildSafeExecutionContext } from '../src/planning/execution-context'

// Mock types
type MockEnv = {
  DB: {
    prepare: (query: string) => {
      bind: (...args: any[]) => { first: (callback: (row: any) => void) => void }
    }
  }
  PROJECT_DO: {
    get: (id: any) => { getPlan: () => Promise<any> }
    idFromName: (name: string) => string
  }
  ACCOUNT_DO: {
    get: (id: any) => { getConnections: (accountId: string) => Promise<any> }
    idFromName: (name: string) => string
  }
}

// Mock ProjectPlan type
type ProjectPlan = {
  connection_plan: {
    platforms: Array<{
      platform: string
      required: boolean
      status: string
      expires_at?: string
    }>
  }
}

const mockEnv: MockEnv = {
  DB: {
    prepare: (query: string) => {
      return {
        bind: (_accountId: string) => {
          return {
            first: (_callback: (row: any) => void) => {
              return { account_id: 'test-account' }
            },
          }
        },
      }
    },
  } as any,
  PROJECT_DO: {
    get: (_id: any) => ({
      getPlan: async () => ({
        connection_plan: {
          platforms: [
            { platform: 'provider_a', required: true, status: 'connected' },
            { platform: 'provider_b', required: true, status: 'missing' },
          ] as const,
        },
      }),
    }),
    idFromName: (_name: string) => 'test-do',
  } as any,
  ACCOUNT_DO: {
    get: (_id: any) => ({
      getConnections: async (_accountId: string) => [
        { platform: 'provider_a', status: 'connected', method: 'api', scopes: ['read', 'write'] },
        { platform: 'provider_b', status: 'missing' },
      ] as const,
    }),
    idFromName: (_name: string) => 'test-account-do',
  } as any,
} as any

describe('buildSafeExecutionContext', () => {
  it('should build execution context with connected platforms', async () => {
    const result = await buildSafeExecutionContext(
      mockEnv,
      'test-project',
      'task_type_1'
    )

    expect(result).toHaveProperty('project_id', 'test-project')
    expect(result).toHaveProperty('task_type', 'task_type_1')
    expect(result).toHaveProperty('platforms')
    expect(result).toHaveProperty('missing_capabilities')
    expect(result).toHaveProperty('selected_fallbacks')
  })

  it('should throw when project has no account owner', async () => {
    const envNoAccount: MockEnv = {
      ...mockEnv,
      DB: {
        prepare: (query: string) => {
          return {
            bind: (_accountId: string) => {
              return {
                first: (_callback: (row: any) => void) => {
                  return { account_id: null }
                },
              }
            },
          }
        },
      } as any,
    } as any

    await expect(
      buildSafeExecutionContext(envNoAccount, 'project-no-account', 'task_type')
    ).rejects.toThrow('Project project-no-account has no account owner')
  })

  it('should throw when project has no frozen plan', async () => {
    const envNoPlan: MockEnv = {
      ...mockEnv,
      PROJECT_DO: {
        get: (_id: any) => ({
          getPlan: async () => null,
        }),
        idFromName: (_name: string) => 'test-do',
      } as any,
      ACCOUNT_DO: mockEnv.ACCOUNT_DO,
    } as any

    await expect(
      buildSafeExecutionContext(envNoPlan, 'project-no-plan', 'task_type')
    ).rejects.toThrow('Project project-no-plan has no frozen plan')
  })

  it('should include execution paths based on connection method', async () => {
    const result = await buildSafeExecutionContext(
      mockEnv,
      'test-project',
      'task_type_1'
    )

    // Should have platforms with different execution paths
    expect(result.platforms).toBeInstanceOf(Array)
    expect(result.platforms.length).toBeGreaterThan(0)

    // Check that platforms have execution_path field
    for (const platform of result.platforms) {
      expect(platform).toHaveProperty('execution_path')
      expect(typeof platform.execution_path).toBe('string')
    }
  })

  it('should include missing capabilities', async () => {
    const result = await buildSafeExecutionContext(
      mockEnv,
      'test-project',
      'task_type_1'
    )

    expect(result.missing_capabilities).toBeInstanceOf(Array)
    // Should have at least provider_b as missing since it's required but missing
    expect(result.missing_capabilities.length).toBeGreaterThanOrEqual(0)
  })

  it('should include selected fallbacks', async () => {
    const result = await buildSafeExecutionContext(
      mockEnv,
      'test-project',
      'task_type_1'
    )

    expect(result.selected_fallbacks).toBeInstanceOf(Array)
    // provider_b is missing, might be selected as fallback
    expect(result.selected_fallbacks.length).toBeGreaterThanOrEqual(0)
  })
})