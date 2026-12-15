import { describe, it, expect } from 'vitest'
import type { Sentry } from '../sentry'
import { SENTRY_IGNORE_ERRORS, sentryBeforeSend } from '../sentry'

function matchesIgnoreErrors(message: string): boolean {
  return SENTRY_IGNORE_ERRORS.some((pattern) =>
    typeof pattern === 'string' ? message.includes(pattern) : pattern.test(message)
  )
}

describe('Sentry embedded-preview filtering & sanitization', () => {
  it('drops events originating from about:srcdoc and cloner URLs', () => {
    const srcdocEvent = {
      request: { url: 'about:srcdoc' },
    } as unknown as Sentry.ErrorEvent
    expect(sentryBeforeSend(srcdocEvent)).toBeNull()

    const clonerEvent = {
      request: { url: 'blob:https://cloner.asf.sale/d7725458-b6ae-4466-9778-191b79b66693' },
    } as unknown as Sentry.ErrorEvent
    expect(sentryBeforeSend(clonerEvent)).toBeNull()

    const taggedSrcdocEvent = {
      tags: { url: 'about:srcdoc' },
    } as unknown as Sentry.ErrorEvent
    expect(sentryBeforeSend(taggedSrcdocEvent)).toBeNull()
  })

  it('preserves real-origin events while scrubbing PII headers and user fields', () => {
    const realEvent = {
      request: {
        url: 'https://www.nexmess.shop/dashboard',
        headers: {
          Authorization: 'Bearer secret',
          apikey: 'anon-key',
          cookie: 'session=abc',
          'content-type': 'application/json',
        },
      },
      user: {
        id: 'user-123',
        email: 'user@example.com',
        ip_address: '103.152.107.245',
      },
    } as unknown as Sentry.ErrorEvent

    const result = sentryBeforeSend(realEvent)
    expect(result).not.toBeNull()
    expect(result?.request?.headers).toEqual({ 'content-type': 'application/json' })
    expect(result?.user).toEqual({ id: 'user-123' })
  })

  it('matches known embedded LockManager/ServiceWorker noise narrowly', () => {
    expect(
      matchesIgnoreErrors(
        "SecurityError: Failed to execute 'request' on 'LockManager': Access to the Locks API is denied in this context."
      )
    ).toBe(true)
    expect(
      matchesIgnoreErrors(
        "TypeError: Failed to register a ServiceWorker: The URL protocol of the script ('') is not supported."
      )
    ).toBe(true)
    expect(matchesIgnoreErrors('Service worker is disabled because the context is sandboxed.')).toBe(true)
    expect(matchesIgnoreErrors('ServiceWorker registration failed')).toBe(true)

    // Real failures on real origin must not be swallowed
    expect(
      matchesIgnoreErrors(
        'TypeError: Failed to register a ServiceWorker: A bad HTTP response code (404) was received when fetching the script.'
      )
    ).toBe(false)
    expect(matchesIgnoreErrors('AuthApiError: Invalid login credentials')).toBe(false)
  })
})
