const REAL_HOSTNAMES = new Set(['nexmess.shop', 'www.nexmess.shop', 'localhost', '127.0.0.1'])

/**
 * Returns true only when running as the top-level document on the real NexMess
 * origin (or localhost/127.0.0.1 for local dev/preview). Embedded frames,
 * cross-origin iframes, `about:srcdoc`, `blob:`, and third-party cloners
 * return false.
 */
export function isTopLevelRealOrigin(): boolean {
  if (typeof window === 'undefined' || typeof location === 'undefined') {
    return false
  }

  try {
    if (window.top !== window.self) {
      return false
    }
    if (!REAL_HOSTNAMES.has(location.hostname)) {
      return false
    }
    return (
      location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1'
    )
  } catch {
    // Cross-origin frame access throws — treat as embedded
    return false
  }
}

/**
 * Safely checks whether `navigator.serviceWorker` is available without letting
 * restricted/sandboxed contexts throw on property access.
 */
export function hasServiceWorker(): boolean {
  try {
    return (
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      Boolean(navigator.serviceWorker)
    )
  } catch {
    return false
  }
}

/**
 * Safely checks whether `navigator.locks` is available without throwing in
 * restricted contexts.
 */
function hasLockManager(): boolean {
  try {
    return typeof navigator !== 'undefined' && 'locks' in navigator && Boolean(navigator.locks)
  } catch {
    return false
  }
}

/**
 * Executes `fn` under a Web Lock when running on a top-level real origin and
 * LockManager is available; otherwise runs unlocked rather than crashing.
 */
export async function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  if (!isTopLevelRealOrigin() || !hasLockManager()) {
    return fn()
  }

  try {
    return await navigator.locks.request(name, fn)
  } catch {
    // Denied/unavailable — run unlocked rather than crash
    return fn()
  }
}
