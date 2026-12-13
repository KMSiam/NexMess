import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthStore } from '../../stores/authStore'
import { useMessStore } from '../../stores/messStore'
import { supabase } from '../../lib/supabase'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Settings,
  User,
  Users,
  Home,
  Bell,
  AlertTriangle,
  MessageCircle,
  Languages,
} from 'lucide-react'
import { motion } from 'framer-motion'
import SlidingTabs from '../../components/SlidingTabs'
import { isSubscribed, sendPushToUser, subscribeToPush, unsubscribeFromPush } from '../../lib/push'
import { createNotifications } from '../../lib/notifications'
import toast from 'react-hot-toast'
import ConfirmDialog from '../../components/ConfirmDialog'
import SupportModal from '../../components/SupportModal'
import { APP_VERSION } from '../../lib/version'
import { sanitizeAppError } from '../../lib/errorHandler'
import { formatNumber, isApprovedManager } from '../../lib/utils'

import { usePageTitle } from '../../hooks/usePageTitle'
import ProfileSection from './components/ProfileSection'
import PushNotificationSection from './components/PushNotificationSection'
import MessDetailsSection from './components/MessDetailsSection'
import MemberManagement from './components/MemberManagement'
import PreferencesSection from './components/PreferencesSection'
import DangerZone from './components/DangerZone'

type SettingsTab = 'profile' | 'members' | 'mess' | 'notifications' | 'preferences' | 'danger'
const VALID_SETTINGS_TABS = new Set<SettingsTab>([
  'profile',
  'members',
  'mess',
  'notifications',
  'preferences',
  'danger',
])

export default function SettingsPage() {
  const { t } = useTranslation()
  usePageTitle(t('settings.title'))
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { profile, user, updateProfile } = useAuthStore()
  const { currentMess, members, fetchMembers, fetchUserMesses, leaveMess, removeMember } =
    useMessStore()

  const [pushEnabled, setPushEnabled] = useState(false)
  const [pushLoading, setPushLoading] = useState(false)
  const [testPushLoading, setTestPushLoading] = useState(false)

  const tabParam = searchParams.get('tab') as SettingsTab | null
  const isMessOnlyTab = tabParam === 'members' || tabParam === 'mess'
  const activeTab: SettingsTab =
    tabParam && VALID_SETTINGS_TABS.has(tabParam) && (currentMess || !isMessOnlyTab)
      ? tabParam
      : 'profile'

  const handleTabChange = (nextTab: SettingsTab) => {
    const next = new URLSearchParams(searchParams)
    if (nextTab === 'profile') next.delete('tab')
    else next.set('tab', nextTab)
    setSearchParams(next, { replace: true })
  }
  const [isSupportOpen, setIsSupportOpen] = useState(false)

  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [confirmDeleteAccountOpen, setConfirmDeleteAccountOpen] = useState(false)
  const [removeMemberId, setRemoveMemberId] = useState<string | null>(null)
  const [promoteMemberId, setPromoteMemberId] = useState<string | null>(null)
  const [demoteMemberId, setDemoteMemberId] = useState<string | null>(null)
  const confirmActionLockRef = useRef(false)

  const isManager = isApprovedManager(members, user?.id)
  const pendingMembers = members.filter((m) => m.status === 'pending')
  const approvedMembers = members.filter((m) => m.status === 'approved')

  const hasEmailMetadata =
    user?.app_metadata?.provider === 'email' ||
    ((user?.app_metadata?.providers as string[] | undefined) || []).includes('email')
  const [hasPassword, setHasPassword] = useState(hasEmailMetadata)

  useEffect(() => {
    if (!user?.id || hasEmailMetadata) {
      setHasPassword(hasEmailMetadata)
      return
    }

    setHasPassword(false)
    let cancelled = false
    void supabase.rpc('has_user_password').then(
      ({ data, error }) => {
        if (!cancelled && !error) {
          setHasPassword(Boolean(data))
        }
      },
      () => {
        // Ignore transient RPC lookup failure; fallback remains hasEmailMetadata
      }
    )

    return () => {
      cancelled = true
    }
  }, [user?.id, hasEmailMetadata])

  useEffect(() => {
    isSubscribed().then(setPushEnabled)
  }, [])

  const settingsTabs = [
    { key: 'profile' as const, label: t('settings.tabs.profile'), icon: User },
    ...(currentMess
      ? [
          {
            key: 'members' as const,
            label: t('settings.tabs.members'),
            icon: Users,
            badge: pendingMembers.length > 0 ? pendingMembers.length : undefined,
          },
          { key: 'mess' as const, label: t('settings.tabs.mess'), icon: Home },
        ]
      : []),
    { key: 'notifications' as const, label: t('settings.tabs.notifications'), icon: Bell },
    { key: 'preferences' as const, label: t('settings.tabs.preferences'), icon: Languages },
    {
      key: 'danger' as const,
      label: t('settings.tabs.danger'),
      icon: AlertTriangle,
      danger: true,
    },
  ]

  useEffect(() => {
    if (currentMess?.id) {
      void fetchMembers(currentMess.id)
    }
  }, [currentMess?.id, fetchMembers])

  const handlePushToggle = async () => {
    if (!user?.id) return
    setPushLoading(true)
    if (pushEnabled) {
      const ok = await unsubscribeFromPush(user.id)
      if (ok) {
        setPushEnabled(false)
        toast.success(t('settings.pushSection.disabledToast'))
      } else {
        toast.error(t('settings.pushSection.disableErrorToast'))
      }
    } else {
      const ok = await subscribeToPush(user.id)
      if (ok) {
        setPushEnabled(true)
        toast.success(t('settings.pushSection.enabledToast'))
      } else if (Notification.permission === 'denied') {
        toast.error(t('settings.pushSection.blockedToast'))
      } else {
        toast.error(t('settings.pushSection.enableErrorToast'))
      }
    }
    setPushLoading(false)
  }

  const handleSendTestPush = async () => {
    if (!user?.id) return
    setTestPushLoading(true)
    try {
      await sendPushToUser(
        user.id,
        t('settings.pushSection.testNotifTitle'),
        t('settings.pushSection.testNotifBody'),
        '/settings?tab=notifications',
        { messId: currentMess?.id ?? null, type: 'system' }
      )
      toast.success(t('settings.pushSection.testSent'))
    } catch (err: unknown) {
      toast.error(sanitizeAppError(err, t('settings.pushSection.testFailed')))
    } finally {
      setTestPushLoading(false)
    }
  }

  const handleProfileUpdate = async (
    username: string,
    contactNo: string,
    avatarUrl: string | null,
    verificationDocType?: 'nid' | 'birth_certificate' | 'other' | null,
    verificationDocNo?: string | null,
    verificationDocUrl?: string | null,
    emergencyContactNo?: string | null
  ) => {
    await updateProfile({
      username,
      contact_no: contactNo,
      avatar_url: avatarUrl,
      verification_doc_type: verificationDocType,
      verification_doc_no: verificationDocNo,
      verification_doc_url: verificationDocUrl,
      emergency_contact_no: emergencyContactNo,
    })
    toast.success('Profile updated!')
  }

  const handleApprove = async (userId: string) => {
    if (!currentMess?.id || !isManager) return
    const { error } = await supabase
      .from('mess_members')
      .update({
        status: 'approved',
        joined_at: new Date().toISOString(),
        left_at: null,
      })
      .eq('mess_id', currentMess.id)
      .eq('user_id', userId)
    if (error) {
      toast.error(sanitizeAppError(error, 'Failed to approve member'))
      return
    }
    toast.success('Member approved!')
    await fetchMembers(currentMess.id)
  }

  const handleToggleVerify = async (userId: string, isVerified: boolean) => {
    if (!currentMess?.id || !isManager) return
    const { error } = await supabase.rpc('manager_verify_member', {
      p_user_id: userId,
      p_mess_id: currentMess.id,
      p_is_verified: isVerified,
    })

    if (error) {
      toast.error(sanitizeAppError(error, 'Failed to update verification status'))
    } else {
      toast.success(isVerified ? 'Profile verified!' : 'Profile unverified')
      if (userId !== user?.id && currentMess.name) {
        void createNotifications({
          user_id: userId,
          mess_id: currentMess.id,
          type: 'profile_verified',
          title: isVerified ? '🛡️ Profile Verified' : '🛡️ Verification Removed',
          body: isVerified
            ? `A manager verified your profile in ${currentMess.name}.`
            : `A manager removed your verification badge in ${currentMess.name}.`,
          url: '/settings?tab=profile',
          metadata: { mess_name: currentMess.name, is_verified: isVerified },
        })
      }
      await fetchMembers(currentMess.id)
    }
  }

  const handleReject = async (userId: string) => {
    if (!currentMess?.id || !isManager) return

    const { error } = await supabase
      .from('mess_members')
      .delete()
      .eq('mess_id', currentMess.id)
      .eq('user_id', userId)

    if (error) {
      toast.error(sanitizeAppError(error, 'Failed to reject request'))
      return
    }

    if (currentMess.name) {
      void createNotifications({
        user_id: userId,
        mess_id: currentMess.id,
        type: 'join_rejected',
        title: 'Request rejected',
        body: `Your request to join ${currentMess.name} has been declined.`,
        url: '/mess/join',
        metadata: { mess_name: currentMess.name },
      })
    }

    toast.success('Request rejected')
    await fetchMembers(currentMess.id)
  }

  const handleConfirmRemoveMember = async () => {
    if (!currentMess?.id || !removeMemberId || !user || !isManager || confirmActionLockRef.current) return

    const targetMember = approvedMembers.find((m) => m.user_id === removeMemberId)
    const isTargetManager = targetMember?.role === 'manager'
    const managersCount = approvedMembers.filter((m) => m.role === 'manager').length

    if (isTargetManager && managersCount <= 1) {
      toast.error(
        'This member is the only manager. Make someone else manager or delete the mess to remove them.'
      )
      setRemoveMemberId(null)
      return
    }

    confirmActionLockRef.current = true
    try {
      const targetId = removeMemberId
      const isSelf = targetId === user.id
      const res = await removeMember(currentMess.id, targetId, user.id)
      toast.success(
        res.cleared_schedules > 0
          ? `Member removed (${res.cleared_schedules} upcoming bazaar duty cleared); past data saved`
          : 'Member removed but past data saved'
      )
      setRemoveMemberId(null)
      if (isSelf) {
        navigate('/dashboard', { replace: true })
      }
    } catch (err: unknown) {
      toast.error(sanitizeAppError(err, 'Failed to remove member'))
      setRemoveMemberId(null)
    } finally {
      confirmActionLockRef.current = false
    }
  }

  const handleConfirmPromoteMember = async () => {
    if (!currentMess?.id || !promoteMemberId || !isManager || confirmActionLockRef.current) return
    const managersCount = approvedMembers.filter((m) => m.role === 'manager').length
    if (managersCount >= 3) {
      toast.error('Maximum 3 managers allowed per mess')
      setPromoteMemberId(null)
      return
    }

    confirmActionLockRef.current = true
    try {
      const { error } = await supabase
        .from('mess_members')
        .update({ role: 'manager' })
        .eq('mess_id', currentMess.id)
        .eq('user_id', promoteMemberId)

      if (error) {
        toast.error(sanitizeAppError(error, 'Failed to promote member'))
        return
      }

      toast.success('Member promoted to manager')
      if (promoteMemberId !== user?.id && currentMess.name) {
        void createNotifications({
          user_id: promoteMemberId,
          mess_id: currentMess.id,
          type: 'role_changed',
          title: '🛡️ Promoted to Manager',
          body: `You were promoted to manager in ${currentMess.name}.`,
          url: '/settings?tab=members',
          metadata: { mess_name: currentMess.name, role: 'manager' },
        })
      }
      setPromoteMemberId(null)
      await fetchMembers(currentMess.id)
    } finally {
      confirmActionLockRef.current = false
    }
  }

  const handleConfirmDemoteMember = async () => {
    if (!currentMess?.id || !demoteMemberId || !isManager || confirmActionLockRef.current) return
    const managersCount = approvedMembers.filter((m) => m.role === 'manager').length
    if (managersCount <= 1) {
      toast.error('Cannot demote the last manager')
      setDemoteMemberId(null)
      return
    }

    confirmActionLockRef.current = true
    try {
      const { error } = await supabase
        .from('mess_members')
        .update({ role: 'member' })
        .eq('mess_id', currentMess.id)
        .eq('user_id', demoteMemberId)

      if (error) {
        toast.error(sanitizeAppError(error, 'Failed to demote manager'))
        return
      }

      toast.success('Manager demoted to member')
      const targetId = demoteMemberId
      const isSelf = targetId === user?.id
      setDemoteMemberId(null)

      // If manager demoted themselves, refresh members before redirecting so permissions update
      if (isSelf) {
        await fetchMembers(currentMess.id)
        navigate('/dashboard')
      } else {
        if (currentMess.name) {
          void createNotifications({
            user_id: targetId,
            mess_id: currentMess.id,
            type: 'role_changed',
            title: 'Role Updated',
            body: `Your role in ${currentMess.name} was changed to member.`,
            url: '/settings?tab=members',
            metadata: { mess_name: currentMess.name, role: 'member' },
          })
        }
        await fetchMembers(currentMess.id)
      }
    } finally {
      confirmActionLockRef.current = false
    }
  }

  const handleConfirmLeaveMess = async () => {
    if (!currentMess || !user || confirmActionLockRef.current) return
    const managersCount = approvedMembers.filter((m) => m.role === 'manager').length
    if (isManager && managersCount <= 1) {
      toast.error(
        'You are the only manager. Make someone else manager or delete the mess to leave.'
      )
      setConfirmLeaveOpen(false)
      return
    }

    confirmActionLockRef.current = true
    try {
      const leftMessName = currentMess.name
      await leaveMess(currentMess.id, user.id)
      const nextMess = useMessStore.getState().currentMess
      toast.success(
        nextMess
          ? `You left ${leftMessName}. Switched to ${nextMess.name}.`
          : `You have left ${leftMessName}.`
      )
      setConfirmLeaveOpen(false)
      navigate('/dashboard', { replace: true })
    } catch (err: unknown) {
      toast.error(sanitizeAppError(err, 'Failed to leave mess'))
      setConfirmLeaveOpen(false)
    } finally {
      confirmActionLockRef.current = false
    }
  }

  const handleConfirmDeleteMess = async () => {
    if (!currentMess?.id || !user?.id || !isManager || confirmActionLockRef.current) return

    confirmActionLockRef.current = true
    try {
      const { error } = await supabase.from('messes').delete().eq('id', currentMess.id)
      if (error) {
        toast.error(sanitizeAppError(error, 'Failed to delete mess'))
      } else {
        toast.success('Mess permanently deleted.')
        setConfirmDeleteOpen(false)
        await fetchUserMesses(user.id)
        navigate('/dashboard', { replace: true })
      }
    } finally {
      confirmActionLockRef.current = false
    }
  }

  const handleConfirmDeleteAccount = async () => {
    if (!user?.id || confirmActionLockRef.current) return

    confirmActionLockRef.current = true
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', user.id)

      if (error) {
        toast.error(sanitizeAppError(error, 'Failed to deactivate account'))
        return
      }

      // Clean up any pending join requests and local device push subscription (best-effort)
      await Promise.allSettled([
        supabase.from('mess_members').delete().eq('user_id', user.id).eq('status', 'pending'),
        unsubscribeFromPush(user.id),
      ])

      toast.success('Account deactivated. Signing out...')
      setConfirmDeleteAccountOpen(false)
      const { signOut } = useAuthStore.getState()
      await signOut()
      navigate('/')
    } finally {
      confirmActionLockRef.current = false
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Settings className="text-nex-primary h-6 w-6" />
          <h1 className="text-nex-text text-2xl font-bold">{t('settings.title')}</h1>
        </div>
        <button
          type="button"
          onClick={() => setIsSupportOpen(true)}
          className="nex-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
          aria-label={t('support.title')}
        >
          <MessageCircle className="text-nex-primary h-3.5 w-3.5" />
          <span>{t('support.title')}</span>
        </button>
      </div>

      <SlidingTabs
        layoutId="settings-tabs"
        ariaLabel={t('settings.title')}
        tabs={settingsTabs}
        activeTab={activeTab}
        onChange={handleTabChange}
        fullWidth
        showScrollArrows
      />

      <div className="mt-4 min-h-[300px]">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
        >
          {activeTab === 'profile' && (
            <ProfileSection
              profile={profile}
              email={user?.email}
              pendingEmail={user?.new_email}
              hasEmailProvider={hasEmailMetadata || hasPassword}
              onUpdate={handleProfileUpdate}
            />
          )}

          {activeTab === 'members' && (
            <MemberManagement
              pendingMembers={pendingMembers}
              approvedMembers={approvedMembers}
              isManager={isManager}
              currentUserId={user?.id}
              onApprove={handleApprove}
              onReject={handleReject}
              onRemove={setRemoveMemberId}
              onMakeManager={setPromoteMemberId}
              onDemoteManager={setDemoteMemberId}
              onToggleVerify={handleToggleVerify}
            />
          )}

          {activeTab === 'mess' && (
            <MessDetailsSection currentMess={currentMess} isManager={isManager} />
          )}

          {activeTab === 'notifications' && (
            <PushNotificationSection
              pushEnabled={pushEnabled}
              pushLoading={pushLoading}
              onToggle={handlePushToggle}
              onSendTestPush={handleSendTestPush}
              testLoading={testPushLoading}
            />
          )}

          {activeTab === 'preferences' && <PreferencesSection />}

          {activeTab === 'danger' && (
            <DangerZone
              hasMess={!!currentMess}
              isManager={isManager}
              isSoleManager={isManager && approvedMembers.filter((m) => m.role === 'manager').length <= 1}
              memberCount={approvedMembers.length}
              messName={currentMess?.name}
              onManageMembers={() => handleTabChange('members')}
              onLeave={() => setConfirmLeaveOpen(true)}
              onDelete={() => setConfirmDeleteOpen(true)}
              onDeleteAccount={() => setConfirmDeleteAccountOpen(true)}
            />
          )}
        </motion.div>
      </div>

      <div className="text-nex-muted border-nex-border/30 border-t py-4 text-center text-xs">
        NexMess v{formatNumber(APP_VERSION)}
      </div>

      <ConfirmDialog
        open={confirmLeaveOpen}
        title={t('settings.dangerSection.leaveTitle')}
        message={t('settings.dangerSection.leaveDesc')}
        confirmText={t('settings.dangerSection.leaveTitle')}
        cancelText={t('common.cancel')}
        variant="warning"
        onConfirm={handleConfirmLeaveMess}
        onCancel={() => setConfirmLeaveOpen(false)}
      />

      <ConfirmDialog
        open={confirmDeleteAccountOpen}
        title={t('settings.dangerSection.deleteAccountTitle')}
        message={t('settings.dangerSection.deleteAccountDesc')}
        confirmText={t('settings.dangerSection.deleteAccountTitle')}
        cancelText={t('common.cancel')}
        confirmInput={profile?.username || ''}
        confirmInputLabel={t('settings.dangerSection.confirmUsername', {
          name: profile?.username || '',
        })}
        variant="danger"
        onConfirm={handleConfirmDeleteAccount}
        onCancel={() => setConfirmDeleteAccountOpen(false)}
      />

      <ConfirmDialog
        open={confirmDeleteOpen}
        title={t('settings.dangerSection.deleteMessTitle')}
        message={t('settings.dangerSection.deleteMessDesc')}
        confirmText={t('settings.dangerSection.deleteMessTitle')}
        cancelText={t('common.cancel')}
        confirmInput={currentMess?.name}
        confirmInputLabel={t('settings.dangerSection.confirmMessName', {
          name: currentMess?.name || '',
        })}
        variant="danger"
        onConfirm={handleConfirmDeleteMess}
        onCancel={() => setConfirmDeleteOpen(false)}
      />

      <ConfirmDialog
        open={removeMemberId !== null}
        title={t('settings.memberSection.removeMember')}
        message={t('settings.memberSection.confirmRemove')}
        confirmText={t('settings.memberSection.removeMember')}
        cancelText={t('common.cancel')}
        variant="danger"
        onConfirm={handleConfirmRemoveMember}
        onCancel={() => setRemoveMemberId(null)}
      />

      <ConfirmDialog
        open={promoteMemberId !== null}
        title={t('settings.memberSection.makeManager')}
        message={t('settings.memberSection.confirmPromote')}
        confirmText={t('common.confirm')}
        cancelText={t('common.cancel')}
        variant="info"
        onConfirm={handleConfirmPromoteMember}
        onCancel={() => setPromoteMemberId(null)}
      />

      <ConfirmDialog
        open={demoteMemberId !== null}
        title={t('settings.memberSection.demoteManager')}
        message={
          demoteMemberId === user?.id
            ? t('settings.memberSection.confirmDemoteSelf')
            : t('settings.memberSection.confirmDemoteOther')
        }
        confirmText={t('common.confirm')}
        cancelText={t('common.cancel')}
        variant="warning"
        onConfirm={handleConfirmDemoteMember}
        onCancel={() => setDemoteMemberId(null)}
      />

      <SupportModal isOpen={isSupportOpen} onClose={() => setIsSupportOpen(false)} />
    </div>
  )
}
