import { useState, useCallback, useEffect, useMemo, type ReactNode } from 'react'
import { APP_CONSTANTS } from '@core/constants/app.constants'
import { AuthContext, type CurrentUser, type AuthContextType } from './authContext'

// =============================================================================
// Mock User Data
// =============================================================================

const MOCK_USER: CurrentUser = {
  id: '1',
  email: 'admin@arcana.io',
  firstName: 'John',
  lastName: 'Doe',
  avatar: 'https://i.pravatar.cc/150?img=8',
  role: 'Admin',
  status: 'online',
}

const MOCK_TOKEN = 'mock-jwt-token-12345'

// =============================================================================
// Helper Functions
// =============================================================================

function loadStoredAuth(): { user: CurrentUser | null; token: string | null } {
  try {
    const storedToken = localStorage.getItem(APP_CONSTANTS.STORAGE_KEYS.AUTH_TOKEN)
    const storedUser = localStorage.getItem(APP_CONSTANTS.STORAGE_KEYS.USER)

    if (storedToken && storedUser) {
      return {
        token: storedToken,
        user: JSON.parse(storedUser),
      }
    }
  } catch (error) {
    console.error('Failed to load stored auth:', error)
  }

  return { user: null, token: null }
}

// =============================================================================
// Provider Component
// =============================================================================

interface AuthProviderProps {
  children: ReactNode
}

export function AuthProvider({ children }: Readonly<AuthProviderProps>) {
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(() => {
    const { user } = loadStoredAuth()
    return user || MOCK_USER // Auto-login for demo
  })

  const [token, setToken] = useState<string | null>(() => {
    const { token } = loadStoredAuth()
    return token || MOCK_TOKEN // Auto-login for demo
  })

  const isAuthenticated = !!currentUser && !!token

  // Persist auth state
  useEffect(() => {
    if (currentUser && token) {
      localStorage.setItem(APP_CONSTANTS.STORAGE_KEYS.AUTH_TOKEN, token)
      localStorage.setItem(APP_CONSTANTS.STORAGE_KEYS.USER, JSON.stringify(currentUser))
    } else {
      localStorage.removeItem(APP_CONSTANTS.STORAGE_KEYS.AUTH_TOKEN)
      localStorage.removeItem(APP_CONSTANTS.STORAGE_KEYS.USER)
    }
  }, [currentUser, token])

  const login = useCallback(async (/* email, password */): Promise<void> => {
    // Mock login - in production, this would call an auth API
    await new Promise(resolve => setTimeout(resolve, 500))
    setCurrentUser(MOCK_USER)
    setToken(MOCK_TOKEN)
  }, [])

  const logout = useCallback(() => {
    setCurrentUser(null)
    setToken(null)
    localStorage.removeItem(APP_CONSTANTS.STORAGE_KEYS.AUTH_TOKEN)
    localStorage.removeItem(APP_CONSTANTS.STORAGE_KEYS.USER)
  }, [])

  const updateUser = useCallback((updates: Partial<CurrentUser>) => {
    setCurrentUser(prev => prev ? { ...prev, ...updates } : null)
  }, [])

  const value: AuthContextType = useMemo(() => ({
    currentUser,
    isAuthenticated,
    token,
    login,
    logout,
    updateUser,
  }), [currentUser, isAuthenticated, token, login, logout, updateUser])

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  )
}
