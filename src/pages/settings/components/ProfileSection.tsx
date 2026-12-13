import { useState, useEffect, useTransition } from 'react'
import { useTranslation } from 'react-i18next'
import { getInitials, isSafeHttpUrl } from '../../../lib/utils'
import { supabase } from '../../../lib/supabase'
import { Camera, Mail, Lock, Eye, EyeOff, Info } from 'lucide-react'
import toast from 'react-hot-toast'
import type { Profile } from '../../../types/database'
import {
  profileUpdateSchema,
  changeEmailSchema,
  validateForm,
} from '../../../lib/validation/schemas'
import { prepareImageForUpload, generateSafeFileName } from '../../../lib/fileValidator'
import { sanitizeAppError } from '../../../lib/errorHandler'
import { useAuthStore } from '../../../stores/authStore'
import SelectDropdown from '../../../components/SelectDropdown'

interface ProfileSectionProps {
  profile: Profile | null
  email: string | undefined
  pendingEmail?: string | undefined
  hasEmailProvider?: boolean
  onUpdate: (
    username: string,
    contactNo: string,
    avatarUrl: string | null,
    verificationDocType?: 'nid' | 'birth_certificate' | 'other' | null,
    verificationDocNo?: string | null,
    verificationDocUrl?: string | null,
    emergencyContactNo?: string | null
  ) => Promise<void>
}

export default function ProfileSection({
  profile,
  email,
  pendingEmail,
  hasEmailProvider = false,
  onUpdate,
}: ProfileSectionProps) {
  const { t } = useTranslation()
  const [username, setUsername] = useState(profile?.username || '')
  const [contactNo, setContactNo] = useState(profile?.contact_no || '')
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatar_url || '')
  const [isPending, startTransition] = useTransition()
  const [uploading, setUploading] = useState(false)

  const [verificationDocType, setVerificationDocType] = useState<
    'nid' | 'birth_certificate' | 'other' | 'none'
  >((profile?.verification_doc_type as any) || 'none')
  const [verificationDocNo, setVerificationDocNo] = useState(profile?.verification_doc_no || '')
  const [verificationDocUrl, setVerificationDocUrl] = useState(profile?.verification_doc_url || '')
  const [emergencyContactNo, setEmergencyContactNo] = useState(profile?.emergency_contact_no || '')
  const [uploadingDoc, setUploadingDoc] = useState(false)
  const [docPreviewUrl, setDocPreviewUrl] = useState('')
  const [isChangeEmailOpen, setIsChangeEmailOpen] = useState(false)
  const [newEmail, setNewEmail] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [showCurrentPassword, setShowCurrentPassword] = useState(false)
  const [changingEmail, setChangingEmail] = useState(false)

  useEffect(() => {
    if (!verificationDocUrl) {
      setDocPreviewUrl('')
      return
    }

    if (verificationDocUrl.startsWith('http://') || verificationDocUrl.startsWith('https://')) {
      setDocPreviewUrl(isSafeHttpUrl(verificationDocUrl) ? verificationDocUrl : '')
      return
    }

    supabase.storage
      .from('verifications')
      .createSignedUrl(verificationDocUrl, 3600)
      .then(({ data }) => {
        if (data?.signedUrl) {
          setDocPreviewUrl(data.signedUrl)
        }
      })
  }, [verificationDocUrl])

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()

    // 1. Strict Schema Validation
    const validation = validateForm(profileUpdateSchema, {
      username,
      contactNo: contactNo || null,
      emergencyContactNo: emergencyContactNo || null,
      verificationDocType: verificationDocType === 'none' ? null : verificationDocType,
      verificationDocNo: verificationDocType === 'none' ? null : verificationDocNo || null,
    })

    if (!validation.success) {
      toast.error(validation.error)
      return
    }

    startTransition(async () => {
      try {
        await onUpdate(
          validation.data.username,
          validation.data.contactNo || '',
          avatarUrl || null,
          (validation.data.verificationDocType as any) || null,
          validation.data.verificationDocNo || null,
          verificationDocType === 'none' ? null : verificationDocUrl || null,
          validation.data.emergencyContactNo || null
        )
      } catch (err: unknown) {
        toast.error(sanitizeAppError(err, 'Failed to update profile'))
      }
    })
  }

  // Validate, compress, and upload avatar image to Supabase storage
  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target
    const file = input.files?.[0]
    if (!file || !profile?.id) return

    setUploading(true)
    try {
      const prepared = await prepareImageForUpload(file, 'avatar')
      if (!prepared.valid) {
        toast.error(prepared.error)
        return
      }

      const safeFileName = generateSafeFileName('avatar', prepared.ext)
      const path = `${profile.id}/${safeFileName}`

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(path, prepared.file, { contentType: prepared.file.type, upsert: true })

      if (uploadError) {
        toast.error(sanitizeAppError(uploadError, 'Failed to upload image'))
      } else {
        const publicUrl = supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl
        setAvatarUrl(publicUrl)
        toast.success('Avatar uploaded! Click save to apply changes.')
      }
    } catch (err: unknown) {
      toast.error(sanitizeAppError(err, 'Failed to upload image'))
    } finally {
      setUploading(false)
      input.value = ''
    }
  }

  // Validate, compress, and upload verification document while keeping text legible
  const handleDocUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target
    const file = input.files?.[0]
    if (!file || !profile?.id) return

    setUploadingDoc(true)
    try {
      const prepared = await prepareImageForUpload(file, 'verification')
      if (!prepared.valid) {
        toast.error(prepared.error)
        return
      }

      const safeFileName = generateSafeFileName('verification', prepared.ext)
      const path = `${profile.id}/${safeFileName}`

      const { error: uploadError } = await supabase.storage
        .from('verifications')
        .upload(path, prepared.file, { contentType: prepared.file.type, upsert: true })

      if (uploadError) {
        toast.error(sanitizeAppError(uploadError, 'Failed to upload document'))
      } else {
        setVerificationDocUrl(path)
        toast.success('Document uploaded! Click save to apply changes.')
      }
    } catch (err: unknown) {
      toast.error(sanitizeAppError(err, 'Failed to upload document'))
    } finally {
      setUploadingDoc(false)
      input.value = ''
    }
  }

  const handleRemoveDoc = () => {
    setVerificationDocUrl('')
    toast.success('Document reference cleared. Click save to apply changes.')
  }

  const handleChangeEmail = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()

    const validation = validateForm(changeEmailSchema, { newEmail, currentPassword })
    if (!validation.success) {
      toast.error(validation.error)
      return
    }

    if (!email || validation.data.newEmail.toLowerCase() === email.toLowerCase()) {
      toast.error(t('settings.profileSection.changeEmailSameError'))
      return
    }

    setChangingEmail(true)
    try {
      const { error: reauthError } = await supabase.auth.signInWithPassword({
        email,
        password: validation.data.currentPassword,
      })

      if (reauthError) {
        const isInvalidCreds = reauthError.message.toLowerCase().includes('invalid')
        toast.error(
          isInvalidCreds
            ? t('settings.profileSection.changeEmailWrongPassword')
            : sanitizeAppError(reauthError, t('settings.profileSection.changeEmailError'))
        )
        return
      }

      const { error: updateError } = await supabase.auth.updateUser(
        { email: validation.data.newEmail },
        { emailRedirectTo: `${window.location.origin}/auth/callback?next=/settings` }
      )

      if (updateError) {
        toast.error(sanitizeAppError(updateError, t('settings.profileSection.changeEmailError')))
        return
      }

      const {
        data: { session: freshSession },
      } = await supabase.auth.getSession()
      if (freshSession) {
        useAuthStore.getState().setSession(freshSession)
      }

      setNewEmail('')
      setCurrentPassword('')
      setShowCurrentPassword(false)
      setIsChangeEmailOpen(false)
      toast.success(t('settings.profileSection.changeEmailSuccess'), { duration: 5000 })
    } catch (err: unknown) {
      toast.error(sanitizeAppError(err, t('settings.profileSection.changeEmailError')))
    } finally {
      setChangingEmail(false)
    }
  }

  return (
    <div className="nex-card p-6">
      <h3 className="text-nex-text mb-4 text-lg font-semibold">{t('settings.profileSection.title')}</h3>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex flex-col items-center gap-4 sm:flex-row">
          <div className="nex-avatar group relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full text-2xl font-bold text-white">
            {avatarUrl ? (
              <img src={avatarUrl} alt="Avatar" className="h-full w-full object-cover" />
            ) : (
              getInitials(profile?.username || 'U')
            )}
            <label className="absolute inset-0 flex cursor-pointer flex-col items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
              <Camera className="h-5 w-5 text-white" />
              <span className="mt-1 text-[10px] text-white/90">{uploading ? '...' : t('common.upload')}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleAvatarUpload}
                className="hidden"
                disabled={uploading}
              />
            </label>
          </div>
          <div className="w-full flex-1 space-y-3">
            <div className="bg-nex-elevated/70 border-nex-border flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2">
              <span className="text-nex-muted text-xs font-medium">
                {t('settings.profileSection.email')}
              </span>
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="text-nex-text truncate font-mono text-xs font-medium">
                  {email || '—'}
                </span>
                {hasEmailProvider && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsChangeEmailOpen((prev) => !prev)
                      setNewEmail('')
                      setCurrentPassword('')
                      setShowCurrentPassword(false)
                    }}
                    className="text-nex-primary-ink shrink-0 text-xs font-semibold hover:underline"
                  >
                    {isChangeEmailOpen
                      ? t('common.cancel')
                      : t('settings.profileSection.changeEmailBtn')}
                  </button>
                )}
              </div>
            </div>
            {pendingEmail && (
              <div className="border-nex-primary/30 bg-nex-primary-light/60 flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs">
                <Mail className="text-nex-primary-ink mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-0.5">
                  <p className="text-nex-text font-semibold">
                    {t('settings.profileSection.changeEmailPendingTitle')}
                  </p>
                  <p className="text-nex-muted leading-relaxed">
                    {t('settings.profileSection.changeEmailPendingDesc', { email: pendingEmail })}
                  </p>
                </div>
              </div>
            )}
            {!hasEmailProvider && (
              <div className="bg-nex-elevated/70 border-nex-border flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs">
                <Info className="text-nex-muted mt-0.5 h-4 w-4 shrink-0" />
                <p className="text-nex-muted leading-relaxed">
                  {t('settings.profileSection.changeEmailGoogleNote')}
                </p>
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="text-nex-text mb-1 block text-sm font-medium">{t('settings.profileSection.username')}</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="nex-input text-base sm:text-sm"
                  required
                />
              </div>
              <div>
                <label className="text-nex-text mb-1 block text-sm font-medium">
                  {t('settings.profileSection.phone')}
                </label>
                <input
                  type="tel"
                  value={contactNo}
                  onChange={(e) => setContactNo(e.target.value)}
                  className="nex-input text-base sm:text-sm"
                  placeholder="e.g., +8801700000000"
                />
              </div>
            </div>

            <div className="border-nex-border mt-4 grid grid-cols-1 gap-4 border-t pt-4 sm:grid-cols-2">
              <div>
                <label className="text-nex-text mb-1 block text-sm font-medium">
                  {t('settings.profileSection.emergencyNo')}
                </label>
                <input
                  type="tel"
                  value={emergencyContactNo}
                  onChange={(e) => setEmergencyContactNo(e.target.value)}
                  className="nex-input text-base sm:text-sm"
                  placeholder="Emergency contact (e.g. +88017...)"
                />
              </div>

              <div>
                <label
                  htmlFor="profile-verification-doc-type"
                  className="text-nex-text mb-1 block text-sm font-medium"
                >
                  {t('settings.profileSection.docType')}
                </label>
                <SelectDropdown
                  id="profile-verification-doc-type"
                  value={verificationDocType}
                  onChange={(val) =>
                    setVerificationDocType(val as 'nid' | 'birth_certificate' | 'other' | 'none')
                  }
                  size="sm"
                  options={[
                    { value: 'none', label: t('settings.profileSection.noneDoc') },
                    { value: 'nid', label: t('settings.profileSection.nid') },
                    { value: 'birth_certificate', label: t('settings.profileSection.birthCert') },
                    { value: 'other', label: t('settings.profileSection.otherDoc') },
                  ]}
                />
              </div>

              {verificationDocType !== 'none' && (
                <>
                  <div>
                    <label className="text-nex-text mb-1 block text-sm font-medium">
                      {verificationDocType === 'nid'
                        ? t('settings.profileSection.nid')
                        : verificationDocType === 'birth_certificate'
                          ? t('settings.profileSection.birthCert')
                          : t('settings.profileSection.docNo')}
                    </label>
                    <input
                      type="text"
                      value={verificationDocNo}
                      onChange={(e) => setVerificationDocNo(e.target.value)}
                      className="nex-input text-base sm:text-sm"
                      placeholder={t('settings.profileSection.docNoPlaceholder')}
                      required
                    />
                  </div>

                  <div>
                    <label className="text-nex-text mb-1 block text-sm font-medium">
                      {t('settings.profileSection.uploadDoc')}
                    </label>
                    <div className="flex items-center gap-3">
                      {verificationDocUrl ? (
                        <div className="bg-nex-elevated border-nex-border flex w-full items-center justify-between rounded-lg border px-3 py-1.5">
                          <a
                            href={docPreviewUrl || '#'}
                            target="_blank"
                            rel="noreferrer"
                            className="text-nex-primary-ink max-w-[150px] truncate text-xs font-medium hover:underline"
                          >
                            {t('settings.profileSection.viewDoc')}
                          </a>
                          <button
                            type="button"
                            onClick={handleRemoveDoc}
                            className="text-nex-danger text-xs font-semibold hover:opacity-80"
                          >
                            {t('common.delete')}
                          </button>
                        </div>
                      ) : (
                        <label className="border-nex-border hover:bg-nex-hover text-nex-muted flex w-full cursor-pointer items-center justify-center rounded-lg border border-dashed px-4 py-2 text-xs font-medium transition-colors">
                          <span>{uploadingDoc ? '...' : t('settings.profileSection.uploadDoc')}</span>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            onChange={handleDocUpload}
                            className="hidden"
                            disabled={uploadingDoc}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={isPending || uploading || uploadingDoc}
            className="nex-btn-primary disabled:opacity-50"
          >
            {isPending ? t('common.saving') : t('settings.profileSection.updateProfile')}
          </button>
        </div>
      </form>

      {hasEmailProvider && isChangeEmailOpen && (
        <div className="border-nex-border mt-6 border-t pt-6">
          <div className="mb-4">
            <h4 className="text-nex-text text-base font-semibold">
              {t('settings.profileSection.changeEmailTitle')}
            </h4>
            <p className="text-nex-muted mt-0.5 text-xs">
              {t('settings.profileSection.changeEmailDesc')}
            </p>
          </div>
          <form onSubmit={handleChangeEmail} autoComplete="off" className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="change-email-new"
                  className="text-nex-text mb-1 block text-sm font-medium"
                >
                  {t('settings.profileSection.changeEmailNewLabel')}
                </label>
                <div className="relative">
                  <Mail className="text-nex-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
                  <input
                    id="change-email-new"
                    name="nexmess-change-new-email"
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className="nex-input pl-10 text-base sm:text-sm"
                    placeholder={t('settings.profileSection.changeEmailNewPlaceholder')}
                    autoComplete="off"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    maxLength={255}
                    required
                  />
                </div>
              </div>
              <div>
                <label
                  htmlFor="change-email-password"
                  className="text-nex-text mb-1 block text-sm font-medium"
                >
                  {t('settings.profileSection.changeEmailPasswordLabel')}
                </label>
                <div className="relative">
                  <Lock className="text-nex-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
                  <input
                    id="change-email-password"
                    name="nexmess-change-verify-password"
                    type={showCurrentPassword ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="nex-input pr-10 pl-10 text-base sm:text-sm"
                    placeholder={t('settings.profileSection.changeEmailPasswordPlaceholder')}
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    maxLength={72}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword((prev) => !prev)}
                    className="text-nex-muted hover:text-nex-text absolute top-1/2 right-3 -translate-y-1/2"
                    aria-label={showCurrentPassword ? 'Hide password' : 'Show password'}
                  >
                    {showCurrentPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsChangeEmailOpen(false)
                  setNewEmail('')
                  setCurrentPassword('')
                  setShowCurrentPassword(false)
                }}
                disabled={changingEmail}
                className="nex-btn-secondary disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={changingEmail}
                className="nex-btn-primary disabled:opacity-50"
              >
                {changingEmail
                  ? t('common.saving')
                  : t('settings.profileSection.changeEmailSubmit')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
