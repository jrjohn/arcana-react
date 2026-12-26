import { useI18n } from '@core/providers/I18nProvider'
import type { UnsentUserChanges } from '@/app/domain/entities/unsent-changes.model'

interface UnsentChangesNoticeProps {
  changes: UnsentUserChanges
  onRetry: () => void
  onDiscard: () => void
}

/** Tells the user which changes the server does not have, and lets them decide about refused ones */
export function UnsentChangesNotice({ changes, onRetry, onDiscard }: Readonly<UnsentChangesNoticeProps>) {
  const { t } = useI18n()

  return (
    <>
      {changes.waiting > 0 && (
        <output className="alert alert-info d-block">
          <i className="bi bi-cloud-arrow-up me-2"></i>
          {t('user.unsent.waiting', { count: changes.waiting })}
        </output>
      )}

      {changes.refused.length > 0 && (
        <div className="alert alert-warning" role="alert">
          <p className="mb-2">{t('user.unsent.refused', { count: changes.refused.length })}</p>
          <ul>
            {changes.refused.map((change, index) => (
              <li key={`${index}-${change.userName}`}>
                {t(`user.unsent.${change.type}`, { name: change.userName })}
                {change.reason && `: ${change.reason}`}
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-sm btn-primary me-2" onClick={onRetry}>
            {t('user.unsent.retry')}
          </button>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onDiscard}>
            {t('user.unsent.discard')}
          </button>
        </div>
      )}
    </>
  )
}
