// =============================================================================
// DI Provider - React Context for Dependency Injection
// =============================================================================
// Provides dependency injection through React Context.
// Components can use hooks to resolve dependencies without direct imports.
// =============================================================================

import { useMemo, type ReactNode } from 'react'
import type { DIContainer } from './container'
import { DIContext } from './diContext'

// =============================================================================
// Provider Props
// =============================================================================

interface DIProviderProps {
  children: ReactNode
  container: DIContainer
}

// =============================================================================
// DI Provider Component
// =============================================================================

export function DIProvider({ children, container }: Readonly<DIProviderProps>) {
  // Memoize container to prevent unnecessary re-renders
  const value = useMemo(() => container, [container])

  return <DIContext.Provider value={value}>{children}</DIContext.Provider>
}
