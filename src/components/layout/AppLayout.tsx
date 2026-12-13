import { useState, useEffect, useRef, Suspense } from 'react'
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import { useAuthStore } from '../../stores/authStore'
import { useMessStore } from '../../stores/messStore'
import { useThemeStore } from '../../stores/themeStore'
import { supabase } from '../../lib/supabase'
import {
  Home,
  Utensils,
  MessageSquare,
  Wallet,
  ShoppingBag,
  Settings,
  LogOut,
  Check,
  ChevronLeft,
  X,
  MoreHorizontal,
  Sun,
  Moon,
  ChevronDown,
  Sparkles,
} from 'lucide-react'
import { createRealtimeChannelName } from '../../hooks/useRealtimeTable'
import NotificationBell from '../NotificationBell'
import LanguageSwitcher from '../LanguageSwitcher'
import GlobalErrorBoundary from '../GlobalErrorBoundary'
import { getInitials } from '../../lib/utils'
import logoIcon from '../../assets/logo-icon.svg'

const MESS_SCOPED_ROUTES = ['/meals', '/finance', '/market', '/nexmess-ai', '/chat', '/activity']

export default function AppLayout() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const { profile, signOut } = useAuthStore()
  const {
    currentMess,
    messes,
    loading: messLoading,
    hasFetchedMesses,
    setCurrentMess,
    fetchUserMesses,
    fetchMembers,
    reset: resetMess,
  } = useMessStore()
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 1024
  )
  const [showMessDropdown, setShowMessDropdown] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const messDropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (messDropdownRef.current && !messDropdownRef.current.contains(e.target as Node)) {
        setShowMessDropdown(false)
      }
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowMessDropdown(false)
    }
    document.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleKey)
    }
  }, [])

  const sidebarItems = currentMess
    ? [
        { to: '/dashboard', icon: Home, label: t('nav.dashboard') },
        { to: '/meals', icon: Utensils, label: t('nav.meals') },
        { to: '/nexmess-ai', icon: Sparkles, label: t('nav.nexmessAi') },
        { to: '/finance', icon: Wallet, label: t('nav.finance') },
        { to: '/market', icon: ShoppingBag, label: t('nav.market') },
        { to: '/chat', icon: MessageSquare, label: t('nav.chat') },
        { to: '/settings', icon: Settings, label: t('nav.settings') },
      ]
    : [
        { to: '/dashboard', icon: Home, label: t('nav.dashboard') },
        { to: '/settings', icon: Settings, label: t('nav.settings') },
      ]

  const { isDark, toggleTheme } = useThemeStore()

  const handleSignOut = async () => {
    if (signingOut) return
    setSigningOut(true)
    resetMess()
    await signOut()
    navigate('/', { replace: true })
  }

  // Listen for realtime updates to the user's own membership status (e.g. approval or removal)
  useEffect(() => {
    if (!profile?.id) return

    let timer: ReturnType<typeof setTimeout> | null = null
    const channel = supabase
      .channel(createRealtimeChannelName(`user-membership-${profile.id}`))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mess_members', filter: `user_id=eq.${profile.id}` },
        () => {
          if (timer) clearTimeout(timer)
          timer = setTimeout(() => {
            void fetchUserMesses(profile.id)
          }, 150)
        }
      )
      .subscribe()

    const syncUserMesses = () => {
      void fetchUserMesses(profile.id)
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncUserMesses()
      }
    }

    window.addEventListener('online', syncUserMesses)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('online', syncUserMesses)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      supabase.removeChannel(channel)
    }
  }, [profile?.id, fetchUserMesses])

  // Keep current mess's member list synchronized across all pages (Dashboard, Finance, Meals, Market, Settings)
  useEffect(() => {
    if (!currentMess?.id) return

    let timer: ReturnType<typeof setTimeout> | null = null
    const channel = supabase
      .channel(createRealtimeChannelName(`mess-members-${currentMess.id}`))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mess_members', filter: `mess_id=eq.${currentMess.id}` },
        () => {
          if (timer) clearTimeout(timer)
          timer = setTimeout(() => {
            void fetchMembers(currentMess.id)
          }, 250)
        }
      )
      .subscribe()

    const syncMembers = () => {
      void fetchMembers(currentMess.id)
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncMembers()
      }
    }

    window.addEventListener('online', syncMembers)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('online', syncMembers)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      supabase.removeChannel(channel)
    }
  }, [currentMess?.id, fetchMembers])

  // Redirect away from mess-only routes when user no longer has an active mess
  useEffect(() => {
    if (!hasFetchedMesses || messLoading || currentMess) return
    if (MESS_SCOPED_ROUTES.some((route) => location.pathname.startsWith(route))) {
      navigate('/dashboard', { replace: true })
    }
  }, [hasFetchedMesses, messLoading, currentMess, location.pathname, navigate])

  return (
    <div className="bg-nex-bg flex min-h-dvh">
      <aside
        className={`bg-nex-surface/95 border-nex-border/60 sticky top-0 z-40 hidden h-screen shrink-0 flex-col border-r backdrop-blur-md transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[width] md:flex ${
          sidebarCollapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        <button
          type="button"
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          className="bg-nex-surface border-nex-border text-nex-muted hover:text-nex-text hover:bg-nex-hover absolute top-5 -right-3.5 z-50 flex h-7 w-7 items-center justify-center rounded-full border shadow-sm transition-transform duration-200 hover:scale-105 active:scale-95"
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <ChevronLeft
            className={`h-3.5 w-3.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              sidebarCollapsed ? 'rotate-180' : 'rotate-0'
            }`}
          />
        </button>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="border-nex-border/50 flex h-[65px] shrink-0 items-center gap-3 border-b px-[18px]">
            <img src={logoIcon} alt="NexMess" className="rounded-card h-9 w-9 shrink-0" />
            <span
              className={`text-nex-text overflow-hidden text-lg font-bold tracking-tight whitespace-nowrap transition-[opacity,transform] duration-200 ease-out ${
                sidebarCollapsed
                  ? 'pointer-events-none -translate-x-2 opacity-0'
                  : 'translate-x-0 opacity-100 delay-75'
              }`}
              aria-hidden={sidebarCollapsed}
            >
              NexMess
            </span>
          </div>

          <nav className="flex-1 space-y-1 overflow-x-hidden overflow-y-auto px-3 py-3">
            {sidebarItems.map(({ to, icon: Icon, label }) => (
              <NavLink
                key={to}
                to={to}
                title={sidebarCollapsed ? label : undefined}
                className={({ isActive }) =>
                  `rounded-btn flex items-center gap-3 py-2.5 pr-3 pl-3.5 text-sm transition-colors duration-200 ${
                    isActive ? 'nex-nav-active' : 'nex-nav-inactive'
                  }`
                }
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span
                  className={`overflow-hidden whitespace-nowrap transition-[opacity,transform] duration-200 ease-out ${
                    sidebarCollapsed
                      ? 'pointer-events-none -translate-x-2 opacity-0'
                      : 'translate-x-0 opacity-100 delay-75'
                  }`}
                >
                  {label}
                </span>
              </NavLink>
            ))}
          </nav>

          <div className="border-nex-border/50 shrink-0 border-t py-3">
            <div className="flex items-center gap-3 px-[18px]">
              <div className="relative shrink-0" title={profile?.username || 'User'}>
                <div className="nex-avatar flex h-9 w-9 items-center justify-center overflow-hidden rounded-full text-sm font-semibold text-white">
                  {profile?.avatar_url ? (
                    <img
                      src={profile.avatar_url}
                      alt=""
                      decoding="async"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    getInitials(profile?.username || 'U')
                  )}
                </div>
                {profile?.is_verified && (
                  <span className="border-white dark:border-nex-bg bg-nex-primary absolute -right-0.5 -bottom-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full border-2 text-white shadow-sm" title="Verified Member">
                    <Check className="h-1.5 w-1.5 stroke-[4]" />
                  </span>
                )}
              </div>
              <div
                className={`min-w-0 flex-1 overflow-hidden transition-[opacity,transform] duration-200 ease-out ${
                  sidebarCollapsed
                    ? 'pointer-events-none -translate-x-2 opacity-0'
                    : 'translate-x-0 opacity-100 delay-75'
                }`}
                aria-hidden={sidebarCollapsed}
              >
                <p className="text-nex-text truncate text-sm font-medium">
                  {profile?.username || 'User'}
                </p>
              </div>
            </div>

            <div className="mt-2 px-3">
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                title={signingOut ? t('common.signingOut') : t('common.signOut')}
                aria-label={signingOut ? t('common.signingOut') : t('common.signOut')}
                className="rounded-btn text-nex-danger hover:bg-nex-danger-light flex w-full items-center gap-3 py-2 pr-3 pl-3.5 text-sm font-medium transition-colors duration-200 disabled:opacity-50"
              >
                <LogOut className="h-5 w-5 shrink-0" />
                <span
                  className={`overflow-hidden whitespace-nowrap transition-[opacity,transform] duration-200 ease-out ${
                    sidebarCollapsed
                      ? 'pointer-events-none -translate-x-2 opacity-0'
                      : 'translate-x-0 opacity-100 delay-75'
                  }`}
                >
                  {signingOut ? t('common.signingOut') : t('common.signOut')}
                </span>
              </button>
            </div>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col pb-20 md:pb-0">
        <header className="nex-glass border-nex-border/50 sticky top-0 z-30 border-b px-4 py-3 md:px-6">
          <div className="flex items-center justify-between font-medium">
            <div className="relative" ref={messDropdownRef}>
              {currentMess ? (
                <>
                  <button
                    type="button"
                    onClick={() => setShowMessDropdown(!showMessDropdown)}
                    aria-expanded={messes.length > 1 ? showMessDropdown : undefined}
                    className="bg-nex-elevated hover:bg-nex-hover border-nex-border/50 flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left transition-colors"
                  >
                    <div className="nex-avatar-mess flex h-6.5 w-6.5 shrink-0 items-center justify-center overflow-hidden rounded-lg text-xs font-bold text-white">
                      {currentMess.avatar_url ? (
                        <img src={currentMess.avatar_url} alt="" decoding="async" className="h-full w-full object-cover" />
                      ) : (
                        currentMess.name[0]
                      )}
                    </div>
                    <div className="min-w-0 pr-1">
                      <p className="text-nex-text max-w-[140px] truncate text-sm leading-tight font-semibold sm:max-w-[200px]">
                        {currentMess.name}
                      </p>
                      <p className="text-nex-muted mt-0.5 font-mono text-[10px] leading-none">
                        {currentMess.unique_code}
                      </p>
                    </div>
                    {messes.length > 1 && (
                      <ChevronDown
                        className={`text-nex-muted ml-0.5 h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
                          showMessDropdown ? 'rotate-180' : ''
                        }`}
                      />
                    )}
                  </button>

                  <AnimatePresence>
                    {showMessDropdown && messes.length > 1 && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.98, y: -6 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.98, y: -4 }}
                        transition={{ duration: 0.16, ease: 'easeOut' }}
                        className="bg-nex-surface border-nex-border absolute top-full left-0 z-20 mt-1.5 w-52 space-y-0.5 rounded-xl border p-1.5 shadow-xl shadow-black/10 dark:border-[#323238] dark:bg-[#1b1b1f] dark:shadow-black/50"
                      >
                        {messes
                          .filter((m) => m.id !== currentMess.id)
                          .map((mess) => (
                            <button
                              key={mess.id}
                              onClick={() => {
                                setCurrentMess(mess)
                                setShowMessDropdown(false)
                              }}
                              className="hover:bg-nex-hover text-nex-text flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors"
                            >
                              <div className="bg-nex-elevated text-nex-muted flex h-5.5 w-5.5 items-center justify-center overflow-hidden rounded text-[10px] font-bold">
                                {mess.avatar_url ? (
                                  <img src={mess.avatar_url} alt="" className="h-full w-full object-cover" />
                                ) : (
                                  mess.name[0]
                                )}
                              </div>
                              <span className="truncate">{mess.name}</span>
                            </button>
                          ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </>
              ) : (
                <div className="flex items-center gap-2">
                  <img src={logoIcon} alt="NexMess" className="h-7 w-7" />
                  <span className="text-nex-text text-sm font-bold">NexMess</span>
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2">
              <LanguageSwitcher />
              <button
                type="button"
                onClick={toggleTheme}
                className="rounded-btn hover:bg-nex-hover text-nex-muted hover:text-nex-text relative flex h-9 w-9 items-center justify-center transition-colors active:scale-95"
                title={isDark ? t('common.light') : t('common.dark')}
                aria-label={t('settings.theme.toggle')}
              >
                <Sun
                  className={`h-5 w-5 text-amber-400 transition-all duration-300 ${
                    isDark ? 'scale-100 rotate-0 opacity-100' : 'scale-0 -rotate-90 opacity-0'
                  }`}
                />
                <Moon
                  className={`absolute h-5 w-5 transition-all duration-300 ${
                    isDark ? 'scale-0 rotate-90 opacity-0' : 'scale-100 rotate-0 opacity-100'
                  }`}
                />
              </button>
              <NotificationBell />
            </div>
          </div>
        </header>

        <main className="min-w-0 flex-1 overflow-x-clip p-4 md:p-6">
          <GlobalErrorBoundary>
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="h-full w-full"
            >
              <Suspense
                fallback={
                  <div className="flex h-[50vh] items-center justify-center">
                    <div className="border-nex-primary h-8 w-8 animate-spin rounded-full border-2 border-t-transparent" />
                  </div>
                }
              >
                <Outlet />
              </Suspense>
            </motion.div>
          </GlobalErrorBoundary>
        </main>
      </div>

      <MobileBottomNav
        handleSignOut={handleSignOut}
        signingOut={signingOut}
        hasMess={!!currentMess}
      />
    </div>
  )
}
function MobileBottomNav({
  handleSignOut,
  signingOut,
  hasMess,
}: {
  handleSignOut: () => void
  signingOut: boolean
  hasMess: boolean
}) {
  const { t } = useTranslation()
  const [showMore, setShowMore] = useState(false)

  const mobileNavItems = [
    { to: '/dashboard', icon: Home, label: t('nav.dashboard') },
    { to: '/meals', icon: Utensils, label: t('nav.meals') },
    { to: '/nexmess-ai', icon: Sparkles, label: t('nav.nexmessAi') },
    { to: '/finance', icon: Wallet, label: t('nav.finance') },
    { to: '/market', icon: ShoppingBag, label: t('nav.market') },
    { to: '/chat', icon: MessageSquare, label: t('nav.chat') },
    { to: '/settings', icon: Settings, label: t('nav.settings') },
  ]

  const mainTabs = hasMess
    ? mobileNavItems.slice(0, 4) // Dashboard, Meals, AI, Finance
    : [
        { to: '/dashboard', icon: Home, label: t('nav.dashboard') },
        { to: '/settings', icon: Settings, label: t('nav.settings') },
      ]

  useEffect(() => {
    document.documentElement.dataset.mobileDrawer = showMore ? 'open' : 'closed'
    if (!showMore) {
      return () => {
        delete document.documentElement.dataset.mobileDrawer
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowMore(false)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      delete document.documentElement.dataset.mobileDrawer
    }
  }, [showMore])

  return (
    <>
      <AnimatePresence>
        {showMore && (
          <>
            <motion.div
              key="mobile-drawer-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="fixed inset-0 z-40 bg-black/30 backdrop-blur-sm md:hidden"
              onClick={() => setShowMore(false)}
            />

            <motion.div
              key="mobile-drawer-sheet"
              initial={{ opacity: 0, y: 18, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 14, scale: 0.97 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="nex-card border-nex-border safe-area-bottom fixed right-2 bottom-20 left-2 z-50 border p-2 shadow-2xl md:hidden"
            >
              <NavLink
                to="/market"
                onClick={() => setShowMore(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-xl px-4 py-3 text-sm transition-colors ${isActive ? 'bg-nex-primary-light text-nex-primary-ink font-medium' : 'text-nex-text hover:bg-nex-hover'}`
                }
              >
                <ShoppingBag className="h-5 w-5" /> {t('nav.market')}
              </NavLink>
              <NavLink
                to="/chat"
                onClick={() => setShowMore(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-xl px-4 py-3 text-sm transition-colors ${isActive ? 'bg-nex-primary-light text-nex-primary-ink font-medium' : 'text-nex-text hover:bg-nex-hover'}`
                }
              >
                <MessageSquare className="h-5 w-5" /> {t('nav.chat')}
              </NavLink>

              <NavLink
                to="/settings"
                onClick={() => setShowMore(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-xl px-4 py-3 text-sm transition-colors ${isActive ? 'bg-nex-primary-light text-nex-primary-ink font-medium' : 'text-nex-text hover:bg-nex-hover'}`
                }
              >
                <Settings className="h-5 w-5" /> {t('nav.settings')}
              </NavLink>
              <div className="border-nex-border my-1 border-t" />
              <button
                onClick={handleSignOut}
                disabled={signingOut}
                className="hover:bg-nex-danger-light text-nex-danger flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm transition-colors disabled:opacity-50"
              >
                <LogOut className="h-5 w-5" /> {signingOut ? t('common.signingOut') : t('common.signOut')}
              </button>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <nav
        className="nex-glass border-nex-border/50 safe-area-bottom fixed inset-x-0 bottom-0 z-40 border-t md:hidden"
        style={{ transform: 'translate3d(0,0,0)', WebkitTransform: 'translate3d(0,0,0)' }}
      >
        <div className="flex items-center justify-around py-1.5">
          {mainTabs.map(({ to, icon: Icon, label }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex flex-col items-center gap-0.5 rounded-lg px-3 py-1.5 transition-colors ${
                  isActive ? 'text-nex-primary-ink' : 'text-nex-muted'
                }`
              }
            >
              <Icon className="h-5 w-5" />
              <span className="text-[10px] font-medium">{label}</span>
            </NavLink>
          ))}
          {hasMess && (
            <button
              onClick={() => setShowMore(!showMore)}
              className={`flex flex-col items-center gap-0.5 rounded-lg px-3 py-1.5 transition-colors ${showMore ? 'text-nex-primary-ink' : 'text-nex-muted'}`}
            >
              {showMore ? <X className="h-5 w-5" /> : <MoreHorizontal className="h-5 w-5" />}
              <span className="text-[10px] font-medium">{t('common.more')}</span>
            </button>
          )}

          {!hasMess && (
            <button
              onClick={handleSignOut}
              disabled={signingOut}
              className="text-nex-muted hover:text-nex-danger flex flex-col items-center gap-0.5 rounded-lg px-3 py-1.5 transition-colors disabled:opacity-50"
            >
              <LogOut className="h-5 w-5" />
              <span className="text-[10px] font-medium">
                {signingOut ? t('common.signingOut') : t('common.signOut')}
              </span>
            </button>
          )}
        </div>
      </nav>
    </>
  )
}
