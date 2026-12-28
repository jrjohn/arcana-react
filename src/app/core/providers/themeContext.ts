import { createContext, useContext } from 'react'

// =============================================================================
// Types
// =============================================================================

export type Theme = 'light' | 'dark'

export interface ThemeContextType {
  theme: Theme
  isDarkMode: boolean
  toggleTheme: () => void
  setTheme: (theme: Theme) => void
}

// =============================================================================
// Context
// =============================================================================

export const ThemeContext = createContext<ThemeContextType | null>(null)

// =============================================================================
// Hook
// =============================================================================

export function useTheme(): ThemeContextType {
  const context = useContext(ThemeContext)
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider')
  }
  return context
}
