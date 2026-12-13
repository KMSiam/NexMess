import { useState, useEffect, useRef } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase } from '../../lib/supabase'
import { Lock, Eye, EyeOff, ArrowRight, AlertTriangle } from 'lucide-react'
import logoIcon from '../../assets/logo-icon.svg'
import toast from 'react-hot-toast'
import { useSEO } from '../../hooks/useSEO'
import { updatePasswordSchema, validateForm } from '../../lib/validation/schemas'
import { sanitizeAppError } from '../../lib/errorHandler'

function isRecoveryJwt(accessToken: string | undefined): boolean {
  if (!accessToken) return false
  try {
    const parts = accessToken.split('.')
    if (parts.length < 2) return false
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(atob(base64)) as { amr?: Array<{ method?: string }> }
    return Boolean(
      payload.amr?.some((entry) => entry?.method === 'recovery' || entry?.method === 'otp')
    )
  } catch {
    return false
  }
}

export default function UpdatePasswordPage() {
  const { t } = useTranslation()
  useSEO({
    title: 'Update Password',
    description: 'Update your NexMess account password.',
    robots: 'noindex, nofollow',
  })
  const navigate = useNavigate()
  const location = useLocation()
  const [currentPassword, setCurrentPassword] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [requiresCurrentPassword, setRequiresCurrentPassword] = useState(false)
  const [sessionEmail, setSessionEmail] = useState<string | null>(null)
  const isRecoveryFlowRef = useRef<boolean>(
    Boolean(
      (location.state as { isRecovery?: boolean } | null)?.isRecovery ||
        window.location.search.includes('code=') ||
        window.location.hash.includes('type=recovery')
    )
  )
  
  const [ready, setReady] = useState(false)
  const [invalid, setInvalid] = useState(false)

  useEffect(() => {
    let cancelled = false

    const resolveSessionState = async (
      session: NonNullable<Awaited<ReturnType<typeof supabase.auth.getSession>>['data']['session']>,
      isPasswordRecoveryEvent = false
    ) => {
      const recovery = isPasswordRecoveryEvent || isRecoveryJwt(session.access_token)
      if (recovery) {
        if (cancelled) return
        isRecoveryFlowRef.current = true
        setSessionEmail(session.user?.email || null)
        setRequiresCurrentPassword(false)
        setReady(true)
        setInvalid(false)
        return
      }

      const providers = (session.user?.app_metadata?.providers as string[] | undefined) || []
      const hasEmailPassword =
        session.user?.app_metadata?.provider === 'email' || providers.includes('email')
      let needsCurrentPassword = !isRecoveryFlowRef.current && Boolean(hasEmailPassword)

      if (!isRecoveryFlowRef.current && !hasEmailPassword && session.user?.id) {
        try {
          const { data, error } = await supabase.rpc('has_user_password')
          if (cancelled) return
          if (!error) {
            needsCurrentPassword = Boolean(data)
          }
        } catch {
          // Ignore transient RPC lookup failure; keep metadata-based check
        }
      }

      if (cancelled) return
      setSessionEmail(session.user?.email || null)
      setRequiresCurrentPassword(needsCurrentPassword)
      setReady(true)
      setInvalid(false)
    }

    // Set a timeout — if no session is established within 5s, the link is expired
    const timeout = setTimeout(() => {
      setReady((currentReady) => {
        if (!currentReady) setInvalid(true)
        return currentReady
      })
    }, 5000)

    // Check if we already have a session (in case auto-exchange happened quickly)
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session && !cancelled) {
        clearTimeout(timeout)
        void resolveSessionState(session)
      }
    })

    // Listen for PASSWORD_RECOVERY or SIGNED_IN events signifying the recovery link token was successfully verified.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if ((event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') && session) {
        clearTimeout(timeout)
        void resolveSessionState(session, event === 'PASSWORD_RECOVERY')
      }
    })

    return () => {
      cancelled = true
      clearTimeout(timeout)
      subscription.unsubscribe()
    }
  }, [])

  const handleUpdate = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()

    // 1. Strict Schema Validation
    const validation = validateForm(updatePasswordSchema, { password, confirmPassword })
    if (!validation.success) {
      toast.error(validation.error)
      return
    }

    if (requiresCurrentPassword && !currentPassword) {
      toast.error('Please enter your current password to confirm this change.')
      return
    }

    setLoading(true)
    try {
      if (requiresCurrentPassword && sessionEmail) {
        const { error: reauthError } = await supabase.auth.signInWithPassword({
          email: sessionEmail,
          password: currentPassword,
        })
        if (reauthError) {
          const isInvalidCreds = reauthError.message.toLowerCase().includes('invalid')
          toast.error(
            isInvalidCreds ? 'Current password is incorrect.' : sanitizeAppError(reauthError)
          )
          setLoading(false)
          return
        }
      }

      const { error } = await supabase.auth.updateUser({
        password: validation.data.password,
      })

      if (error) {
        toast.error(sanitizeAppError(error))
        setLoading(false)
      } else {
        toast.success('Password updated! Redirecting...')
        setTimeout(() => navigate('/dashboard', { replace: true }), 1000)
      }
    } catch (err: unknown) {
      toast.error(sanitizeAppError(err))
      setLoading(false)
    }
  }

  return (
    <div className="bg-nex-bg flex min-h-screen">
      <div className="hidden w-1/2 flex-col items-center justify-center bg-gradient-to-br from-[#3A5643] via-[#4A6D56] to-[#5F886E] p-12 text-white lg:flex">
        <div className="max-w-md">
          <div className="mb-8 flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-2xl bg-white/20 backdrop-blur">
              <img src={logoIcon} alt="NexMess" className="h-10 w-10" />
            </div>
            <span className="text-3xl font-bold">NexMess</span>
          </div>
          <p className="mb-4 text-4xl leading-tight font-bold text-white">{t('auth.updatePassword.heroTitle')}</p>
          <p className="text-lg leading-relaxed text-[#EDF2EE]">
            {t('auth.updatePassword.heroDesc')}
          </p>
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="h-10 w-10 overflow-hidden rounded-xl">
              <img src={logoIcon} alt="NexMess" className="h-full w-full" />
            </div>
            <span className="text-nex-text text-2xl font-bold">NexMess</span>
          </div>

          <h1 className="text-nex-text mb-1 text-2xl font-bold">{t('auth.updatePassword.title')}</h1>
          <p className="text-nex-muted mb-8">{t('auth.updatePassword.subtitle')}</p>

          {invalid ? (
            <div className="mt-4 space-y-4">
              <div className="border-nex-danger/25 bg-nex-danger-light flex items-start gap-3 rounded-xl border p-4">
                <AlertTriangle className="text-nex-danger mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p className="text-nex-danger text-sm font-medium">
                    {t('auth.updatePassword.expiredTitle')}
                  </p>
                  <p className="text-nex-muted mt-1 text-xs">
                    {t('auth.updatePassword.expiredDesc')}
                  </p>
                </div>
              </div>
              <Link
                to="/forgot-password"
                className="nex-btn-primary flex w-full items-center justify-center gap-2 py-3"
              >
                {t('auth.updatePassword.requestNew')} <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          ) : !ready ? (
            <div className="flex flex-col items-center gap-3 py-8">
              <div className="border-nex-primary h-8 w-8 animate-spin rounded-full border-3 border-t-transparent" />
              <p className="text-nex-muted text-sm">{t('auth.updatePassword.verifying')}</p>
            </div>
          ) : (
            <form onSubmit={handleUpdate} className="space-y-4">
              {requiresCurrentPassword && (
                <div>
                  <label className="text-nex-text mb-1.5 block text-sm font-medium">
                    Current Password
                  </label>
                  <div className="relative">
                    <Lock className="text-nex-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
                    <input
                      type="password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="nex-input pl-10"
                      placeholder="Enter your current password"
                      required
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="text-nex-text mb-1.5 block text-sm font-medium">
                  {t('auth.updatePassword.newPassword')}
                </label>
                <div className="relative">
                  <Lock className="text-nex-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="nex-input pr-10 pl-10"
                    placeholder="Min. 8 chars, letters + numbers"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="text-nex-muted hover:text-nex-text absolute top-1/2 right-3 -translate-y-1/2"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="text-nex-text mb-1.5 block text-sm font-medium">
                  {t('auth.updatePassword.confirmPassword')}
                </label>
                <div className="relative">
                  <Lock className="text-nex-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="nex-input pl-10"
                    placeholder="••••••••"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="nex-btn-primary mt-6 w-full py-3 disabled:opacity-50"
              >
                {loading ? (
                  <div className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                ) : (
                  <>
                    {t('auth.updatePassword.submit')} <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
