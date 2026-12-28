import { createContext, useContext } from 'react'

// =============================================================================
// Types
// =============================================================================

export type Language = 'en' | 'zh' | 'zh-TW' | 'es' | 'fr' | 'de'

export interface LanguageConfig {
  code: Language
  name: string
  nativeName: string
  flag: string
}

export interface I18nContextType {
  currentLanguage: Language
  currentLanguageConfig: LanguageConfig
  languages: LanguageConfig[]
  setLanguage: (language: Language) => void
  t: (key: string, params?: Record<string, string | number>) => string
  translate: (key: string, params?: Record<string, string | number>) => string
}

// =============================================================================
// Context
// =============================================================================

export const I18nContext = createContext<I18nContextType | null>(null)

// =============================================================================
// Hook
// =============================================================================

export function useI18n(): I18nContextType {
  const context = useContext(I18nContext)
  if (!context) {
    throw new Error('useI18n must be used within an I18nProvider')
  }
  return context
}

// Shorthand hook for just the translate function
export function useTranslation() {
  const { t } = useI18n()
  return t
}
