// =============================================================================
// Error boundaries of the running app
// =============================================================================
// ErrorBoundary has tests of its own. These render the real App, so they fail when it does not
// use the boundary.
// =============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { App } from './App'

const { breaks } = vi.hoisted(() => ({ breaks: { layout: false, page: false } }))

vi.mock('@presentation/layout/main-layout/MainLayout', async () => {
  const { Outlet } = await import('react-router-dom')
  return {
    MainLayout: () => {
      if (breaks.layout) throw new Error('layout broke')
      return (
        <>
          <nav>Menu</nav>
          <Outlet />
        </>
      )
    },
  }
})

vi.mock('@presentation/features/home/HomeComponent', () => ({
  HomeComponent: () => {
    if (breaks.page) throw new Error('page broke')
    return <p>Home page</p>
  },
}))

describe('App error boundaries', () => {
  beforeEach(() => {
    breaks.layout = false
    breaks.page = false
    // React and the boundary log what they catch
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the page while nothing fails', async () => {
    render(<App />)

    expect(await screen.findByText('Home page')).toBeInTheDocument()
    expect(screen.getByText('Menu')).toBeInTheDocument()
  })

  it('keeps the layout when a page fails', async () => {
    breaks.page = true
    render(<App />)

    expect(await screen.findByRole('alert')).toHaveTextContent('page broke')
    expect(screen.getByText('Menu')).toBeInTheDocument()
  })

  it('shows the error page when the layout itself fails', async () => {
    breaks.layout = true
    render(<App />)

    expect(await screen.findByText('Something went wrong')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh Page' })).toBeInTheDocument()
  })
})
