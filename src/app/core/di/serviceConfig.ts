// =============================================================================
// Service Configuration - DI Registration
// =============================================================================
// Configures and registers all services in the DI container.
// This is the composition root where implementations are bound to interfaces.
// =============================================================================

import { DIContainer, ServiceTokens } from './container'
import { userService } from '@/app/data/services/impl/userServiceImpl'

// =============================================================================
// Service Registration
// =============================================================================

/**
 * Configure all services in the DI container
 * Call this once at application startup
 */
export function configureServices(container: DIContainer): void {
  // Register UserService implementation
  container.register(ServiceTokens.UserService, userService)

  // Future services can be registered here:
  // container.register(ServiceTokens.ProjectService, projectService)
  // container.register(ServiceTokens.AuthService, authService)
}

/**
 * Send what an earlier visit could not send. The browser reports no "online" event for a page that
 * is opened with a working connection, so this cannot be left to the reconnect handler.
 */
export async function startServices(container: DIContainer): Promise<void> {
  try {
    await container.resolve(ServiceTokens.UserService).syncPendingOperations()
  } catch (error) {
    // The queue is untouched; the next reconnect or start tries again
    console.error('[Startup] Could not send the unsent changes:', error)
  }
}

/**
 * Configure services with mock implementations (for testing)
 */
export function configureTestServices(
  container: DIContainer,
  mocks: Partial<{
    userService: typeof userService
  }> = {}
): void {
  // Use provided mocks or fall back to real implementations
  container.register(ServiceTokens.UserService, mocks.userService ?? userService)
}
