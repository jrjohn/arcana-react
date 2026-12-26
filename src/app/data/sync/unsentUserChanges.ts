// =============================================================================
// Unsent User Changes - pure rules for the offline queue
// =============================================================================
// The caches hold what the server said. A change the server does not have yet lives only in the
// queue and is laid over the cached data, so neither a fetch nor an expired cache can overwrite it.
// =============================================================================

import type { CreateUserDto, PaginatedResponse, UpdateUserDto, User } from '@/app/domain/entities/user.model'
import { userMapper } from '../mappers/userMapper'
import type { PendingOperation } from '../storage/indexedDbService'

/** The user as this device sees it: null if deleted here, undefined if neither side knows it */
export function withUnsentChanges(
  user: User | undefined,
  id: string,
  operations: PendingOperation[]
): User | null | undefined {
  let result: User | null | undefined = user
  for (const op of operations) {
    if (op.entityId !== id) continue
    if (op.type === 'delete') {
      result = null
    } else if (op.type === 'create') {
      result = createdHere(op)
    } else if (result) {
      result = userMapper.applyUpdate(result, op.payload as UpdateUserDto)
    }
  }
  return result
}

/** Users created here that the server does not know yet, newest first */
export function usersCreatedHere(operations: PendingOperation[]): User[] {
  return operations
    .filter((op) => op.type === 'create')
    .map((op) => withUnsentChanges(undefined, op.entityId, operations))
    .filter((user): user is User => Boolean(user))
    .reverse()
}

/** A page of the server's list with the unsent changes on top; users created here open page 1 */
export function listWithUnsentChanges(
  list: PaginatedResponse<User>,
  operations: PendingOperation[],
  search?: string
): PaginatedResponse<User> {
  if (operations.length === 0) return list

  const known = list.data
    .map((user) => withUnsentChanges(user, user.id, operations))
    .filter((user): user is User => Boolean(user))
  const created = usersCreatedHere(operations).filter((user) => matchesSearch(user, search))

  return {
    ...list,
    data: list.page === 1 ? [...created, ...known] : known,
    total: list.total + created.length - (list.data.length - known.length),
  }
}

export function matchesSearch(user: User, search?: string): boolean {
  if (!search) return true
  const query = search.toLowerCase()
  return [user.firstName, user.lastName, user.email].some((text) => text.toLowerCase().includes(query))
}

export interface QueueCleanup {
  /** Operations that no longer need to be sent */
  drop: PendingOperation[]
  /** A refused operation that now carries a newer edit and may be sent again */
  revise?: PendingOperation
}

/**
 * Finds the first thing a newer change made superfluous:
 * - a user created and deleted here never needs to reach the server,
 * - a newer edit corrects a refused one, and a newer deletion replaces it.
 */
export function findSuperseded(operations: PendingOperation[]): QueueCleanup | null {
  for (const id of new Set(operations.map((op) => op.entityId))) {
    const ofUser = operations.filter((op) => op.entityId === id)
    if (ofUser.at(-1)?.type === 'delete' && ofUser.some((op) => op.type === 'create')) {
      return { drop: ofUser }
    }

    const index = ofUser.findIndex((op) => op.status === 'failed' && op.type !== 'delete')
    const newer = index >= 0 ? ofUser[index + 1] : undefined
    if (!newer) continue

    const refused = ofUser[index]
    if (newer.type === 'delete') return { drop: [refused] }
    return {
      drop: [newer],
      revise: { ...refused, payload: { ...(refused.payload as object), ...(newer.payload as object) } },
    }
  }
  return null
}

function createdHere(op: PendingOperation): User {
  const createdAt = new Date(op.timestamp)
  const dto = op.payload as CreateUserDto
  return { ...userMapper.createOfflineUser(dto), id: op.entityId, createdAt, updatedAt: createdAt }
}
