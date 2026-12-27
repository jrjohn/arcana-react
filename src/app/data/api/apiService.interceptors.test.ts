// =============================================================================
// API Service: the interceptors it really registers
// =============================================================================
// apiService.test.ts replaces axios and the CSRF interceptor. Here both are real and only the
// network is replaced, so these fail when the service does not use the interceptor.
// =============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AxiosError, AxiosHeaders, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'

// setup.ts replaces crypto by an object with randomUUID only
vi.hoisted(() => {
  let next = 0
  vi.stubGlobal('crypto', {
    randomUUID: () => 'test-uuid',
    getRandomValues: (bytes: Uint8Array) => bytes.fill(next++ % 256),
  })
})

import { apiService } from './apiService'
import { clearCsrfToken } from './interceptors/csrfInterceptor'

const HEADER = 'X-CSRF-Token'

describe('ApiService CSRF protection', () => {
  const sent: InternalAxiosRequestConfig[] = []
  const network = vi.fn<AxiosAdapter>()

  const answer = (status: number): AxiosAdapter => async (config) => {
    sent.push(config)
    const response = { data: null, status, statusText: '', headers: new AxiosHeaders(), config }
    if (status >= 400) throw new AxiosError('refused', String(status), config, {}, response)
    return response
  }
  const sentToken = () => sent.at(-1)?.headers.get(HEADER)

  beforeEach(() => {
    sent.length = 0
    clearCsrfToken()
    network.mockImplementation(answer(200))
    apiService.instance.defaults.adapter = network
  })

  afterEach(() => {
    network.mockReset()
  })

  it.each([
    ['post', () => apiService.post('/users', {})],
    ['put', () => apiService.put('/users/1', {})],
    ['patch', () => apiService.patch('/users/1', {})],
    ['delete', () => apiService.delete('/users/1')],
  ])('sends the token with %s requests', async (_method, request) => {
    await request()

    expect(sentToken()).toMatch(/^[0-9a-f]{64}$/)
  })

  it('does not send the token with get requests', async () => {
    await apiService.get('/users')

    expect(sent).toHaveLength(1)
    expect(sentToken()).toBeUndefined()
  })

  it('does not send the token to another origin', async () => {
    await apiService.post('https://other.example.com/users', {})

    expect(sent).toHaveLength(1)
    expect(sentToken()).toBeUndefined()
  })

  it('uses a new token after the API ended the session', async () => {
    await apiService.post('/users', {})
    const before = sentToken()

    network.mockImplementationOnce(answer(401))
    await expect(apiService.get('/users')).rejects.toThrow()
    await apiService.post('/users', {})

    expect(sentToken()).toMatch(/^[0-9a-f]{64}$/)
    expect(sentToken()).not.toBe(before)
  })
})
