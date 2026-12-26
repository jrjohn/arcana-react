// =============================================================================
// User Repository - 4-Layer Caching Architecture
// =============================================================================
// Layer 1: Memory Cache (instant, session-only)
// Layer 2: LRU Cache with TTL (fast, session-only)
// Layer 3: IndexedDB (persistent, survives restarts)
// Layer 4: API (network, source of truth)
// =============================================================================

import { signal, computed } from '@preact/signals-react'
import { Subject, BehaviorSubject } from 'rxjs'

import { APP_CONSTANTS } from '@/app/core/constants/app.constants'
import { AppError, ErrorCategory } from '@/app/domain/entities/app-error.model'
import type { User, CreateUserDto, UpdateUserDto, PaginatedResponse, PaginationParams } from '@/app/domain/entities/user.model'
import type { UnsentUserChanges } from '@/app/domain/entities/unsent-changes.model'
import { networkStatusService, type NetworkInfo } from '@/app/domain/services/networkStatusService'
import { memoryCacheService } from '../storage/memoryCacheService'
import { lruCacheService } from '../storage/lruCacheService'
import { indexedDbService, type PendingOperation } from '../storage/indexedDbService'
import { findSuperseded, listWithUnsentChanges, matchesSearch, withUnsentChanges } from '../sync/unsentUserChanges'
import { apiService } from '../api/apiService'
import { userMapper, type UserApiDto, type PaginatedApiResponse } from '../mappers/userMapper'

/**
 * Cache keys
 */
const CACHE_KEYS = {
  USER: (id: string) => `user:${id}`,
  USER_LIST: (page: number, pageSize: number, search?: string) =>
    `users:list:${page}:${pageSize}:${search || ''}`,
  ALL_USERS: 'users:all',
}

/**
 * After a lost connection the browser may keep reporting "online", so no event announces that
 * sending would work again. Unsent changes are therefore retried after 30 s, doubling up to 5 min.
 */
const RETRY_DELAY_MIN = 30_000
const RETRY_DELAY_MAX = 300_000

/** No answer: the connection was lost, timed out or was never there */
const isConnectionError = (error: unknown): boolean =>
  error instanceof AppError && error.category === ErrorCategory.NETWORK

const isNotFound = (error: unknown): boolean =>
  error instanceof AppError && error.category === ErrorCategory.NOT_FOUND

/**
 * Repository state
 */
interface RepositoryState {
  loading: boolean
  error: string | null
  lastSync: Date | null
}

/**
 * User Repository
 * Implements offline-first 4-layer caching strategy
 */
class UserRepository {
  // Reactive state
  private readonly state = signal<RepositoryState>({
    loading: false,
    error: null,
    lastSync: null,
  })

  // Users cache for reactive updates
  private readonly usersSubject = new BehaviorSubject<User[]>([])
  private readonly userUpdates = new Subject<{ type: 'create' | 'update' | 'delete'; user: User }>()

  private readonly queueUpdates = new Subject<void>()

  // Ids given offline -> ids of the server, for screens that were opened with the offline id
  private readonly serverIds = new Map<string, string>()

  private syncQueue: Promise<unknown> = Promise.resolve()
  private snapshotQueue: Promise<unknown> = Promise.resolve()
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private retryDelay = RETRY_DELAY_MIN

  // Computed values
  readonly loading = computed(() => this.state.value.loading)
  readonly error = computed(() => this.state.value.error)
  readonly lastSync = computed(() => this.state.value.lastSync)

  constructor() {
    // Subscribe to network changes to sync when coming online
    networkStatusService.onChange$.subscribe((info: NetworkInfo) => {
      if (info.isOnline) {
        void this.syncPendingOperations()
      }
    })
  }

  // ==========================================================================
  // CRUD Operations
  // ==========================================================================

  /**
   * Get user by ID (4-layer lookup)
   */
  async getById(requestedId: string): Promise<User | null> {
    const id = this.currentId(requestedId)
    const cacheKey = CACHE_KEYS.USER(id)

    // Layer 1: Memory Cache
    const memoryResult = memoryCacheService.get<User>(cacheKey)
    if (memoryResult) {
      console.log('[Cache L1] Memory hit:', id)
      return memoryResult
    }

    // Layer 2: LRU Cache
    const lruResult = lruCacheService.get<User>(cacheKey)
    if (lruResult) {
      console.log('[Cache L2] LRU hit:', id)
      memoryCacheService.set(cacheKey, lruResult)
      return lruResult
    }

    // Layer 3: IndexedDB
    const indexedDbResult = await indexedDbService.getCache<User>(cacheKey)
    if (indexedDbResult) {
      console.log('[Cache L3] IndexedDB hit:', id)
      lruCacheService.set(cacheKey, indexedDbResult)
      memoryCacheService.set(cacheKey, indexedDbResult)
      return indexedDbResult
    }

    // Layer 4: API
    if (!networkStatusService.isCurrentlyOnline()) {
      return this.getOfflineUser(id)
    }

    try {
      console.log('[Cache L4] API fetch:', id)
      this.setLoading(true)

      const response = await apiService.get<UserApiDto>(`/users/${id}`)
      const user = userMapper.toDomain(response.data)

      await this.remember([user])
      const current = withUnsentChanges(user, id, await this.getUnsentOperations()) ?? null

      // Populate all cache layers
      if (current) await this.cacheUser(current)

      return current
    } catch (error) {
      this.setError((error as Error).message)
      return isConnectionError(error) ? this.getOfflineUser(id) : null
    } finally {
      this.setLoading(false)
    }
  }

  /**
   * Get paginated users list
   */
  async getList(params: PaginationParams, search?: string): Promise<PaginatedResponse<User>> {
    const cacheKey = CACHE_KEYS.USER_LIST(params.page, params.pageSize, search)

    // Check LRU cache first (skip memory for lists)
    const cachedResult = lruCacheService.get<PaginatedResponse<User>>(cacheKey)
    if (cachedResult) {
      console.log('[Cache L2] List hit')
      return this.withUnsentChanges(cachedResult, search)
    }

    // Check IndexedDB
    const indexedDbResult = await indexedDbService.getCache<PaginatedResponse<User>>(cacheKey)
    if (indexedDbResult) {
      console.log('[Cache L3] List hit')
      lruCacheService.set(cacheKey, indexedDbResult)
      return this.withUnsentChanges(indexedDbResult, search)
    }

    // Fetch from API
    if (!networkStatusService.isCurrentlyOnline()) {
      return this.getOfflineList(params, search)
    }

    try {
      this.setLoading(true)

      const queryParams = new URLSearchParams({
        page: params.page.toString(),
        per_page: params.pageSize.toString(),
      })

      if (search) {
        queryParams.append('search', search)
      }

      const response = await apiService.get<PaginatedApiResponse<UserApiDto>>(
        `/users?${queryParams.toString()}`
      )

      const result = userMapper.toPaginatedDomain(response.data)

      // Cache the result
      lruCacheService.set(cacheKey, result, APP_CONSTANTS.CACHE.LIST_TTL)
      await indexedDbService.setCache(cacheKey, result, APP_CONSTANTS.CACHE.LIST_TTL)

      await this.remember(result.data)

      // Cache individual users
      const current = await this.withUnsentChanges(result, search)
      for (const user of current.data) {
        await this.cacheUser(user)
      }

      this.state.value = { ...this.state.value, lastSync: new Date() }
      this.usersSubject.next(current.data)

      return current
    } catch (error) {
      this.setError((error as Error).message)
      return this.getOfflineList(params, search)
    } finally {
      this.setLoading(false)
    }
  }

  /**
   * Create new user
   */
  async create(dto: CreateUserDto): Promise<User> {
    if (!networkStatusService.isCurrentlyOnline()) {
      return this.createOffline(dto)
    }

    try {
      this.setLoading(true)

      const response = await apiService.post<UserApiDto>(
        '/users',
        userMapper.toCreateApiDto(dto)
      )

      const user = userMapper.toDomain(response.data)

      // Cache and notify
      await this.remember([user])
      await this.cacheUser(user)
      await this.invalidateListCache()
      this.userUpdates.next({ type: 'create', user })

      return user
    } catch (error) {
      // No answer: keep the change and send it later. The server may already have received this
      // request; the API has no idempotency key, so sending it again can create the user twice.
      if (isConnectionError(error)) {
        this.scheduleRetry()
        return this.createOffline(dto)
      }
      throw error
    } finally {
      this.setLoading(false)
    }
  }

  /**
   * Update existing user
   */
  async update(requestedId: string, dto: UpdateUserDto): Promise<User> {
    const id = this.currentId(requestedId)
    const existingUser = await this.getById(id)
    if (!existingUser) {
      throw new Error('User not found')
    }

    if (!networkStatusService.isCurrentlyOnline()) {
      return this.updateOffline(existingUser, dto)
    }

    // Older changes of this user must reach the server first
    if (await this.hasUnsentChanges(id)) {
      const user = await this.updateOffline(existingUser, dto)
      await this.syncOrThrow(id)
      return (await this.getById(id)) ?? user
    }

    try {
      this.setLoading(true)

      const response = await apiService.put<UserApiDto>(
        `/users/${id}`,
        userMapper.toUpdateApiDto(dto)
      )

      const user = this.mergeAnswer(userMapper.applyUpdate(existingUser, dto), response.data)

      // Update cache and notify
      await this.remember([user])
      await this.cacheUser(user)
      await this.invalidateListCache()
      this.userUpdates.next({ type: 'update', user })

      return user
    } catch (error) {
      // No answer: keep the change and send it later
      if (isConnectionError(error)) {
        this.scheduleRetry()
        return this.updateOffline(existingUser, dto)
      }
      throw error
    } finally {
      this.setLoading(false)
    }
  }

  /**
   * Delete user
   */
  async delete(requestedId: string): Promise<void> {
    const id = this.currentId(requestedId)
    const existingUser = await this.getById(id)
    if (!existingUser) {
      throw new Error('User not found')
    }

    if (!networkStatusService.isCurrentlyOnline()) {
      await this.deleteOffline(id, existingUser)
      return
    }

    if (await this.hasUnsentChanges(id)) {
      await this.deleteOffline(id, existingUser)
      await this.syncOrThrow(id)
      return
    }

    try {
      this.setLoading(true)

      await apiService.delete(`/users/${id}`)

      // Remove from cache
      await this.removeFromCache(id)
      await this.forget(id)
      await this.invalidateListCache()
      this.userUpdates.next({ type: 'delete', user: existingUser })
    } catch (error) {
      // No answer: keep the change and send it later
      if (isConnectionError(error)) {
        this.scheduleRetry()
        await this.deleteOffline(id, existingUser)
        return
      }
      throw error
    } finally {
      this.setLoading(false)
    }
  }

  // ==========================================================================
  // Offline Operations
  // ==========================================================================

  /**
   * Create user offline
   */
  private async createOffline(dto: CreateUserDto): Promise<User> {
    const user = userMapper.createOfflineUser(dto)

    // Queue first: once this returns the change is safe
    await indexedDbService.addPendingOperation({
      type: 'create',
      entity: 'user',
      entityId: user.id,
      payload: dto,
      maxRetries: 3,
    })
    await this.cacheUser(user)

    this.userUpdates.next({ type: 'create', user })
    this.queueUpdates.next()

    return user
  }

  /**
   * Update user offline
   */
  private async updateOffline(existingUser: User, dto: UpdateUserDto): Promise<User> {
    const updatedUser = userMapper.applyUpdate(existingUser, dto)

    // Keep a base for the change that outlives the cache entry
    if (!(await this.hasUnsentChanges(existingUser.id))) await this.remember([existingUser])

    await indexedDbService.addPendingOperation({
      type: 'update',
      entity: 'user',
      entityId: existingUser.id,
      payload: dto,
      maxRetries: 3,
    })
    await this.cacheUser(updatedUser)

    this.userUpdates.next({ type: 'update', user: updatedUser })
    this.queueUpdates.next()

    return updatedUser
  }

  /**
   * Delete user offline
   */
  private async deleteOffline(id: string, user: User): Promise<void> {
    await indexedDbService.addPendingOperation({
      type: 'delete',
      entity: 'user',
      entityId: id,
      payload: null,
      maxRetries: 3,
    })
    await this.removeFromCache(id)

    this.userUpdates.next({ type: 'delete', user })
    this.queueUpdates.next()
  }

  /**
   * Get list without the server: every user seen in the last 30 days plus the unsent changes
   */
  private async getOfflineList(
    params: PaginationParams,
    search?: string
  ): Promise<PaginatedResponse<User>> {
    const known = await this.getSnapshot()
    // The whole list as one page, so that paging starts after the unsent changes are in
    const { data } = await this.withUnsentChanges(
      { data: known, page: 1, pageSize: known.length, total: known.length, totalPages: 1 }
    )
    const filtered = data.filter((user) => matchesSearch(user, search))
    const start = (params.page - 1) * params.pageSize

    return {
      data: filtered.slice(start, start + params.pageSize),
      page: params.page,
      pageSize: params.pageSize,
      total: filtered.length,
      totalPages: Math.ceil(filtered.length / params.pageSize),
    }
  }

  private async getOfflineUser(id: string): Promise<User | null> {
    const known = (await this.getSnapshot()).find((user) => user.id === id)
    return withUnsentChanges(known, id, await this.getUnsentOperations()) ?? null
  }

  private async getSnapshot(): Promise<User[]> {
    return (await indexedDbService.getCache<User[]>(CACHE_KEYS.ALL_USERS)) ?? []
  }

  /** Add what the server said to the list that is shown without a connection */
  private remember(users: User[]): Promise<void> {
    return this.changeSnapshot((known) => {
      const byId = new Map(known.map((user) => [user.id, user]))
      for (const user of users) byId.set(user.id, user)
      return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }))
    })
  }

  private forget(id: string): Promise<void> {
    return this.changeSnapshot((known) => known.filter((user) => user.id !== id))
  }

  /** One change at a time, otherwise two overlapping ones would lose the first */
  private changeSnapshot(change: (known: User[]) => User[]): Promise<void> {
    const run = this.snapshotQueue.then(async () => {
      const users = change(await this.getSnapshot())
      await indexedDbService.setCache(CACHE_KEYS.ALL_USERS, users, APP_CONSTANTS.CACHE.OFFLINE_TTL)
    })
    this.snapshotQueue = run.catch(() => undefined)
    return run
  }

  // ==========================================================================
  // Unsent Changes
  // ==========================================================================

  private getUnsentOperations(): Promise<PendingOperation[]> {
    return indexedDbService.getUnsentOperations('user')
  }

  private async hasUnsentChanges(id: string): Promise<boolean> {
    return (await this.getUnsentOperations()).some((op) => op.entityId === id)
  }

  private async withUnsentChanges(
    list: PaginatedResponse<User>,
    search?: string
  ): Promise<PaginatedResponse<User>> {
    return listWithUnsentChanges(list, await this.getUnsentOperations(), search)
  }

  private currentId(id: string): string {
    return this.serverIds.get(id) ?? id
  }

  async getUnsentChanges(): Promise<UnsentUserChanges> {
    const operations = await this.getUnsentOperations()
    const known = await this.getSnapshot()
    const refused = operations.filter((op) => op.status === 'failed')

    return {
      waiting: operations.length - refused.length,
      refused: refused.map((op) => {
        const others = operations.filter((other) => other.type !== 'delete')
        const user = withUnsentChanges(known.find((u) => u.id === op.entityId), op.entityId, others)
        return {
          type: op.type,
          userName: user ? userMapper.getDisplayName(user) : op.entityId,
          reason: op.error ?? '',
        }
      }),
    }
  }

  async retryRefusedChanges(): Promise<void> {
    for (const op of await this.getUnsentOperations()) {
      if (op.status === 'failed') {
        await indexedDbService.updatePendingOperation(op.id!, { status: 'pending', retries: 0 })
      }
    }
    await this.syncPendingOperations()
    this.queueUpdates.next()
  }

  async discardRefusedChanges(): Promise<void> {
    await this.exclusive(async () => {
      const operations = await this.getUnsentOperations()
      for (const refused of operations.filter((op) => op.status === 'failed')) {
        // Without the creation, later edits of that user have nothing to apply to
        const obsolete =
          refused.type === 'create' ? operations.filter((op) => op.entityId === refused.entityId) : [refused]
        for (const op of obsolete) await indexedDbService.deletePendingOperation(op.id!)
        await this.removeFromCache(refused.entityId)
      }
      await this.invalidateListCache()
    })
    this.queueUpdates.next()
  }

  // ==========================================================================
  // Sync Operations
  // ==========================================================================

  /**
   * Send the unsent changes in the order they were made. Runs on reconnect, at app start and,
   * while something is left, on a timer.
   *
   * - sent: removed from the queue
   * - no answer, 5xx, 408, 425, 429: stays in the queue however often it fails
   * - refused (other 4xx): kept as 'failed', not sent again until the user decides
   */
  async syncPendingOperations(): Promise<void> {
    if (!networkStatusService.isCurrentlyOnline()) return

    const changed = await this.exclusive(() => this.sendUnsentOperations())
    if (changed) {
      await this.invalidateListCache()
      this.queueUpdates.next()
    }
  }

  /** @returns whether the queue changed */
  private async sendUnsentOperations(): Promise<boolean> {
    const settled = new Set<number>()
    const heldBack = new Set<string>()
    let changed = false

    for (;;) {
      const operations = await this.dropSuperseded(settled)
      const op = operations.find(
        ({ id, status, entityId }) => status !== 'failed' && !settled.has(id!) && !heldBack.has(entityId)
      )
      if (!op) break

      try {
        await this.send(op)
        settled.add(op.id!)
        changed = true
      } catch (error) {
        if (await this.keepAfterFailure(op, error)) {
          settled.add(op.id!)
          changed = true
        } else {
          // Later changes of the same user build on this one
          heldBack.add(op.entityId)
        }
        if (isConnectionError(error)) break
      }
    }

    if (heldBack.size > 0) {
      this.scheduleRetry()
    } else {
      clearTimeout(this.retryTimer)
      this.retryTimer = undefined
      this.retryDelay = RETRY_DELAY_MIN
    }
    return changed
  }

  /** @returns whether the operation is now refused */
  private async keepAfterFailure(op: PendingOperation, error: unknown): Promise<boolean> {
    if (error instanceof AppError && error.isRetryable()) return false

    const retries = op.retries + 1
    const refused = (error instanceof AppError && error.isRefusal()) || retries >= op.maxRetries
    await indexedDbService.updatePendingOperation(
      op.id!,
      refused ? { status: 'failed', error: (error as Error).message } : { status: 'pending', retries }
    )
    return refused
  }

  /** @param settled ids not to be sent again in this run; a revised change may */
  private async dropSuperseded(settled: Set<number>): Promise<PendingOperation[]> {
    for (;;) {
      const operations = await this.getUnsentOperations()
      const superseded = findSuperseded(operations)
      if (!superseded) return operations

      const { drop, revise } = superseded
      if (revise) {
        await indexedDbService.updatePendingOperation(revise.id!, {
          payload: revise.payload,
          status: 'pending',
          retries: 0,
        })
        settled.delete(revise.id!)
      }
      for (const op of drop) await indexedDbService.deletePendingOperation(op.id!)
    }
  }

  private send(op: PendingOperation): Promise<void> {
    switch (op.type) {
      case 'create':
        return this.syncCreate(op)
      case 'update':
        return this.syncUpdate(op)
      case 'delete':
        return this.syncDelete(op)
    }
  }

  /** Send what is queued and report a refusal of this user's change to the caller */
  private async syncOrThrow(id: string): Promise<void> {
    await this.syncPendingOperations()
    const currentId = this.currentId(id)
    const refused = (await this.getUnsentOperations()).find(
      (op) => op.entityId === currentId && op.status === 'failed'
    )
    if (refused) throw new Error(refused.error)
  }

  /**
   * One sender at a time, also across tabs: they share the queue, and two of them would send
   * every change twice.
   */
  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    if ('locks' in navigator) {
      return navigator.locks.request('arcana-user-sync', task) as Promise<T>
    }
    const run = this.syncQueue.then(task)
    this.syncQueue = run.catch(() => undefined)
    return run
  }

  private scheduleRetry(): void {
    if (this.retryTimer !== undefined) return
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined
      void this.syncPendingOperations()
    }, this.retryDelay)
    this.retryDelay = Math.min(this.retryDelay * 2, RETRY_DELAY_MAX)
  }

  private async syncCreate(op: PendingOperation): Promise<void> {
    const dto = op.payload as CreateUserDto
    const response = await apiService.post<UserApiDto>('/users', userMapper.toCreateApiDto(dto))
    const user = userMapper.toDomain(response.data)

    await indexedDbService.completeCreate(op.id!, op.entityId, user.id)
    this.serverIds.set(op.entityId, user.id)

    // Remove offline user and cache real user
    await this.removeFromCache(op.entityId)
    await this.cacheServerUser(user)
  }

  private async syncUpdate(op: PendingOperation): Promise<void> {
    const dto = op.payload as UpdateUserDto
    // An edit saved with the offline id while the creation was being sent
    const id = this.currentId(op.entityId)
    const response = await apiService.put<UserApiDto>(`/users/${id}`, userMapper.toUpdateApiDto(dto))
    await indexedDbService.deletePendingOperation(op.id!)

    const known = (await this.getSnapshot()).find((user) => user.id === id)
    if (known) await this.cacheServerUser(this.mergeAnswer(userMapper.applyUpdate(known, dto), response.data))
  }

  private async syncDelete(op: PendingOperation): Promise<void> {
    const id = this.currentId(op.entityId)
    try {
      await apiService.delete(`/users/${id}`)
    } catch (error) {
      // Already gone: that is what the user wanted
      if (!isNotFound(error)) throw error
    }
    await indexedDbService.deletePendingOperation(op.id!)
    await this.removeFromCache(id)
    await this.forget(id)
  }

  /** The answer to a PUT may hold only the fields that were sent */
  private mergeAnswer(user: User, answer: Partial<UserApiDto>): User {
    return userMapper.toDomain({ ...userMapper.toApiDto(user), ...answer, id: user.id })
  }

  /** Cache what the server said, with the user's later unsent changes on top */
  private async cacheServerUser(user: User): Promise<void> {
    await this.remember([user])
    const current = withUnsentChanges(user, user.id, await this.getUnsentOperations())
    if (current) await this.cacheUser(current)
  }

  // ==========================================================================
  // Cache Management
  // ==========================================================================

  /**
   * Cache user in all layers
   */
  private async cacheUser(user: User): Promise<void> {
    const cacheKey = CACHE_KEYS.USER(user.id)

    memoryCacheService.set(cacheKey, user)
    lruCacheService.set(cacheKey, user, APP_CONSTANTS.CACHE.DEFAULT_TTL)
    await indexedDbService.setCache(cacheKey, user, APP_CONSTANTS.CACHE.LONG_TTL)
  }

  /**
   * Remove user from all cache layers
   */
  private async removeFromCache(id: string): Promise<void> {
    const cacheKey = CACHE_KEYS.USER(id)

    memoryCacheService.delete(cacheKey)
    lruCacheService.delete(cacheKey)
    await indexedDbService.deleteCache(cacheKey)
  }

  /**
   * Invalidate list cache
   */
  private async invalidateListCache(): Promise<void> {
    memoryCacheService.clearByPrefix('users:list')
    lruCacheService.clearByPrefix('users:list')
    await indexedDbService.clearCacheByPrefix('users:list')
  }

  /**
   * Clear all user cache
   */
  async clearCache(): Promise<void> {
    memoryCacheService.clearByPrefix('user')
    lruCacheService.clearByPrefix('user')
    await indexedDbService.clearCacheByPrefix('user')
  }

  // ==========================================================================
  // State Management
  // ==========================================================================

  private setLoading(loading: boolean): void {
    this.state.value = { ...this.state.value, loading }
  }

  private setError(error: string | null): void {
    this.state.value = { ...this.state.value, error }
  }

  /**
   * Observable for user updates
   */
  get updates$() {
    return this.userUpdates.asObservable()
  }

  /** Emits when a change was queued, sent or refused */
  get queueUpdates$() {
    return this.queueUpdates.asObservable()
  }

  /**
   * Get cache statistics
   */
  async getCacheStats() {
    return {
      memory: memoryCacheService.stats,
      lru: lruCacheService.stats,
      indexedDb: await indexedDbService.getStats(),
    }
  }
}

// Export singleton instance
export const userRepository = new UserRepository()
