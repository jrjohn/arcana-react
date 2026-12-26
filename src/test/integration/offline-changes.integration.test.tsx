// =============================================================================
// Offline changes - form service -> repository -> queue -> HTTP client -> server
// =============================================================================
// Nothing in the app is mocked: real axios client with its interceptors, real Dexie queue (on an
// in-memory IndexedDB) and a real HTTP server on localhost that can stop answering, drop the
// connection or refuse. So the errors are the ones the client really produces.
// =============================================================================
/// <reference types="node" />

import 'fake-indexeddb/auto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { configureServices, container, DIProvider, ServiceTokens } from '@/app/core/di'
import { apiService } from '@/app/data/api/apiService'
import { indexedDbService } from '@/app/data/storage/indexedDbService'
import { I18nProvider } from '@core/providers/I18nProvider'
import { UserListComponent } from '@presentation/features/users/user-list/UserListComponent'

type Row = Record<string, unknown>
type Failure = 'no-answer' | 'drop' | number

const rows = new Map<string, Row>()
let writes: Array<{ request: string; body: Row }> = []
let failure: Failure | null = null
/** The server does the work, but its answer never arrives */
let losesAnswer = false
let duringWrite: (() => Promise<unknown>) | null = null
let server: Server
let uuid = 0

const ada = { id: '1', email: 'ada@server.test', first_name: 'Ada', last_name: 'Lovelace', avatar: '' }
const grace = { email: 'grace@new.test', firstName: 'Grace', lastName: 'Hopper' }

function apply(method: string, id: string | undefined, body: Row): [number, unknown] {
  if (method === 'POST') {
    const newId = String(Math.max(0, ...[...rows.keys()].map(Number)) + 1)
    rows.set(newId, { ...body, id: newId })
    return [201, rows.get(newId)]
  }
  if (!id || !rows.has(id)) return [404, {}]
  if (method === 'DELETE') {
    rows.delete(id)
    return [204, null]
  }
  rows.set(id, { ...rows.get(id), ...body })
  return [200, body] // like reqres.in: only what was sent
}

function read(id: string | undefined): [number, unknown] {
  if (id) return rows.has(id) ? [200, rows.get(id)] : [404, {}]
  const data = [...rows.values()]
  return [200, { data, page: 1, per_page: 6, total: data.length, total_pages: 1 }]
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      void (async () => {
        res.setHeader('Access-Control-Allow-Origin', '*')
        res.setHeader('Access-Control-Allow-Headers', '*, authorization, content-type, x-api-key, x-request-id, x-csrf-token, x-xsrf-token')
        res.setHeader('Access-Control-Allow-Methods', '*, PUT, DELETE')
        const method = req.method ?? ''
        if (method === 'OPTIONS') return res.writeHead(204).end()

        const id = new URL(req.url ?? '', 'http://x').pathname.split('/')[2]
        let answer: [number, unknown]
        if (method === 'GET') {
          if (failure === 'drop') return req.socket.destroy()
          answer = read(id)
        } else {
          const body = JSON.parse(Buffer.concat(chunks).toString() || '{}') as Row
          writes.push({ request: `${method} ${req.url}`, body })
          const pause = duringWrite
          duringWrite = null
          await pause?.()
          if (losesAnswer) apply(method, id, body)
          if (failure === 'no-answer') return
          if (failure === 'drop') return req.socket.destroy()
          answer = failure === null ? apply(method, id, body) : [failure, { message: `refused ${failure}` }]
        }
        res.writeHead(answer[0], { 'Content-Type': 'application/json' })
        res.end(answer[1] === null ? undefined : JSON.stringify(answer[1]))
      })()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  apiService.setBaseURL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  configureServices(container)
})

afterAll(() => {
  server.closeAllConnections()
  server.close()
})

const service = () => container.resolve(ServiceTokens.UserService)
const list = async () => (await service().getList({ page: 1, pageSize: 6 })).data!
const emails = async () => (await list()).data.map((user) => user.email)

function setOnline(online: boolean, announce = false) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
  if (announce) globalThis.dispatchEvent(new Event(online ? 'online' : 'offline'))
}

/** What remains when every cache entry has passed its time to live except the offline list */
async function expireCaches() {
  const { cache } = await indexedDbService.exportData()
  const inTwoHours = Date.now() + 2 * 3_600_000
  vi.spyOn(Date, 'now').mockReturnValue(inTwoHours)
  expect(cache.length).toBeGreaterThan(0)
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  crypto.randomUUID = () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`
  crypto.getRandomValues ??= ((array: Uint8Array) => array.fill(1)) as typeof crypto.getRandomValues
  setOnline(true)
  apiService.instance.defaults.timeout = 300
  failure = null
  losesAnswer = false
  duringWrite = null
  rows.clear()
  rows.set('1', { ...ada })
  // Let requests of the previous test's screen finish, or they fill the caches again
  await new Promise((resolve) => setTimeout(resolve, 50))
  await service().clearCache()
  await indexedDbService.clearAll()
  await service().getById('1')
  writes = []
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a write that gets no answer', () => {
  it.each<Failure>(['no-answer', 'drop'])('is queued and sent later (%s)', async (kind) => {
    failure = kind
    expect(await service().update('1', { email: 'ada@new.test' })).toMatchObject({ success: true })
    expect(await service().create(grace)).toMatchObject({ success: true })

    failure = null
    await service().syncPendingOperations()
    expect(rows.get('1')?.email).toBe('ada@new.test')
    expect(rows.get('2')).toMatchObject({ email: 'grace@new.test', first_name: 'Grace', last_name: 'Hopper' })

    failure = kind
    expect(await service().delete('1')).toMatchObject({ success: true })
    failure = null
    await service().syncPendingOperations()
    expect(rows.has('1')).toBe(false)
  })

  it('stays queued however often sending fails', async () => {
    setOnline(false)
    await service().update('1', { email: 'ada@new.test' })
    setOnline(true)
    for (const kind of ['drop', 503, 504, 408, 429, 'drop'] as Failure[]) {
      failure = kind
      await service().syncPendingOperations()
    }
    failure = null
    await service().syncPendingOperations()
    expect(rows.get('1')?.email).toBe('ada@new.test')
  })

  it('is sent again on a timer, because no "online" event follows', async () => {
    failure = 'drop'
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await service().update('1', { email: 'ada@new.test' })
    failure = null
    await vi.advanceTimersByTimeAsync(300_000)
    vi.useRealTimers()
    await waitFor(() => expect(rows.get('1')?.email).toBe('ada@new.test'))
  })

  it('KNOWN LIMIT: creates the user twice if only the answer was lost', async () => {
    losesAnswer = true
    failure = 'no-answer'
    await service().create(grace)
    losesAnswer = false
    failure = null
    await service().syncPendingOperations()
    expect([...rows.values()].filter((row) => row.email === grace.email)).toHaveLength(2)
  })
})

describe('when unsent changes are sent', () => {
  it('sends them when the browser is back online', async () => {
    setOnline(false, true)
    await service().update('1', { email: 'ada@new.test' })
    await new Promise((resolve) => setTimeout(resolve, 150)) // debounce of the status service
    expect(writes).toEqual([])

    setOnline(true, true)
    await waitFor(() => expect(rows.get('1')?.email).toBe('ada@new.test'))
  })

  it('sends them when the app starts, also one a closed tab left half sent', async () => {
    const id = await indexedDbService.addPendingOperation({
      type: 'update', entity: 'user', entityId: '1', payload: { email: 'ada@new.test' }, maxRetries: 3,
    })
    await indexedDbService.updatePendingOperation(id, { status: 'processing' })

    await import('@/App')
    await waitFor(() => expect(rows.get('1')?.email).toBe('ada@new.test'))
  })

  it('sends each change once when two triggers overlap', async () => {
    setOnline(false)
    await service().create(grace)
    setOnline(true)
    await Promise.all([service().syncPendingOperations(), service().syncPendingOperations()])
    expect(writes).toHaveLength(1)
  })

  it('sends edits of a user created offline to the id the server gave', async () => {
    setOnline(false)
    const { data: created } = await service().create(grace)
    await service().update(created!.id, { lastName: 'Murray' })
    setOnline(true)
    await service().syncPendingOperations()

    expect(writes.map((write) => write.request)).toEqual(['POST /users', 'PUT /users/2'])
    expect(rows.get('2')?.last_name).toBe('Murray')
    // A screen that was opened with the offline id still works
    expect((await service().getById(created!.id)).data).toMatchObject({ id: '2', lastName: 'Murray' })
    expect(await emails()).toEqual(['ada@server.test', 'grace@new.test'])
  })

  it('stores the id of the server for later edits, so that they survive closing the app', async () => {
    const change = { type: 'update', entity: 'user', entityId: 'offline_x', payload: {}, maxRetries: 3 } as const
    const create = await indexedDbService.addPendingOperation({ ...change, type: 'create' })
    await indexedDbService.addPendingOperation(change)
    await indexedDbService.completeCreate(create, 'offline_x', '2')
    expect(await indexedDbService.getUnsentOperations('user')).toMatchObject([{ type: 'update', entityId: '2' }])
  })

  it('keeps an edit saved while the creation is being sent', async () => {
    setOnline(false)
    const { data: created } = await service().create(grace)
    setOnline(true)
    duringWrite = async () => {
      setOnline(false)
      await service().update(created!.id, { lastName: 'Murray' })
      setOnline(true)
    }
    await service().syncPendingOperations()
    await service().syncPendingOperations()
    expect(rows.get('2')?.last_name).toBe('Murray')
  })

  it('never sends a user created and deleted offline', async () => {
    setOnline(false)
    const { data: created } = await service().create(grace)
    await service().delete(created!.id)
    setOnline(true)
    await service().syncPendingOperations()
    expect(writes).toEqual([])
    expect(await emails()).toEqual(['ada@server.test'])
  })

  it('treats the deletion of a user that is already gone as done', async () => {
    setOnline(false)
    await service().delete('1')
    rows.clear()
    setOnline(true)
    await service().syncPendingOperations()
    expect(await indexedDbService.getUnsentOperations('user')).toEqual([])
  })

  it('sends an online edit after the older unsent one', async () => {
    failure = 'drop'
    await service().update('1', { email: 'ada@new.test', firstName: 'Old' })
    failure = null
    expect(await service().update('1', { firstName: 'New' })).toMatchObject({ success: true })
    expect(rows.get('1')).toMatchObject({ email: 'ada@new.test', first_name: 'New' })
  })
})

describe('what the user sees before the change is sent', () => {
  it('has a list offline after the caches have expired', async () => {
    rows.set('2', { ...ada, id: '2', email: 'only-listed@server.test', last_name: 'Byron' })
    await list()
    setOnline(false)
    await expireCaches()
    await service().create(grace)
    expect(await emails()).toEqual(['grace@new.test', 'ada@server.test', 'only-listed@server.test'])
    expect((await service().getList({ page: 1, pageSize: 6 }, 'lovelace')).data!.total).toBe(1)
    expect(await service().getById('1')).toMatchObject({ success: true })
  })

  it('does not let fresh server data hide an unsent change', async () => {
    failure = 503
    setOnline(false)
    await service().update('1', { email: 'ada@new.test' })
    setOnline(true)
    await service().clearCache()
    expect(await emails()).toEqual(['ada@new.test'])
    expect((await service().getById('1')).data?.email).toBe('ada@new.test')

    setOnline(false)
    await service().delete('1')
    setOnline(true)
    await service().clearCache()
    expect(await emails()).toEqual([])
    expect((await service().getById('1')).success).toBe(false)
  })

  it('shows the new values after an online edit, although the answer holds only what was sent', async () => {
    await list()
    const { data: saved } = await service().update('1', { firstName: 'Augusta' })
    expect(saved).toMatchObject({ id: '1', firstName: 'Augusta', email: 'ada@server.test' })
    expect((await service().getById('1')).data).toEqual(saved)
    expect((await list()).data[0]).toMatchObject({ id: '1', firstName: 'Augusta', email: 'ada@server.test' })
  })
})

describe('a change the server refuses for good', () => {
  async function refuseOfflineEdit() {
    setOnline(false)
    await service().update('1', { email: 'bad@new.test' })
    setOnline(true)
    failure = 422
    await service().syncPendingOperations()
  }

  it('is not sent again by itself, and is kept', async () => {
    await refuseOfflineEdit()
    await service().syncPendingOperations()
    await service().syncPendingOperations()

    expect(writes).toHaveLength(1)
    expect(await service().getUnsentChanges()).toEqual({
      waiting: 0,
      refused: [{ type: 'update', userName: 'Ada Lovelace', reason: 'refused 422' }],
    })
  })

  it('does not hold up the changes of other users', async () => {
    setOnline(false)
    await service().update('1', { email: 'bad@new.test' })
    await service().create(grace)
    setOnline(true)
    failure = 422
    duringWrite = async () => setTimeout(() => (failure = null), 0)
    await service().syncPendingOperations()
    await service().syncPendingOperations()
    expect(writes.map((write) => write.request)).toContain('POST /users')
  })

  it('is replaced by a corrected edit', async () => {
    await refuseOfflineEdit()
    expect(await service().update('1', { email: 'still-bad@new.test' })).toEqual({ success: false, error: 'refused 422' })
    failure = null
    expect(await service().update('1', { email: 'good@new.test' })).toMatchObject({ success: true })
    expect(rows.get('1')?.email).toBe('good@new.test')
    expect(await service().getUnsentChanges()).toEqual({ waiting: 0, refused: [] })
  })

  it('is replaced by a deletion', async () => {
    await refuseOfflineEdit()
    failure = null
    expect(await service().delete('1')).toMatchObject({ success: true })
    expect(rows.size).toBe(0)
    expect(writes.at(-1)?.request).toBe('DELETE /users/1')
  })

  it('is reported in the user list, where it can be sent again or discarded', async () => {
    await refuseOfflineEdit()
    render(
      <DIProvider container={container}>
        <MemoryRouter>
          <I18nProvider>
            <UserListComponent />
          </I18nProvider>
        </MemoryRouter>
      </DIProvider>
    )
    expect(await screen.findByText(/Update Ada Lovelace: refused 422/)).toBeInTheDocument()
    expect((await screen.findAllByText('bad@new.test')).length).toBeGreaterThan(0)

    await userEvent.click(screen.getByRole('button', { name: 'Send again' }))
    await waitFor(() => expect(writes).toHaveLength(2))

    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.queryByText(/refused 422/)).not.toBeInTheDocument())
    expect((await screen.findAllByText('ada@server.test')).length).toBeGreaterThan(0)
    expect(screen.queryByText('bad@new.test')).not.toBeInTheDocument()
  })

  it('discards a refused creation together with its later edits', async () => {
    setOnline(false)
    const { data: created } = await service().create(grace)
    setOnline(true)
    failure = 400
    await service().syncPendingOperations()
    setOnline(false)
    await service().update(created!.id, { lastName: 'Murray' })
    expect((await service().getUnsentChanges()).waiting).toBe(1)

    await service().discardRefusedChanges()
    expect(await indexedDbService.getUnsentOperations('user')).toEqual([])
    expect(await emails()).toEqual(['ada@server.test'])
  })
})
