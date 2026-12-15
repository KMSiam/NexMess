import { hasServiceWorker, isTopLevelRealOrigin } from './runtime-guards'

/**
 * Registers the NexMess service worker only when running top-level on the real
 * origin (or localhost) and `navigator.serviceWorker` is accessible.
 * Registration failures are non-fatal and logged as warnings.
 */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | undefined> {
  if (!hasServiceWorker() || !isTopLevelRealOrigin()) {
    return undefined
  }

  const swUrl = import.meta.env.DEV ? '/dev-sw.js?dev-sw' : '/sw.js'
  const swOptions: RegistrationOptions = import.meta.env.DEV
    ? { scope: '/', type: 'module' }
    : { scope: '/' }

  const doRegister = async (): Promise<ServiceWorkerRegistration | undefined> => {
    try {
      return await navigator.serviceWorker.register(swUrl, swOptions)
    } catch (err) {
      // Registration failure is non-fatal — app works without the SW.
      console.warn('Service worker registration skipped:', err)
      return undefined
    }
  }

  if (typeof document !== 'undefined' && document.readyState !== 'complete') {
    return new Promise((resolve) => {
      window.addEventListener(
        'load',
        () => {
          void doRegister().then(resolve)
        },
        { once: true }
      )
    })
  }

  return doRegister()
}
