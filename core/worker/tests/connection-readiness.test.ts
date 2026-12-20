import { describe, it, expect } from 'vitest'
import { activeConnectedPlatforms, unresolvedRequiredConnections } from '../src/planning/connection-readiness'

describe('activeConnectedPlatforms', () => {
  it('should return platforms with connected and non-expired status', () => {
    const connections = [
      { platform: 'provider_a', status: 'connected', expires_at: null },
      { platform: 'provider_b', status: 'connected', expires_at: new Date(Date.now() + 86400000).toISOString() },
      { platform: 'provider_c', status: 'connected', expires_at: new Date(Date.now() - 86400000).toISOString() },
    ] as const

    const result = activeConnectedPlatforms(connections)

    expect(result).toContain('provider_a')
    expect(result).toContain('provider_b')
    expect(result).not.toContain('provider_c')
  })

  it('should return empty set for no connections', () => {
    const result = activeConnectedPlatforms([])
    expect(result).toHaveLength(0)
  })

  it('should return empty set for all expired connections', () => {
    const connections = [
      { platform: 'provider_a', status: 'connected', expires_at: new Date(Date.now() - 86400000).toISOString() },
    ] as const

    const result = activeConnectedPlatforms(connections)
    expect(result).toHaveLength(0)
  })

  it('should handle connections without expires_at', () => {
    const connections = [
      { platform: 'provider_a', status: 'connected' },
    ] as const

    const result = activeConnectedPlatforms(connections)
    expect(result).toContain('provider_a')
  })
})

describe('unresolvedRequiredConnections', () => {
  const mockPlan = {
    connection_plan: {
      platforms: [
        { platform: 'provider_a', required: true, status: 'connected' },
        { platform: 'provider_b', required: true, status: 'missing' },
        { platform: 'provider_c', required: false, status: 'missing' },
        { platform: 'provider_d', required: true, status: 'skipped' },
      ] as const,
    },
  } as const

  it('should return required platforms that are not connected or skipped', () => {
    const result = unresolvedRequiredConnections(mockPlan)
    expect(result).toContain('provider_b')
    expect(result).not.toContain('provider_a')
    expect(result).not.toContain('provider_d')
  })

  it('should honor connectedPlatforms filter', () => {
    const result = unresolvedRequiredConnections(mockPlan, new Set(['provider_a']))
    expect(result).not.toContain('provider_a')
    expect(result).toContain('provider_b')
  })

  it('should return only required platforms', () => {
    const result = unresolvedRequiredConnections(mockPlan)
    expect(result).not.toContain('provider_c') // not required
    expect(result).not.toContain('provider_d') // skipped
  })

  it('should work with undefined connectedPlatforms', () => {
    const result = unresolvedRequiredConnections(mockPlan, undefined)
    // provider_a is connected, provider_b is missing (required but not connected)
    expect(result).not.toContain('provider_a')
    expect(result).toContain('provider_b')
  })
})