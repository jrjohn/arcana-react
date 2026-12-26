import { describe, expect, it } from 'vitest'
import type { PendingOperation } from '../storage/indexedDbService'
import { findSuperseded, listWithUnsentChanges, usersCreatedHere } from './unsentUserChanges'

let nextId = 0
const op = (type: PendingOperation['type'], entityId: string, payload: unknown = null, status: PendingOperation['status'] = 'pending'): PendingOperation => ({
  id: ++nextId, type, entity: 'user', entityId, payload, timestamp: 1000, retries: 0, maxRetries: 3, status,
})
const grace = { email: 'grace@x.io', firstName: 'Grace', lastName: 'Hopper' }
const user = (id: string) => ({ id, email: `${id}@x.io`, firstName: 'F', lastName: id, createdAt: new Date(0), updatedAt: new Date(0) })
const page = (number: number, ids: string[]) => ({ data: ids.map(user), page: number, pageSize: 2, total: 4, totalPages: 2 })

describe('listWithUnsentChanges', () => {
  it('returns the same list when nothing is unsent', () => {
    const list = page(1, ['1', '2'])
    expect(listWithUnsentChanges(list, [])).toBe(list)
  })

  it('applies edits and deletions, and puts users created here on page 1 only', () => {
    const ops = [op('update', '1', { email: 'new@x.io' }), op('delete', '2'), op('create', 'offline_1', grace)]
    const first = listWithUnsentChanges(page(1, ['1', '2']), ops)
    expect(first.data.map((u) => u.email)).toEqual(['grace@x.io', 'new@x.io'])
    expect(first.total).toBe(4)
    expect(listWithUnsentChanges(page(2, ['3', '4']), ops).data.map((u) => u.id)).toEqual(['3', '4'])
  })

  it('lets a search decide about users created here', () => {
    const ops = [op('create', 'offline_1', grace)]
    expect(listWithUnsentChanges(page(1, []), ops, 'HOPPER').data).toHaveLength(1)
    expect(listWithUnsentChanges(page(1, []), ops, 'ada').data).toHaveLength(0)
  })

  it('leaves out a user created and deleted here', () => {
    expect(usersCreatedHere([op('create', 'offline_1', grace), op('delete', 'offline_1')])).toEqual([])
  })
})

describe('findSuperseded', () => {
  it('keeps independent changes and waiting edits as they are', () => {
    expect(findSuperseded([op('update', '1', {}), op('update', '1', {}), op('update', '2', {}, 'failed')])).toBeNull()
  })

  it('folds a newer edit into a refused change and keeps its type', () => {
    const refused = op('create', 'offline_1', grace, 'failed')
    const newer = op('update', 'offline_1', { email: 'ok@x.io' })
    expect(findSuperseded([refused, newer])).toEqual({
      drop: [newer],
      revise: { ...refused, payload: { ...grace, email: 'ok@x.io' } },
    })
  })
})
