import { useState, useEffect, useMemo, useCallback } from 'react'
import { Plus, PiggyBank, CheckCircle2, Trash2, Clock, X, Filter } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatCurrency, formatLocalizedDate, formatNumber } from '../../../lib/utils'
import EmptyState from '../../../components/EmptyState'
import SelectDropdown from '../../../components/SelectDropdown'
import type { Deposit, MessMember } from '../../../types/database'
import {
  buildDepositMemberOptions,
  extractMemberUsername,
  filterDepositsByMember,
  summarizeMemberDeposits,
} from './depositUtils'

interface DepositTabProps {
  deposits: Deposit[]
  approvedMembers: MessMember[]
  isManager: boolean
  currentUserId: string
  onAddDeposit: (userId: string, amount: number, note: string) => Promise<void>
  onConfirmDeposit: (id: string) => Promise<void>
  onDeleteDeposit: (id: string) => Promise<void>
}

export default function DepositTab({
  deposits,
  approvedMembers,
  isManager,
  currentUserId,
  onAddDeposit,
  onConfirmDeposit,
  onDeleteDeposit,
}: DepositTabProps) {
  const { t } = useTranslation()
  const [showAddDeposit, setShowAddDeposit] = useState(false)
  const [depUserId, setDepUserId] = useState('')
  const [depAmount, setDepAmount] = useState('')
  const [depNote, setDepNote] = useState('')
  const [loading, setLoading] = useState(false)
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [selectedMemberId, setSelectedMemberId] = useState('all')

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const amount = parseFloat(depAmount)
    if (!amount || amount <= 0 || !depUserId) return
    setLoading(true)
    try {
      await onAddDeposit(depUserId, amount, depNote)
      setShowAddDeposit(false)
      setDepAmount('')
      setDepNote('')
      setDepUserId('')
    } finally {
      setLoading(false)
    }
  }

  const handleClose = useCallback(() => {
    setShowAddDeposit(false)
    setDepAmount('')
    setDepNote('')
    setDepUserId('')
  }, [])

  const handleConfirm = async (id: string) => {
    if (confirmingId) return
    setConfirmingId(id)
    try {
      await onConfirmDeposit(id)
    } finally {
      setConfirmingId(null)
    }
  }

  useEffect(() => {
    if (!showAddDeposit) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showAddDeposit, handleClose])

  const filterMembers = useMemo(
    () => buildDepositMemberOptions(approvedMembers, deposits, t('common.member')),
    [approvedMembers, deposits, t],
  )

  const activeMemberId =
    selectedMemberId === 'all' || filterMembers.some((m) => m.id === selectedMemberId)
      ? selectedMemberId
      : 'all'

  const filteredDeposits = useMemo(
    () => filterDepositsByMember(deposits, activeMemberId),
    [deposits, activeMemberId],
  )

  const selectedMemberName = useMemo(() => {
    if (activeMemberId === 'all') return ''
    return filterMembers.find((m) => m.id === activeMemberId)?.name || t('common.member')
  }, [activeMemberId, filterMembers, t])

  const filteredSummary = useMemo(
    () => summarizeMemberDeposits(filteredDeposits),
    [filteredDeposits],
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {isManager && (
          <button
            onClick={() => setShowAddDeposit(true)}
            className="nex-btn-primary w-full text-sm sm:w-auto"
          >
            <Plus className="h-4 w-4" /> {t('finance.depositModal.recordTitle')}
          </button>
        )}

        <div
          className={`flex flex-wrap items-center gap-2 ${isManager ? '' : 'sm:ml-auto'}`}
        >
          <SelectDropdown
            value={activeMemberId}
            onChange={setSelectedMemberId}
            leadingIcon={Filter}
            size="sm"
            ariaLabel={t('finance.depositModal.filterByMember')}
            className="flex-1 sm:w-56 sm:flex-initial"
            options={[
              { value: 'all', label: t('finance.depositModal.allMembers') },
              ...filterMembers.map((member) => ({
                value: member.id,
                label: member.name,
              })),
            ]}
          />
          {activeMemberId !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedMemberId('all')}
              className="text-nex-muted hover:text-nex-text hover:bg-nex-hover border-nex-border inline-flex items-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-medium transition-colors"
              title={t('finance.depositModal.clearFilter')}
            >
              <X className="h-3.5 w-3.5" />
              <span>{t('finance.depositModal.clearFilter')}</span>
            </button>
          )}
        </div>
      </div>

      {showAddDeposit && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={handleClose}
        >
          <div
            className="nex-card animate-slide-up max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-b-none p-5 sm:rounded-b-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-nex-text text-lg font-semibold">
                {t('finance.depositModal.recordTitle')}
              </h3>
              <button
                type="button"
                onClick={handleClose}
                className="text-nex-muted hover:text-nex-text rounded-lg p-1"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="deposit-member-select"
                    className="text-nex-text mb-1 block text-sm font-medium"
                  >
                    {t('finance.depositModal.memberLabel')}
                  </label>
                  <SelectDropdown
                    id="deposit-member-select"
                    value={depUserId}
                    onChange={setDepUserId}
                    placeholder={t('finance.depositModal.selectMember')}
                    required
                    options={approvedMembers.map((m) => {
                      const p = m.profiles as { username?: string } | undefined
                      return {
                        value: m.user_id,
                        label: p?.username || t('common.member'),
                      }
                    })}
                  />
                </div>
                <div>
                  <label className="text-nex-text mb-1 block text-sm font-medium">
                    {t('finance.depositModal.amountLabel')}
                  </label>
                  <input
                    type="number"
                    value={depAmount}
                    onChange={(e) => setDepAmount(e.target.value)}
                    className="nex-input"
                    placeholder="0.00"
                    required
                    step="0.01"
                    min="0"
                  />
                </div>
              </div>
              <div>
                <label className="text-nex-text mb-1 block text-sm font-medium">
                  {t('finance.depositModal.noteLabel')}
                </label>
                <input
                  type="text"
                  value={depNote}
                  onChange={(e) => setDepNote(e.target.value)}
                  className="nex-input"
                  placeholder={t('finance.depositModal.notePlaceholder')}
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleClose}
                  className="nex-btn-secondary flex-1"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="nex-btn-primary flex-1 disabled:opacity-50"
                >
                  {loading ? t('common.saving') : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {activeMemberId !== 'all' && (
        <div className="nex-card flex flex-wrap items-center justify-between gap-2 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <div className="bg-nex-primary/10 text-nex-primary flex h-8 w-8 items-center justify-center rounded-lg">
              <PiggyBank className="h-4 w-4" />
            </div>
            <div>
              <p className="text-nex-text text-sm font-semibold">{selectedMemberName}</p>
              <p className="text-nex-muted text-xs">
                {t(
                  filteredDeposits.length === 1
                    ? 'finance.depositModal.singleEntry'
                    : 'finance.depositModal.entriesCount',
                  { n: formatNumber(filteredDeposits.length) },
                )}
              </p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-nex-muted text-[11px] font-medium uppercase tracking-wide">
              {t('finance.depositModal.filteredTotal')}
            </p>
            <p className="text-nex-success text-base font-bold">
              {formatCurrency(filteredSummary.total)}
            </p>
          </div>
        </div>
      )}

      <div className="nex-card divide-nex-border divide-y">
        {deposits.length === 0 ? (
          <EmptyState
            icon={PiggyBank}
            title={t('finance.depositModal.empty')}
            description={t('finance.depositModal.emptyDesc')}
          />
        ) : filteredDeposits.length === 0 ? (
          <EmptyState
            icon={PiggyBank}
            title={t('finance.depositModal.emptyFiltered')}
            description={t('finance.depositModal.emptyFilteredDesc')}
          />
        ) : (
          filteredDeposits.map((dep) => (
            <div
              key={dep.id}
              className="hover:bg-nex-hover flex items-center justify-between gap-3 px-5 py-3 transition-colors"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className="bg-nex-success-light flex h-9 w-9 shrink-0 items-center justify-center rounded-lg">
                  <PiggyBank className="text-nex-success h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-nex-text truncate text-sm font-medium">
                    {extractMemberUsername(dep, t('common.member'))}
                  </p>
                  <p className="text-nex-muted truncate text-xs">
                    {formatLocalizedDate(dep.date, 'MMM d')} {dep.note && `· ${dep.note}`}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <div className="flex items-center gap-2">
                  <p className="text-nex-success text-sm font-semibold">
                    {formatCurrency(Number(dep.amount))}
                  </p>
                  {isManager && (
                    <button
                      type="button"
                      onClick={() => onDeleteDeposit(dep.id)}
                      className="text-nex-muted hover:text-nex-danger p-1 transition-colors"
                      title={t('common.delete')}
                      aria-label={t('common.delete')}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
                {dep.verified ? (
                  <span className="text-nex-success flex items-center gap-0.5 text-xs">
                    <CheckCircle2 className="h-3 w-3" />
                    {t('finance.depositModal.verified')}
                  </span>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-nex-warning flex items-center gap-0.5 text-xs">
                      <Clock className="h-3 w-3" />
                      {t('finance.depositModal.pending')}
                    </span>
                    {dep.user_id === currentUserId && (
                      <button
                        type="button"
                        disabled={confirmingId === dep.id}
                        onClick={() => void handleConfirm(dep.id)}
                        className="bg-nex-primary hover:bg-nex-primary-dark rounded px-2 py-0.5 text-xs font-medium text-white transition-colors disabled:opacity-50"
                      >
                        {confirmingId === dep.id
                          ? t('common.saving')
                          : t('finance.depositModal.confirmDeposit')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
