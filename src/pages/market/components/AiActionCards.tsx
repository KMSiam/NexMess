import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CalendarCheck2,
  CheckCircle2,
  Loader2,
  Megaphone,
  ShieldAlert,
  ShoppingCart,
  Utensils,
  X,
} from 'lucide-react'
import type { ProposedAiAction } from '../../../lib/aiAssistant'

interface AiActionCardsProps {
  actions: ProposedAiAction[]
  appliedIds: Record<string, boolean>
  dismissedIds: Record<string, boolean>
  onConfirm: (action: ProposedAiAction) => Promise<void>
  onDismiss: (actionId: string) => void
}

function getActionIcon(type: ProposedAiAction['type']) {
  switch (type) {
    case 'toggle_meal':
      return Utensils
    case 'add_expense':
      return ShoppingCart
    case 'post_notice':
      return Megaphone
    case 'assign_bazaar':
      return CalendarCheck2
  }
}

export default function AiActionCards({
  actions,
  appliedIds,
  dismissedIds,
  onConfirm,
  onDismiss,
}: AiActionCardsProps) {
  const { t } = useTranslation()
  const [busyId, setBusyId] = useState<string | null>(null)

  const visibleActions = actions.filter((a) => !dismissedIds[a.id])
  if (visibleActions.length === 0) return null

  return (
    <div className="mt-2.5 space-y-2">
      {visibleActions.map((act) => {
        const Icon = getActionIcon(act.type)
        const isApplied = Boolean(appliedIds[act.id])
        const isBusy = busyId === act.id

        return (
          <div
            key={act.id}
            className={`rounded-xl border p-3 text-xs transition-all ${
              act.status === 'blocked'
                ? 'border-amber-500/30 bg-amber-500/8'
                : isApplied
                  ? 'border-emerald-500/35 bg-emerald-500/10'
                  : 'border-nex-primary/30 bg-nex-elevated/90'
            }`}
            data-testid={`ai-action-card-${act.type}`}
          >
            <div className="flex items-start gap-2.5">
              <div
                className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                  act.status === 'blocked'
                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                    : isApplied
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-nex-primary-light text-nex-primary-ink'
                }`}
              >
                {act.status === 'blocked' ? (
                  <ShieldAlert className="h-3.5 w-3.5" />
                ) : (
                  <Icon className="h-3.5 w-3.5" />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-nex-text font-bold">{act.label}</span>
                  {isApplied && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      {t('market.ai.actions.applied')}
                    </span>
                  )}
                </div>
                <p className="text-nex-muted text-[11px] leading-snug break-words">{act.summary}</p>
                {act.status === 'blocked' && act.blockReason && (
                  <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                    {act.blockReason}
                  </p>
                )}
              </div>
            </div>

            {act.status === 'ready' && !isApplied && (
              <div className="mt-2.5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onDismiss(act.id)}
                  className="text-nex-muted hover:text-nex-text hover:bg-nex-hover inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors"
                >
                  <X className="h-3 w-3" />
                  <span>{t('market.ai.actions.dismiss')}</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setBusyId(act.id)
                    void onConfirm(act).finally(() => setBusyId(null))
                  }}
                  className="nex-btn-primary inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1 text-[11px] font-semibold disabled:opacity-55"
                  data-testid="ai-action-confirm-btn"
                >
                  {isBusy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3" />
                  )}
                  <span>
                    {isBusy ? t('common.saving') : t('market.ai.actions.confirmApply')}
                  </span>
                </button>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
