import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { isTopLevelRealOrigin, hasServiceWorker, withLock } from '../runtime-guards'
import { registerServiceWorker } from '../registerSW'

describe('runtime-guards', () => {
  const originalLocation = window.location
  const originalTopDescriptor = Object.getOwnPropertyDescriptor(window, 'top')
  const originalSwDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'serviceWorker')
  const originalLocksDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'locks')

  function mockLocation(href: string) {
    const parsed = new URL(href)
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        href: parsed.href,
        hostname: parsed.hostname,
        protocol: parsed.protocol,
        origin: parsed.origin,
      },
    })
  }

  function mockWindowTop(getter: () => Window | null) {
    Object.defineProperty(window, 'top', {
      configurable: true,
      get: getter,
    })
  }

  beforeEach(() => {
    vi.restoreAllMocks()
    mockWindowTop(() => window)
    mockLocation('https://www.nexmess.shop/dashboard')
  })

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    })
    if (originalTopDescriptor) {
      Object.defineProperty(window, 'top', originalTopDescriptor)
    }
    if (originalSwDescriptor) {
      Object.defineProperty(Navigator.prototype, 'serviceWorker', originalSwDescriptor)
    } else {
      delete (navigator as unknown as Record<string, unknown>).serviceWorker
    }
    if (originalLocksDescriptor) {
      Object.defineProperty(Navigator.prototype, 'locks', originalLocksDescriptor)
    } else {
      delete (navigator as unknown as Record<string, unknown>).locks
    }
  })

  describe('isTopLevelRealOrigin', () => {
    it('returns true for top-level nexmess.shop, www.nexmess.shop, and localhost', () => {
      mockLocation('https://nexmess.shop/')
      expect(isTopLevelRealOrigin()).toBe(true)

      mockLocation('https://www.nexmess.shop/dashboard')
      expect(isTopLevelRealOrigin()).toBe(true)

      mockLocation('http://localhost:5173/')
      expect(isTopLevelRealOrigin()).toBe(true)

      mockLocation('http://127.0.0.1:4173/')
      expect(isTopLevelRealOrigin()).toBe(true)
    })

    it('returns false when embedded in a same-origin or cross-origin iframe', () => {
      mockWindowTop(() => ({}) as Window)
      expect(isTopLevelRealOrigin()).toBe(false)

      mockWindowTop(() => {
        throw new DOMException('Blocked a frame with origin', 'SecurityError')
      })
      expect(isTopLevelRealOrigin()).toBe(false)
    })

    it('returns false for third-party, srcdoc, or blob origins', () => {
      mockLocation('https://cloner.asf.sale/preview')
      expect(isTopLevelRealOrigin()).toBe(false)

      Object.defineProperty(window, 'location', {
        configurable: true,
        value: { href: 'about:srcdoc', hostname: '', protocol: 'about:' },
      })
      expect(isTopLevelRealOrigin()).toBe(false)

      Object.defineProperty(window, 'location', {
        configurable: true,
        value: {
          href: 'blob:https://cloner.asf.sale/d7725458-b6ae-4466-9778-191b79b66693',
          hostname: '',
          protocol: 'blob:',
        },
      })
      expect(isTopLevelRealOrigin()).toBe(false)
    })
  })

  describe('hasServiceWorker', () => {
    it('returns true when navigator.serviceWorker is accessible', () => {
      Object.defineProperty(Navigator.prototype, 'serviceWorker', {
        configurable: true,
        get: () => ({ register: vi.fn() }),
      })
      expect(hasServiceWorker()).toBe(true)
    })

    it('returns false when reading navigator.serviceWorker throws', () => {
      Object.defineProperty(Navigator.prototype, 'serviceWorker', {
        configurable: true,
        get: () => {
          throw new DOMException('Service worker is disabled because the context is sandboxed.', 'SecurityError')
        },
      })
      expect(hasServiceWorker()).toBe(false)
    })
  })

  describe('withLock', () => {
    it('uses navigator.locks.request on top-level real origin', async () => {
      const request = vi.fn(async (_name: string, cb: () => Promise<string>) => cb())
      Object.defineProperty(Navigator.prototype, 'locks', {
        configurable: true,
        get: () => ({ request }),
      })

      const result = await withLock('auth-lock', async () => 'ok')
      expect(result).toBe('ok')
      expect(request).toHaveBeenCalledWith('auth-lock', expect.any(Function))
    })

    it('runs unlocked when embedded or when LockManager denies access', async () => {
      const request = vi.fn(async () => {
        throw new DOMException(
          "Failed to execute 'request' on 'LockManager': Access to the Locks API is denied in this context.",
          'SecurityError'
        )
      })
      Object.defineProperty(Navigator.prototype, 'locks', {
        configurable: true,
        get: () => ({ request }),
      })

      // Top-level but LockManager rejects -> falls back to unlocked execution
      expect(await withLock('auth-lock', async () => 'fallback')).toBe('fallback')

      // Embedded -> skips LockManager completely
      request.mockClear()
      mockWindowTop(() => ({}) as Window)
      expect(await withLock('auth-lock', async () => 'embedded')).toBe('embedded')
      expect(request).not.toHaveBeenCalled()
    })
  })

  describe('registerServiceWorker', () => {
    it('skips registration in embedded contexts', async () => {
      const register = vi.fn()
      Object.defineProperty(Navigator.prototype, 'serviceWorker', {
        configurable: true,
        get: () => ({ register }),
      })
      mockWindowTop(() => ({}) as Window)

      const reg = await registerServiceWorker()
      expect(reg).toBeUndefined()
      expect(register).not.toHaveBeenCalled()
    })

    it('registers SW on top-level real origin and warns instead of throwing on failure', async () => {
      const register = vi.fn().mockRejectedValueOnce(new TypeError('Failed to register'))
      Object.defineProperty(Navigator.prototype, 'serviceWorker', {
        configurable: true,
        get: () => ({ register }),
      })
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

      const reg = await registerServiceWorker()
      expect(reg).toBeUndefined()
      expect(register).toHaveBeenCalledTimes(1)
      expect(warnSpy).toHaveBeenCalledWith(
        'Service worker registration skipped:',
        expect.any(TypeError)
      )
    })
  })
})
