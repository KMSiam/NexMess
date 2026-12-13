import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import toast from 'react-hot-toast'
import { supabase } from '../../lib/supabase'
import { sanitizeAppError } from '../../lib/errorHandler'
import { useAuthStore } from '../../stores/authStore'

/**
 * This page handles Supabase PKCE auth redirects.
 *
 * Supabase (v2, PKCE flow) redirects to this URL after:
 *  - Email verification  → ?next=/dashboard
 *  - Password reset      → ?next=/update-password
 *  - OAuth sign-in       → ?next=/dashboard
 *  - Email change        → ?next=/settings (and/or #message=...)
 *
 * The `code` query param is exchanged for a session, then the user
 * is forwarded to whatever `next` says (default: /dashboard).
 */
export default function AuthCallbackPage() {
  const navigate = useNavigate()

  useEffect(() => {
    if (window.location.hash.includes('error=')) {
      return
    }

    let cancelled = false

    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    const rawNext = params.get('next')
    const next =
      rawNext && /^\/(?!\/)/.test(rawNext.trim()) ? rawNext.trim() : '/dashboard'
    const loginPath =
      next !== '/dashboard' ? `/login?redirect=${encodeURIComponent(next)}` : '/login'
    const error = params.get('error')
    const errorDescription = params.get('error_description')

    if (error) {
      console.error('Auth callback error:', error, errorDescription)
      navigate('/login?error=' + encodeURIComponent(errorDescription ?? error), { replace: true })
      return
    }

    const consumeHashMessage = () => {
      const hash = window.location.hash
      if (!hash.includes('message=')) return
      const hashParams = new URLSearchParams(hash.replace('#', ''))
      const message = hashParams.get('message')
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
      if (message) {
        toast.success(message, { duration: 5000 })
      }
    }

    const completeCallback = async (exchangedSession?: Session | null) => {
      if (cancelled) return
      consumeHashMessage()

      if (next === '/update-password') {
        navigate('/update-password', { replace: true, state: { isRecovery: true } })
        return
      }

      let activeSession = exchangedSession ?? null
      if (!activeSession) {
        const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession()
        if (cancelled) return
        if (refreshError || !refreshed.session) {
          await useAuthStore.getState().signOut()
          if (cancelled) return
          toast.error('Session expired or email updated. Please sign in.')
          navigate(loginPath, { replace: true })
          return
        }
        activeSession = refreshed.session
      }

      useAuthStore.getState().setSession(activeSession)
      navigate(next, { replace: true })
    }

    if (code) {
      // Code is still in URL, manually exchange it
      supabase.auth
        .exchangeCodeForSession(code)
        .then(({ data, error: exchangeError }) => {
          if (cancelled) return
          if (exchangeError) {
            console.error('Code exchange failed:', exchangeError.message)
            consumeHashMessage()
            toast.error(
              sanitizeAppError(
                exchangeError,
                'Verification link could not be completed in this browser. Please sign in.'
              )
            )
            navigate(loginPath, { replace: true })
          } else {
            void completeCallback(data.session)
          }
        })
    } else {
      // No code — it might have been auto-exchanged by Supabase SDK.
      // Verify if we have a session.
      supabase.auth.getSession().then(({ data: { session } }) => {
        if (cancelled) return
        if (session) {
          void completeCallback()
        } else {
          consumeHashMessage()
          navigate(loginPath, { replace: true })
        }
      })
    }

    return () => {
      cancelled = true
    }
  }, [navigate])

  return (
    <div className="bg-nex-bg flex min-h-screen items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <div className="border-nex-primary h-8 w-8 animate-spin rounded-full border-2 border-t-transparent" />
        <p className="text-nex-muted text-sm">Verifying your link...</p>
      </div>
    </div>
  )
}
