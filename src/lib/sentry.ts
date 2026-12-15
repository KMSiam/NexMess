import * as Sentry from '@sentry/react'
import { APP_VERSION } from './version'

const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN as string | undefined

/**
 * Narrow error allow-list for known non-actionable extension and embedded-preview
 * (srcdoc / cloner iframe) failures so real SW/lock failures on nexmess.shop
 * still surface.
 */
export const SENTRY_IGNORE_ERRORS: Array<string | RegExp> = [
  'ResizeObserver loop limit exceeded',
  'ResizeObserver loop completed with undelivered notifications',
  'Non-Error promise rejection captured',
  'Network request failed',
  /LockManager.*denied/i,
  /Service worker is disabled/i,
  /ServiceWorker registration failed/i,
  /Failed to register a ServiceWorker: The URL protocol/i,
]

/**
 * Drops events originating from embedded preview contexts (`about:srcdoc` or
 * cloner frames) and scrubs personally identifiable headers/user fields.
 */
export function sentryBeforeSend(event: Sentry.ErrorEvent): Sentry.ErrorEvent | null {
  const url = event.request?.url ?? (typeof event.tags?.url === 'string' ? event.tags.url : '')
  if (url.startsWith('about:srcdoc') || url.includes('cloner.')) {
    return null
  }

  if (event.request?.headers) {
    delete event.request.headers['Authorization']
    delete event.request.headers['apikey']
    delete event.request.headers['cookie']
  }
  if (event.user) {
    delete event.user.email
    delete event.user.ip_address
  }
  return event
}

/**
 * Initializes Sentry for client-side crash monitoring, performance tracing, and session replay.
 * Operates gracefully as a no-op if VITE_SENTRY_DSN is not configured.
 */
export function initSentry() {
  if (!SENTRY_DSN) {
    if (import.meta.env.DEV) {
      console.info('[Sentry] VITE_SENTRY_DSN is not configured. Error monitoring is disabled in local development.')
    }
    return
  }

  Sentry.init({
    dsn: SENTRY_DSN,
    environment: import.meta.env.MODE || 'production',
    release: `nexmess@${APP_VERSION}`,
    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.replayIntegration({
        maskAllText: true,
        blockAllMedia: true,
        maskAllInputs: true,
      }),
    ],
    // Tracing sampling rate
    tracesSampleRate: import.meta.env.PROD ? 0.2 : 1.0,
    // Replay sampling: 10% of sessions, 100% of sessions with an error
    replaysSessionSampleRate: 0.1,
    replaysOnErrorSampleRate: 1.0,
    beforeSend: sentryBeforeSend,
    ignoreErrors: SENTRY_IGNORE_ERRORS,
  })
}

/**
 * Capture an exception manually to Sentry with optional extra context tags.
 */
export function captureException(error: unknown, context?: Record<string, unknown>) {
  if (!SENTRY_DSN) {
    if (import.meta.env.DEV) {
      console.error('[Sentry Local]', error, context)
    }
    return
  }

  Sentry.captureException(error, {
    extra: context,
  })
}

/**
 * Associate the active logged-in user with Sentry error traces.
 */
export function setUserContext(userId: string) {
  if (!SENTRY_DSN) return
  Sentry.setUser({
    id: userId,
  })
}

/**
 * Clear user context when the user logs out.
 */
export function clearUserContext() {
  if (!SENTRY_DSN) return
  Sentry.setUser(null)
}

export { Sentry }
