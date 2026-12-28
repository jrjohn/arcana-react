import { createContext, useContext, useMemo } from 'react'
import { ServiceTokens, type DIContainer, type ServiceMap, type ServiceToken } from './container'

// =============================================================================
// Context
// =============================================================================

export const DIContext = createContext<DIContainer | null>(null)

// =============================================================================
// Hooks
// =============================================================================

/**
 * Get the DI container from context
 * @throws Error if used outside DIProvider
 */
export function useDIContainer(): DIContainer {
  const container = useContext(DIContext)

  if (!container) {
    throw new Error('useDIContainer must be used within a DIProvider')
  }

  return container
}

/**
 * Resolve a service from the DI container
 * @param token - The service token to resolve
 * @returns The resolved service instance
 */
export function useService<K extends ServiceToken>(token: K): ServiceMap[K] {
  const container = useDIContainer()
  return useMemo(() => container.resolve(token), [container, token])
}

/**
 * Resolve the UserService from the DI container
 * Convenience hook for the most commonly used service
 */
export function useUserService() {
  return useService(ServiceTokens.UserService)
}
