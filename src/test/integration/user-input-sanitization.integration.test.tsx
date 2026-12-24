// =============================================================================
// User input sanitization - real form -> ViewModel -> service -> repository path
// =============================================================================
// Only the two edges are replaced: the HTTP adapter (an in-memory backend that
// stores exactly what it receives) and IndexedDB (jsdom has none).
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { InternalAxiosRequestConfig } from 'axios'
import { DIProvider } from '@/app/core/di'
import { configureServices } from '@/app/core/di/serviceConfig'
import { container, ServiceTokens } from '@/app/core/di/container'
import { I18nProvider } from '@core/providers/I18nProvider'
import { apiService } from '@/app/data/api/apiService'
import { networkStatusService } from '@/app/domain/services/networkStatusService'
import { UserFormComponent } from '@presentation/features/users/user-form/UserFormComponent'
import { UserDetailComponent } from '@presentation/features/users/user-detail/UserDetailComponent'

const idb = vi.hoisted(() => ({
  cache: new Map<string, unknown>(),
  pending: [] as Array<{ type: string; payload: unknown }>,
}))

vi.mock('@/app/data/storage/indexedDbService', () => ({
  indexedDbService: {
    getCache: async (key: string) => idb.cache.get(key) ?? null,
    setCache: async (key: string, value: unknown) => void idb.cache.set(key, value),
    deleteCache: async (key: string) => void idb.cache.delete(key),
    clearCacheByPrefix: async () => idb.cache.clear(),
    addPendingOperation: async (op: { type: string; payload: unknown }) => idb.pending.push(op),
    getPendingOperationsByEntity: async () => [],
  },
}))

type Row = Record<string, unknown>
const backend = new Map<string, Row>()
let requests: Array<{ method: string; body: Row }> = []

/** Stores the request body untouched and echoes it, like a backend that does no cleaning */
async function backendAdapter(config: InternalAxiosRequestConfig) {
  const method = config.method ?? 'get'
  let id = (config.url ?? '').split('/')[2]
  if (method !== 'get') {
    const body = JSON.parse(config.data as string) as Row
    requests.push({ method, body })
    id ??= '1'
    backend.set(id, { ...backend.get(id), ...body, id })
  }
  return { data: backend.get(id), status: 200, statusText: 'OK', headers: {}, config }
}

const service = () => container.resolve(ServiceTokens.UserService)

function renderAt(route: string) {
  return render(
    <DIProvider container={container}>
      <MemoryRouter initialEntries={[route]}>
        <I18nProvider>
          <Routes>
            <Route path="/users/new" element={<UserFormComponent />} />
            <Route path="/users/:id/edit" element={<UserFormComponent />} />
            <Route path="/users/:id" element={<UserDetailComponent />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>
    </DIProvider>
  )
}

function type(label: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

function submit(container: HTMLElement) {
  fireEvent.submit(container.querySelector('form')!)
}

describe('User input sanitization through the real form and service', () => {
  beforeEach(async () => {
    vi.spyOn(networkStatusService, 'isCurrentlyOnline').mockReturnValue(true)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    crypto.getRandomValues ??= ((array: Uint8Array) => array.fill(1)) as typeof crypto.getRandomValues
    apiService.instance.defaults.adapter = backendAdapter
    configureServices(container)
    await service().clearCache()
    backend.clear()
    idb.pending.length = 0
    requests = []
  })

  it('cleans what the create form sends to the API and keeps names as typed', async () => {
    const view = renderAt('/users/new')
    type(/First Name/, "  D'Arcy ")
    type(/Last Name/, "O'Brien")
    type(/Email/, 'darcy\u0000@example.com\u0007')
    type(/Avatar URL/, ' https://example.com/a.png?x=1&y=2 ')
    submit(view.container)

    expect(await screen.findByText('User created successfully')).toBeInTheDocument()
    expect(requests).toEqual([
      {
        method: 'post',
        body: {
          first_name: "D'Arcy",
          last_name: "O'Brien",
          email: 'darcy@example.com',
          avatar: 'https://example.com/a.png?x=1&y=2',
        },
      },
    ])
  })

  it('accepts a Chinese name with a one-character surname in the create form', async () => {
    const view = renderAt('/users/new')
    type(/First Name/, '小明')
    type(/Last Name/, '王')
    type(/Email/, 'ming@example.com')
    submit(view.container)

    expect(await screen.findByText('User created successfully')).toBeInTheDocument()
    expect(requests[0].body).toMatchObject({ first_name: '小明', last_name: '王' })
  })

  it('cleans what the edit form sends to the API', async () => {
    backend.set('1', { id: '1', first_name: 'John', last_name: 'Doe', email: 'john@example.com' })
    const view = renderAt('/users/1/edit')
    await waitFor(() => expect(screen.getByLabelText(/First Name/)).toHaveValue('John'))
    type(/Last Name/, " O'Brien ")
    type(/Email/, 'john\u0001@example.com')
    submit(view.container)

    expect(await screen.findByText('User updated successfully')).toBeInTheDocument()
    expect(requests[0].body).toMatchObject({ last_name: "O'Brien", email: 'john@example.com' })
  })

  it('cleans what the form stores in the cache and the offline queue', async () => {
    vi.mocked(networkStatusService.isCurrentlyOnline).mockReturnValue(false)
    const view = renderAt('/users/new')
    type(/First Name/, 'John ')
    type(/Last Name/, "O'Brien")
    type(/Email/, 'john\u0000@example.com')
    submit(view.container)

    expect(await screen.findByText('User created successfully')).toBeInTheDocument()
    const clean = { firstName: 'John', lastName: "O'Brien", email: 'john@example.com' }
    expect(idb.pending[0].payload).toMatchObject(clean)
    expect([...idb.cache.values()][0]).toMatchObject(clean)
    expect(requests).toEqual([])
  })

  it.each(['javascript:void(0)', 'data:text/html,x', 'https://'])(
    'does not submit or preview the avatar %s',
    async (avatar) => {
      const view = renderAt('/users/new')
      type(/First Name/, 'John')
      type(/Last Name/, 'Doe')
      type(/Email/, 'john@example.com')
      type(/Avatar URL/, avatar)
      expect(screen.queryByAltText('Avatar preview')).not.toBeInTheDocument()
      submit(view.container)

      expect(await screen.findByText('Please enter a valid URL')).toBeInTheDocument()
      expect(requests).toEqual([])
    }
  )

  it('previews a valid avatar', () => {
    renderAt('/users/new')
    type(/Avatar URL/, 'https://example.com/a.png')
    expect(screen.getByAltText('Avatar preview')).toHaveAttribute('src', 'https://example.com/a.png')
  })

  it('rejects an unsafe avatar for callers that skip the form', async () => {
    const dto = { firstName: 'John', lastName: 'Doe', email: 'john@example.com', avatar: 'javascript:void(0)' }
    expect(await service().create(dto)).toEqual({ success: false, error: 'Invalid avatar URL' })
    expect(requests).toEqual([])
  })

  it.each(["O'Brien", 'A & B', 'x < y', '<b>Bold</b>', '&amp;'])(
    'round-trips %s unchanged and shows it without double escaping',
    async (name) => {
      const created = await service().create({ firstName: name, lastName: name, email: 'a@example.com' })
      expect(created.success).toBe(true)
      expect(requests[0].body).toMatchObject({ first_name: name, last_name: name })

      // Drop every cache layer so the value is loaded back from the backend
      await service().clearCache()
      const detail = renderAt('/users/1')
      expect(await screen.findByRole('heading', { level: 4 })).toHaveTextContent(`${name} ${name}`)
      expect(detail.container.querySelector('b')).toBeNull()
      detail.unmount()

      renderAt('/users/1/edit')
      await waitFor(() => expect(screen.getByLabelText(/First Name/)).toHaveValue(name))
      expect(screen.getByLabelText(/Last Name/)).toHaveValue(name)
    }
  )

  it.each([
    ['javascript:void(0)', null],
    ['https://example.com/a.png', 'https://example.com/a.png'],
    ['/images/a.png', '/images/a.png'],
  ])('renders the avatar %s from the API as image source %s', async (avatar, expected) => {
    backend.set('1', { id: '1', first_name: 'John', last_name: 'Doe', email: 'john@example.com', avatar })
    const { container: root } = renderAt('/users/1')
    await screen.findByRole('heading', { level: 4 })
    expect(root.querySelector('img')?.getAttribute('src') ?? null).toBe(expected)
  })
})
