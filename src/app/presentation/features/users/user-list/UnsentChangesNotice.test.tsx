import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { I18nProvider } from '@core/providers/I18nProvider'
import type { UnsentUserChanges } from '@/app/domain/entities/unsent-changes.model'
import { UnsentChangesNotice } from './UnsentChangesNotice'

function show(changes: UnsentUserChanges) {
  const onRetry = vi.fn()
  const onDiscard = vi.fn()
  const { container } = render(
    <I18nProvider>
      <UnsentChangesNotice changes={changes} onRetry={onRetry} onDiscard={onDiscard} />
    </I18nProvider>
  )
  return { container, onRetry, onDiscard }
}

describe('UnsentChangesNotice', () => {
  it('shows nothing when the server has everything', () => {
    expect(show({ waiting: 0, refused: [] }).container).toBeEmptyDOMElement()
  })

  it('tells how many changes are waiting, without asking for a decision', () => {
    show({ waiting: 2, refused: [] })
    expect(screen.getByText(/2 change\(s\) not on the server yet/)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('lists refused changes with the reason and both choices', () => {
    const { onRetry, onDiscard } = show({
      waiting: 0,
      refused: [{ type: 'delete', userName: 'Ada Lovelace', reason: 'Access denied' }],
    })
    expect(screen.getByText('Delete Ada Lovelace: Access denied')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Send again' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onDiscard).toHaveBeenCalledTimes(1)
  })
})
