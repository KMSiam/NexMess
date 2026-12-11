import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getInitials, formatNumber, isSafeHttpUrl } from '../../../lib/utils'
import { supabase } from '../../../lib/supabase'
import toast from 'react-hot-toast'
import {
  UserCheck,
  UserX,
  Check,
  Phone,
  ShieldAlert,
  FileText,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import type { MessMember } from '../../../types/database'

interface MemberManagementProps {
  pendingMembers: MessMember[]
  approvedMembers: MessMember[]
  isManager: boolean
  currentUserId?: string
  onApprove: (userId: string) => Promise<void> | void
  onReject: (userId: string) => Promise<void> | void
  onRemove: (userId: string) => void
  onMakeManager: (userId: string) => void
  onDemoteManager: (userId: string) => void
  onToggleVerify: (userId: string, isVerified: boolean) => Promise<void> | void
}

export default function MemberManagement({
  pendingMembers,
  approvedMembers,
  isManager,
  currentUserId,
  onApprove,
  onReject,
  onRemove,
  onMakeManager,
  onDemoteManager,
  onToggleVerify,
}: MemberManagementProps) {
  const { t, i18n } = useTranslation()
  const isBangla = (i18n.language || 'en').startsWith('bn')
  const [selectedDocUrl, setSelectedDocUrl] = useState<string | null>(null)
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null)
  const [busyUserId, setBusyUserId] = useState<string | null>(null)
  const [loadingDocUserId, setLoadingDocUserId] = useState<string | null>(null)

  useEffect(() => {
    if (!selectedDocUrl) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedDocUrl(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedDocUrl])

  const runMemberAction = async (userId: string, action: () => Promise<void> | void) => {
    if (busyUserId) return
    setBusyUserId(userId)
    try {
      await action()
    } finally {
      setBusyUserId(null)
    }
  }

  const toggleExpand = (userId: string) => {
    setExpandedUserId((prev) => (prev === userId ? null : userId))
  }

  const handleViewDoc = async (userId: string, docUrl: string) => {
    if (loadingDocUserId) return
    if (docUrl.startsWith('http://') || docUrl.startsWith('https://')) {
      if (!isSafeHttpUrl(docUrl)) {
        toast.error('Invalid verification document URL')
        return
      }
      setSelectedDocUrl(docUrl)
      return
    }

    setLoadingDocUserId(userId)
    try {
      const { data, error } = await supabase.storage
        .from('verifications')
        .createSignedUrl(docUrl, 900)

      if (error || !data?.signedUrl) {
        toast.error('Failed to retrieve secure copy')
      } else {
        setSelectedDocUrl(data.signedUrl)
      }
    } finally {
      setLoadingDocUserId(null)
    }
  }

  return (
    <div className="space-y-6">
      {isManager && pendingMembers.length > 0 && (
        <div className="nex-card border border-amber-500/10 p-6">
          <h3 className="text-nex-text mb-4 flex items-center gap-2 text-lg font-semibold">
            {t('settings.memberSection.pendingTitle')}
            <span className="nex-badge nex-badge-danger animate-pulse">
              {formatNumber(pendingMembers.length)}
            </span>
          </h3>
          <div className="space-y-3">
            {pendingMembers.map((member) => {
              const p = member.profiles as any
              return (
                <div
                  key={member.user_id}
                  className="bg-nex-elevated border-nex-border/80 hover:border-nex-border flex flex-col justify-between gap-3 rounded-2xl border p-4 transition-colors sm:flex-row sm:items-center"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-amber-400 to-amber-500 text-sm font-semibold text-white">
                      {getInitials(p?.username || '?')}
                    </div>
                    <div>
                      <p className="text-nex-text text-sm font-semibold">
                        {p?.username || t('common.member')}
                      </p>
                      {p?.contact_no && (
                        <p className="text-nex-muted mt-0.5 font-mono text-xs">{p.contact_no}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-2 self-end sm:self-center">
                    <button
                      type="button"
                      disabled={busyUserId === member.user_id}
                      onClick={() => void runMemberAction(member.user_id, () => onApprove(member.user_id))}
                      className="nex-btn-primary flex items-center gap-1.5 px-4 py-2 text-xs shadow-sm disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <UserCheck className="h-3.5 w-3.5" /> {t('settings.memberSection.approve')}
                    </button>
                    <button
                      type="button"
                      disabled={busyUserId === member.user_id}
                      onClick={() => void runMemberAction(member.user_id, () => onReject(member.user_id))}
                      className="nex-btn-danger bg-nex-danger-light text-nex-danger flex items-center gap-1.5 border-none px-4 py-2 text-xs shadow-none hover:bg-rose-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <UserX className="h-3.5 w-3.5" /> {t('settings.memberSection.reject')}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className="nex-card p-6">
        <h3 className="text-nex-text mb-4 text-lg font-semibold">
          {t('settings.memberSection.activeTitle')} ({formatNumber(approvedMembers.length)})
        </h3>
        <div className="space-y-3">
          {approvedMembers.map((member) => {
            const p = member.profiles as any
            const isExpanded = expandedUserId === member.user_id
            return (
              <div
                key={member.user_id}
                className={`border-nex-border/60 overflow-hidden rounded-2xl border transition-all duration-200 ${
                  isExpanded
                    ? 'bg-nex-elevated border-nex-border/100 scale-[1.01] shadow-md'
                    : 'hover:bg-nex-hover/50 bg-transparent'
                }`}
              >
                <div
                  onClick={() => toggleExpand(member.user_id)}
                  className="flex cursor-pointer items-center justify-between p-4 select-none"
                >
                  <div className="flex items-center gap-3">
                    <div className="relative shrink-0">
                      <div className="nex-avatar flex h-10 w-10 items-center justify-center overflow-hidden rounded-full text-sm font-semibold text-white">
                        {p?.avatar_url ? (
                          <img src={p.avatar_url} alt="" className="h-full w-full object-cover" />
                        ) : (
                          getInitials(p?.username || '?')
                        )}
                      </div>
                      {p?.is_verified && (
                        <span className="bg-nex-primary dark:border-nex-bg absolute -right-0.5 -bottom-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-white text-white shadow-sm" title="Verified Member">
                          <Check className="h-2 w-2 stroke-[4]" />
                        </span>
                      )}
                    </div>
                    <div>
                      <p className="text-nex-text flex items-center gap-1.5 text-sm font-semibold">
                        {p?.username || t('common.member')}
                      </p>
                      <p className="text-nex-muted text-xs font-medium capitalize">
                        {t(`common.${member.role}`, { defaultValue: member.role })}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="mr-3 hidden items-center gap-2 sm:flex">
                      {p?.contact_no && (
                        <span
                          className="bg-nex-primary h-1.5 w-1.5 rounded-full"
                          title={t('settings.memberSection.phoneNo')}
                        />
                      )}
                      {p?.emergency_contact_no && (
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-rose-600 dark:bg-rose-400"
                          title={t('settings.memberSection.emergencyNo')}
                        />
                      )}
                      {p?.verification_doc_type && (
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400"
                          title={t('settings.memberSection.verificationDoc')}
                        />
                      )}
                    </div>
                    <span className="text-nex-primary-ink bg-nex-primary-light hover:opacity-90 flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-opacity">
                      {isExpanded ? (
                        <>
                          {t('settings.memberSection.hide')} <ChevronUp className="h-3.5 w-3.5" />
                        </>
                      ) : (
                        <>
                          {t('settings.memberSection.details')} <ChevronDown className="h-3.5 w-3.5" />
                        </>
                      )}
                    </span>
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-nex-border/40 bg-nex-bg/30 animate-slide-down space-y-4 border-t p-4">
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div className="space-y-2">
                        <h4 className="text-nex-muted text-[10px] font-bold tracking-wider uppercase">
                          {t('settings.memberSection.contactInfo')}
                        </h4>
                        <div className="space-y-2">
                          <div className="bg-nex-elevated border-nex-border/50 flex items-center justify-between rounded-xl border p-3">
                            <span className="text-nex-muted flex items-center gap-1.5 text-xs">
                              <Phone className="text-nex-primary h-3.5 w-3.5" />
                              {t('settings.memberSection.phoneNo')}
                            </span>
                            <span className="text-nex-text font-mono text-xs font-semibold">
                              {p?.contact_no || t('settings.memberSection.notSet')}
                            </span>
                          </div>

                          <div className="border-nex-danger/15 bg-nex-danger-light/60 flex items-center justify-between rounded-xl border p-3">
                            <span className="text-nex-danger flex items-center gap-1.5 text-xs font-medium">
                              <ShieldAlert className="text-nex-danger h-3.5 w-3.5" />
                              {t('settings.memberSection.emergencyNo')}
                            </span>
                            <span className="text-nex-danger font-mono text-xs font-semibold">
                              {p?.emergency_contact_no || t('settings.memberSection.notSet')}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <h4 className="text-nex-muted text-[10px] font-bold tracking-wider uppercase">
                          {t('settings.memberSection.verificationDoc')}
                        </h4>
                        <div className="bg-nex-elevated border-nex-border/50 space-y-3 rounded-xl border p-3">
                          <div className="flex items-center justify-between">
                            <span className="text-nex-muted flex items-center gap-1.5 text-xs">
                              <FileText className="h-3.5 w-3.5 text-emerald-500" />
                              {t('settings.memberSection.docDetails')}
                            </span>
                            {p?.verification_doc_type ? (
                              <span className="rounded bg-emerald-500/10 px-2 py-0.5 text-xs font-bold text-emerald-600 uppercase dark:text-emerald-400">
                                {p.verification_doc_type === 'nid'
                                  ? t('settings.memberSection.nidShort')
                                  : p.verification_doc_type === 'birth_certificate'
                                    ? t('settings.memberSection.birthCertShort')
                                    : t('settings.memberSection.otherShort')}
                              </span>
                            ) : (
                              <span className="text-nex-muted text-xs">{t('settings.memberSection.notUploaded')}</span>
                            )}
                          </div>

                          {p?.verification_doc_type && (
                            <div className="border-nex-border/30 flex items-center justify-between gap-2 border-t pt-2">
                              <span className="text-nex-muted truncate font-mono text-[11px]">
                                {t('settings.memberSection.docNoPrefix')}: {p.verification_doc_no || 'N/A'}
                              </span>
                              {p.verification_doc_url ? (
                                <button
                                  type="button"
                                  disabled={loadingDocUserId === member.user_id}
                                  onClick={() => void handleViewDoc(member.user_id, p.verification_doc_url)}
                                  className="text-nex-primary-ink bg-nex-primary-light flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  {t('settings.memberSection.viewCopy')}
                                </button>
                              ) : (
                                <span className="text-nex-muted shrink-0 text-[10px] italic">
                                  {t('settings.memberSection.noImageFile')}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {isManager && (
                      <div className="border-nex-border/50 flex flex-wrap items-center justify-end gap-2 border-t pt-4">
                        {p?.is_verified ? (
                          <button
                            type="button"
                            disabled={busyUserId === member.user_id}
                            onClick={() =>
                              void runMemberAction(member.user_id, () =>
                                onToggleVerify(member.user_id, false)
                              )
                            }
                            className="bg-nex-danger-light text-nex-danger rounded-xl px-3.5 py-2 text-xs font-semibold transition-all duration-200 hover:bg-rose-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isBangla ? 'আনভেরিফাই করুন' : 'Unverify Profile'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyUserId === member.user_id}
                            onClick={() =>
                              void runMemberAction(member.user_id, () =>
                                onToggleVerify(member.user_id, true)
                              )
                            }
                            className="bg-nex-success-light text-nex-success rounded-xl px-3.5 py-2 text-xs font-semibold transition-all duration-200 hover:bg-emerald-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isBangla ? 'ভেরিফাই করুন' : 'Verify Profile'}
                          </button>
                        )}

                        {member.role === 'member' ? (
                          <button
                            type="button"
                            disabled={busyUserId === member.user_id}
                            onClick={() => onMakeManager(member.user_id)}
                            className="text-nex-primary-ink bg-nex-primary-light hover:bg-nex-primary rounded-xl px-3.5 py-2 text-xs font-semibold transition-all duration-200 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {t('settings.memberSection.makeManager')}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyUserId === member.user_id}
                            onClick={() => onDemoteManager(member.user_id)}
                            className="bg-nex-warning-light text-nex-warning rounded-xl px-3.5 py-2 text-xs font-semibold transition-opacity duration-200 hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {t('settings.memberSection.demoteManager')}
                          </button>
                        )}

                        {member.user_id !== currentUserId && (
                          <button
                            type="button"
                            disabled={busyUserId === member.user_id}
                            onClick={() => onRemove(member.user_id)}
                            className="bg-nex-danger-light text-nex-danger rounded-xl px-3.5 py-2 text-xs font-semibold transition-all duration-200 hover:bg-rose-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {t('settings.memberSection.removeMember')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {selectedDocUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 transition-opacity duration-300"
          onClick={() => setSelectedDocUrl(null)}
        >
          <div
            className="bg-nex-bg border-nex-border animate-in fade-in zoom-in-95 relative w-full max-w-3xl overflow-hidden rounded-3xl border p-2 shadow-2xl duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setSelectedDocUrl(null)}
              aria-label={t('common.close')}
              className="absolute top-4 right-4 z-10 rounded-full bg-black/60 p-2 text-white transition-colors hover:bg-black/80"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="flex max-h-[80vh] items-center justify-center overflow-auto p-4">
              <img
                src={selectedDocUrl}
                alt="Verification Document"
                className="max-h-[70vh] max-w-full rounded-xl object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
