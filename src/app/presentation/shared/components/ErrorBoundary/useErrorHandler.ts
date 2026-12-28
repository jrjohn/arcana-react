/**
 * Hook for programmatically throwing errors to be caught by ErrorBoundary
 */
export function useErrorHandler(): (error: Error) => void {
  return (error: Error) => {
    throw error
  }
}
