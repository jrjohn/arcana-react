import { createContext, useContext } from 'react'

// =============================================================================
// Types
// =============================================================================

export interface CurrentUser {
  id: string
  email: string
  firstName: string
  lastName: string
  avatar?: string
  role: 'Admin' | 'User' | 'Guest'
  status: 'online' | 'away' | 'busy' | 'offline'
}

export interface AuthContextType {
  currentUser: CurrentUser | null
  isAuthenticated: boolean
  token: string | null
  login: (email: string, password: string) => Promise<void>
  logout: () => void
  updateUser: (user: Partial<CurrentUser>) => void
}

// =============================================================================
// Context
// =============================================================================

export const AuthContext = createContext<AuthContextType | null>(null)

// =============================================================================
// Hook
// =============================================================================

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
