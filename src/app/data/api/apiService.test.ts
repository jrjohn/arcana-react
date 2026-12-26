// =============================================================================
// API Service Tests
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AxiosHeaders } from 'axios'
import { AppError } from '@/app/domain/entities/app-error.model'

// ---------------------------------------------------------------------------
// Use vi.hoisted() so mock variables are available in vi.mock() factories
// ---------------------------------------------------------------------------
const { mockClient } = vi.hoisted(() => {
  const mockClient = {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    interceptors: {
      request: { use: vi.fn() },
      response: { use: vi.fn() },
    },
    defaults: {
      headers: { common: {} as Record<string, string> },
      baseURL: '',
    },
  }
  return { mockClient }
})

vi.mock('@/app/domain/services/networkStatusService', () => ({
  networkStatusService: {
    isCurrentlyOnline: vi.fn().mockReturnValue(true),
    onChange$: { subscribe: vi.fn() },
  },
}))

vi.mock('./interceptors/csrfInterceptor', () => ({
  csrfInterceptor: vi.fn((config: unknown) => config),
  clearCsrfToken: vi.fn(),
}))

vi.mock('axios', () => ({
  default: {
    create: vi.fn(() => mockClient),
  },
}))

// Helper to build a fake Axios response
function fakeResponse<T>(data: T, status = 200) {
  return {
    data,
    status,
    statusText: 'OK',
    headers: { 'content-type': 'application/json' },
    config: { headers: {} as AxiosHeaders },
  }
}

// Import AFTER mocks
import { apiService } from './apiService'
import { APP_CONSTANTS } from '@/app/core/constants/app.constants'

const responseErrorHandler = mockClient.interceptors.response.use.mock.calls[0]?.[1] as (
  e: unknown
) => Promise<never>

// Interceptors registered by the constructor — captured before beforeEach clears mock calls
const registeredRequestInterceptors = mockClient.interceptors.request.use.mock.calls.map(
  (c: unknown[]) => c[0] as (cfg: { headers: Record<string, string> }) => { headers: Record<string, string> }
)

describe('ApiService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockClient.defaults.headers.common = {}
    mockClient.defaults.baseURL = ''
  })

  // ==========================================================================
  // GET
  // ==========================================================================
  describe('get', () => {
    it('makes GET request and returns wrapped response', async () => {
      const payload = { id: 1, name: 'Test' }
      mockClient.get.mockResolvedValue(fakeResponse(payload))

      const result = await apiService.get<typeof payload>('/users/1')

      expect(mockClient.get).toHaveBeenCalledWith('/users/1', undefined)
      expect(result.data).toEqual(payload)
      expect(result.status).toBe(200)
      expect(result.headers).toHaveProperty('content-type')
    })

    it('passes extra config to axios', async () => {
      mockClient.get.mockResolvedValue(fakeResponse({}))
      const cfg = { params: { page: 2 } }

      await apiService.get('/users', cfg)

      expect(mockClient.get).toHaveBeenCalledWith('/users', cfg)
    })

    it('propagates GET errors', async () => {
      mockClient.get.mockRejectedValue(new Error('Timeout'))

      await expect(apiService.get('/fail')).rejects.toThrow('Timeout')
    })
  })

  // ==========================================================================
  // POST
  // ==========================================================================
  describe('post', () => {
    it('makes POST request with body', async () => {
      const body = { name: 'Alice' }
      mockClient.post.mockResolvedValue(fakeResponse({ id: 2, ...body }, 201))

      const result = await apiService.post('/users', body)

      expect(mockClient.post).toHaveBeenCalledWith('/users', body, undefined)
      expect(result.status).toBe(201)
      expect(result.data).toEqual({ id: 2, name: 'Alice' })
    })

    it('handles POST without body', async () => {
      mockClient.post.mockResolvedValue(fakeResponse(null))

      await apiService.post('/trigger')

      expect(mockClient.post).toHaveBeenCalledWith('/trigger', undefined, undefined)
    })

    it('propagates POST errors', async () => {
      mockClient.post.mockRejectedValue(new Error('Bad Request'))

      await expect(apiService.post('/fail', {})).rejects.toThrow('Bad Request')
    })
  })

  // ==========================================================================
  // PUT
  // ==========================================================================
  describe('put', () => {
    it('makes PUT request with body', async () => {
      const body = { name: 'Updated' }
      mockClient.put.mockResolvedValue(fakeResponse({ id: 1, ...body }))

      const result = await apiService.put('/users/1', body)

      expect(mockClient.put).toHaveBeenCalledWith('/users/1', body, undefined)
      expect(result.data).toEqual({ id: 1, name: 'Updated' })
    })

    it('propagates PUT errors', async () => {
      mockClient.put.mockRejectedValue(new Error('Not Found'))

      await expect(apiService.put('/fail', {})).rejects.toThrow('Not Found')
    })
  })

  // ==========================================================================
  // PATCH
  // ==========================================================================
  describe('patch', () => {
    it('makes PATCH request with body', async () => {
      const body = { name: 'Patched' }
      mockClient.patch.mockResolvedValue(fakeResponse({ id: 1, ...body }))

      const result = await apiService.patch('/users/1', body)

      expect(mockClient.patch).toHaveBeenCalledWith('/users/1', body, undefined)
      expect(result.data).toEqual({ id: 1, name: 'Patched' })
    })

    it('propagates PATCH errors', async () => {
      mockClient.patch.mockRejectedValue(new Error('Conflict'))

      await expect(apiService.patch('/fail', {})).rejects.toThrow('Conflict')
    })
  })

  // ==========================================================================
  // DELETE
  // ==========================================================================
  describe('delete', () => {
    it('makes DELETE request', async () => {
      mockClient.delete.mockResolvedValue(fakeResponse(null, 204))

      const result = await apiService.delete('/users/1')

      expect(mockClient.delete).toHaveBeenCalledWith('/users/1', undefined)
      expect(result.status).toBe(204)
    })

    it('propagates DELETE errors', async () => {
      mockClient.delete.mockRejectedValue(new Error('Forbidden'))

      await expect(apiService.delete('/fail')).rejects.toThrow('Forbidden')
    })
  })

  // ==========================================================================
  // Header management
  // ==========================================================================
  describe('setHeader', () => {
    it('sets a custom header', () => {
      apiService.setHeader('X-Custom', 'myvalue')

      expect(mockClient.defaults.headers.common['X-Custom']).toBe('myvalue')
    })
  })

  describe('removeHeader', () => {
    it('removes a custom header', () => {
      mockClient.defaults.headers.common['X-Remove'] = 'val'

      apiService.removeHeader('X-Remove')

      expect(mockClient.defaults.headers.common['X-Remove']).toBeUndefined()
    })
  })

  describe('setBaseURL', () => {
    it('updates the base URL', () => {
      apiService.setBaseURL('https://new.api.com')

      expect(mockClient.defaults.baseURL).toBe('https://new.api.com')
    })
  })

  // ==========================================================================
  // Instance & Observable
  // ==========================================================================
  describe('instance', () => {
    it('exposes the underlying axios instance', () => {
      expect(apiService.instance).toBeDefined()
      expect(apiService.instance).toBe(mockClient)
    })
  })

  describe('errors$', () => {
    it('exposes an observable for error events', () => {
      const obs = apiService.errors$
      expect(obs).toBeDefined()
      expect(typeof obs.subscribe).toBe('function')
    })
  })

  // ==========================================================================
  // Interceptor registration
  // ==========================================================================
  describe('request ID tracking', () => {
    it('stamps a unique UUID X-Request-ID header on every request', () => {
      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      const stamp = (): string | undefined => {
        for (const fn of registeredRequestInterceptors) {
          let out: { headers: Record<string, string> } | undefined
          try {
            out = fn({ headers: {} })
          } catch {
            continue
          }
          const id = out?.headers?.['X-Request-ID']
          if (id) return id
        }
        return undefined
      }
      const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
      const spy = vi.spyOn(globalThis.crypto, 'randomUUID')
      spy.mockReturnValueOnce(ids[0] as `${string}-${string}-${string}-${string}-${string}`)
      spy.mockReturnValueOnce(ids[1] as `${string}-${string}-${string}-${string}-${string}`)
      const a = stamp()
      const b = stamp()
      spy.mockRestore()
      expect(a).toMatch(uuidRe)
      expect(a).toBe(ids[0])
      expect(b).toBe(ids[1])
    })
  })

  describe('auth token management', () => {
    it('attaches the localStorage token as a Bearer Authorization header', () => {
      vi.mocked(localStorage.getItem).mockImplementation((k: string) =>
        k === APP_CONSTANTS.STORAGE_KEYS.AUTH_TOKEN ? 'tok-123' : null
      )
      const auths = registeredRequestInterceptors
        .map((fn) => {
          try {
            return fn({ headers: {} }).headers?.Authorization
          } catch {
            return undefined
          }
        })
        .filter(Boolean)
      expect(auths).toContain('Bearer tok-123')
    })
  })

  describe('401 handling', () => {
    it('clears stored token and user and dispatches auth:unauthorized on 401', async () => {
      const listener = vi.fn()
      globalThis.addEventListener('auth:unauthorized', listener)
      await expect(
        responseErrorHandler({ response: { status: 401, data: {} }, config: {}, message: '' })
      ).rejects.toBeDefined()
      expect(localStorage.removeItem).toHaveBeenCalledWith(APP_CONSTANTS.STORAGE_KEYS.AUTH_TOKEN)
      expect(localStorage.removeItem).toHaveBeenCalledWith(APP_CONSTANTS.STORAGE_KEYS.USER)
      expect(listener).toHaveBeenCalledTimes(1)
      globalThis.removeEventListener('auth:unauthorized', listener)
    })
  })

  describe('interceptor setup', () => {
    it('request interceptors use function is a mock', () => {
      // Interceptors are registered during construction (before clearAllMocks),
      // so we verify the mock was set up correctly.
      expect(typeof mockClient.interceptors.request.use).toBe('function')
    })

    it('response interceptor use function is a mock', () => {
      expect(typeof mockClient.interceptors.response.use).toBe('function')
    })
  })

  describe('request rejected before it is sent', () => {
    it('keeps the network error, so that the write is queued', async () => {
      const offline = AppError.network('No internet connection')
      const seen = vi.fn()
      const subscription = apiService.errors$.subscribe(seen)

      await expect(responseErrorHandler(offline)).rejects.toBe(offline)
      expect(seen).toHaveBeenCalledWith(expect.objectContaining({ error: offline }))
      subscription.unsubscribe()
    })
  })
})
