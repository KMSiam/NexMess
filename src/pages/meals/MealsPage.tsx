import { useEffect, useState, useMemo, useCallback, useReducer, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthStore } from '../../stores/authStore'
import { useMessStore } from '../../stores/messStore'
import { supabase } from '../../lib/supabase'
import { Meal } from '../../types/database'
import { Utensils, ChevronLeft, ChevronRight, Sun, Moon, ShieldCheck, X, Clock } from 'lucide-react'
import SlidingTabs from '../../components/SlidingTabs'
import SelectDropdown from '../../components/SelectDropdown'
import {
  format,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  addMonths,
  subMonths,
  isSameMonth,
  startOfWeek,
  endOfWeek,
} from 'date-fns'
import toast from 'react-hot-toast'
import {
  isMealCutoffPassed,
  mealCutoffLabel,
  mealCutoffCountdown,
  formatCountdownDuration,
  dhakaToday,
  parseCalendarDate,
  formatNumber,
  formatLocalizedDate,
} from '../../lib/utils'
import { usePageTitle } from '../../hooks/usePageTitle'
import { useRealtimeTable } from '../../hooks/useRealtimeTable'
import { sanitizeAppError } from '../../lib/errorHandler'
import { createNotifications } from '../../lib/notifications'

export default function MealsPage() {
  const { t } = useTranslation()
  usePageTitle(t('nav.meals'))
  const { user, profile } = useAuthStore()
  const { currentMess, members } = useMessStore()

  const [meals, setMeals] = useState<Meal[]>([])
  const [currentDate, setCurrentDate] = useState(() => parseCalendarDate(dhakaToday()))
  const [viewMode, setViewMode] = useState<'personal' | 'all'>('personal')
  const fetchMealsReqIdRef = useRef(0)

  // Re-render every minute so lunch/dinner locked state stays current as cutoff times pass
  const [, tick] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    const id = setInterval(tick, 60_000)
    return () => clearInterval(id)
  }, [tick])

  const isManager = members.some(
    (m) => m.user_id === user?.id && m.role === 'manager' && m.status === 'approved'
  )

  const [overrideOpen, setOverrideOpen] = useState(false)
  const [detailDate, setDetailDate] = useState<string | null>(null)
  const [ovUserId, setOvUserId] = useState('')
  const [ovDate, setOvDate] = useState(() => dhakaToday())
  const [ovLunch, setOvLunch] = useState(false)
  const [ovDinner, setOvDinner] = useState(false)
  const [ovGuestLunch, setOvGuestLunch] = useState(0)
  const [ovGuestDinner, setOvGuestDinner] = useState(0)
  const [ovLoadingExisting, setOvLoadingExisting] = useState(false)
  const [ovSaving, setOvSaving] = useState(false)

  const monthStart = startOfMonth(currentDate)
  const monthEnd = endOfMonth(currentDate)
  const calendarStart = startOfWeek(monthStart, { weekStartsOn: 6 }) // Saturday
  const calendarEnd = endOfWeek(monthEnd, { weekStartsOn: 6 })
  const calendarDays = eachDayOfInterval({ start: calendarStart, end: calendarEnd })
  const monthStr = format(currentDate, 'yyyy-MM')
  const todayDhaka = dhakaToday()
  const calendarStartStr = format(calendarStart, 'yyyy-MM-dd')
  const calendarEndStr = format(calendarEnd, 'yyyy-MM-dd')

  const fetchMeals = useCallback(async () => {
    if (!currentMess?.id) return
    if (viewMode === 'personal' && !user?.id) return

    const reqId = ++fetchMealsReqIdRef.current
    let query = supabase
      .from('meals')
      .select('*')
      .eq('mess_id', currentMess.id)
      .gte('date', calendarStartStr)
      .lte('date', calendarEndStr)

    if (viewMode === 'personal' && user?.id) {
      query = query.eq('user_id', user.id)
    }

    const { data, error } = await query
    if (reqId !== fetchMealsReqIdRef.current) return
    if (error) {
      toast.error(sanitizeAppError(error, 'Failed to load meals'))
      return
    }
    if (data) setMeals(data as Meal[])
  }, [currentMess?.id, user?.id, calendarStartStr, calendarEndStr, viewMode])

  useEffect(() => {
    if (!currentMess?.id) {
      fetchMealsReqIdRef.current += 1
      setMeals([])
      return
    }
    void fetchMeals()
    return () => {
      fetchMealsReqIdRef.current += 1
    }
  }, [currentMess?.id, fetchMeals])

  useRealtimeTable(
    currentMess?.id ? { table: 'meals', filter: `mess_id=eq.${currentMess.id}` } : [],
    fetchMeals
  )

  const toggleMeal = async (date: string, type: 'lunch' | 'dinner') => {
    if (!user?.id || !currentMess?.id) return

    const todayDhaka = dhakaToday()
    if (date < todayDhaka) {
      toast.error(t('meals.pastDayError'))
      return
    }

    if (isMealCutoffPassed(date, type)) {
      toast.error(
        t('meals.cutoffTooltip', {
          meal: type === 'lunch' ? t('meals.lunch') : t('meals.dinner'),
          time: mealCutoffLabel(type),
        })
      )
      return
    }

    const existing = meals.find((m) => m.user_id === user.id && m.date === date)
    const currentLunch = existing?.lunch ?? false
    const currentDinner = existing?.dinner ?? false

    const newValue = type === 'lunch' ? !currentLunch : !currentDinner

    setMeals((prev) => {
      const idx = prev.findIndex((m) => m.user_id === user.id && m.date === date)
      const updated = {
        ...(existing || {
          id: 'temp',
          user_id: user.id,
          mess_id: currentMess.id,
          date,
          lunch: false,
          dinner: false,
          guest_lunch: 0,
          guest_dinner: 0,
        }),
        [type]: newValue,
      } as Meal
      if (idx >= 0) {
        const copy = [...prev]
        copy[idx] = updated
        return copy
      }
      return [...prev, updated]
    })

    // Only include the toggled column — DO UPDATE SET touches only it, so the other
    // meal column stays identical (OLD = NEW) and the trigger's lunch_changed / dinner_changed
    // stays false. Including the other column caused false "cut-off has passed" raises when
    // local state was stale vs the DB value.
    const { error } = await supabase.from('meals').upsert(
      {
        user_id: user.id,
        mess_id: currentMess.id,
        date,
        [type]: newValue,
      },
      { onConflict: 'user_id,mess_id,date' }
    )

    if (error) {
      toast.error(sanitizeAppError(error, 'Failed to update meal'))
      fetchMeals() // Revert
    }
  }

  useEffect(() => {
    if (!overrideOpen || !ovUserId || !ovDate || !currentMess?.id) return
    let cancelled = false
    setOvLoadingExisting(true)
    supabase
      .from('meals')
      .select('lunch, dinner, guest_lunch, guest_dinner')
      .eq('user_id', ovUserId)
      .eq('mess_id', currentMess.id)
      .eq('date', ovDate)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return
        setOvLoadingExisting(false)
        if (error) {
          toast.error(sanitizeAppError(error, 'Failed to load existing meal record'))
          return
        }
        setOvLunch(!!data?.lunch)
        setOvDinner(!!data?.dinner)
        setOvGuestLunch(data?.guest_lunch ?? 0)
        setOvGuestDinner(data?.guest_dinner ?? 0)
      })
    return () => {
      cancelled = true
      setOvLoadingExisting(false)
    }
  }, [overrideOpen, ovUserId, ovDate, currentMess?.id])

  useEffect(() => {
    if (!detailDate) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailDate(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [detailDate])

  useEffect(() => {
    if (!overrideOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOverrideOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [overrideOpen])

  const openOverride = (presetUserId?: string, presetDate?: string) => {
    if (!isManager) return
    setOvUserId(presetUserId || members.find((m) => m.status === 'approved')?.user_id || '')
    setOvDate(presetDate || dhakaToday())
    setOvLunch(false)
    setOvDinner(false)
    setOvGuestLunch(0)
    setOvGuestDinner(0)
    setOverrideOpen(true)
  }

  const submitOverride = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!currentMess?.id || !ovUserId || !ovDate) return
    if (ovGuestLunch < 0 || ovGuestDinner < 0) {
      toast.error(t('meals.guestCountNegative'))
      return
    }
    if (ovGuestLunch > 20 || ovGuestDinner > 20) {
      toast.error(t('meals.guestCountLimit'))
      return
    }
    setOvSaving(true)
    const { error } = await supabase.rpc('manager_upsert_meal', {
      p_user_id: ovUserId,
      p_mess_id: currentMess.id,
      p_date: ovDate,
      p_lunch: ovLunch,
      p_dinner: ovDinner,
      p_guest_lunch: ovGuestLunch,
      p_guest_dinner: ovGuestDinner,
    })
    setOvSaving(false)
    if (error) {
      toast.error(sanitizeAppError(error, 'Override failed'))
      return
    }
    toast.success(t('meals.mealUpdated'))
    if (ovUserId !== user?.id) {
      void createNotifications({
        user_id: ovUserId,
        mess_id: currentMess.id,
        type: 'meal_updated',
        title: '🍽️ Meal Record Updated',
        body: `${profile?.username || 'A manager'} updated your meal record for ${ovDate}.`,
        url: '/meals',
        metadata: { date: ovDate },
      })
    }
    setOverrideOpen(false)
    fetchMeals()
  }

  const monthlyStats = useMemo(() => {
    const relevantMeals = meals.filter(
      (m) => m.date.startsWith(monthStr) && (viewMode === 'all' || m.user_id === user?.id)
    )
    const lunchCount = relevantMeals.reduce(
      (acc, m) => acc + (m.lunch ? 1 : 0) + (m.guest_lunch || 0),
      0
    )
    const dinnerCount = relevantMeals.reduce(
      (acc, m) => acc + (m.dinner ? 1 : 0) + (m.guest_dinner || 0),
      0
    )
    return { total: lunchCount + dinnerCount, lunch: lunchCount, dinner: dinnerCount }
  }, [meals, user?.id, monthStr, viewMode])

  const getMealForDate = (date: Date) => {
    const dateStr = format(date, 'yyyy-MM-dd')
    return meals.find((m) => m.user_id === user?.id && m.date === dateStr)
  }

  const getAllMealsForDate = (date: Date) => {
    const dateStr = format(date, 'yyyy-MM-dd')
    return meals.filter((m) => m.date === dateStr)
  }

  if (!currentMess) return null

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Utensils className="text-nex-primary h-6 w-6" />
          <h1 className="text-nex-text text-2xl font-bold">{t('meals.title')}</h1>
        </div>
        <div className="scrollbar-none mt-4 flex w-full flex-row items-center justify-start gap-2 overflow-x-auto pb-1 sm:mt-0 sm:w-auto sm:justify-end sm:pb-0">
          {isManager && (
            <button
              onClick={() => openOverride()}
              className="rounded-btn border-nex-border bg-nex-surface text-nex-text hover:bg-nex-hover flex shrink-0 items-center justify-center gap-1.5 border px-3 py-1.5 text-xs font-medium shadow-sm transition-colors"
              title={t('meals.overrideDesc')}
            >
              <ShieldCheck className="text-nex-primary h-3.5 w-3.5" />
              {t('meals.override')}
            </button>
          )}

          <SlidingTabs
            layoutId="meals-view-tabs"
            size="sm"
            tabs={[
              { key: 'personal', label: t('meals.myMeals') },
              { key: 'all', label: t('meals.allMembers') },
            ]}
            activeTab={viewMode}
            onChange={setViewMode}
            className="shadow-sm"
          />
        </div>
      </div>

      <div className="nex-card p-5">
        <div className="mb-4 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setCurrentDate(subMonths(currentDate, 1))}
            aria-label="Previous month"
            className="rounded-btn hover:bg-nex-hover text-nex-muted p-2 transition-colors"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <h2 className="text-nex-text text-lg font-semibold">
            {formatLocalizedDate(currentDate, 'MMMM yyyy')}
          </h2>
          <button
            type="button"
            onClick={() => setCurrentDate(addMonths(currentDate, 1))}
            aria-label="Next month"
            className="rounded-btn hover:bg-nex-hover text-nex-muted p-2 transition-colors"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-5 grid grid-cols-3 gap-2.5 sm:gap-3">
          <div className="bg-nex-primary-light rounded-xl p-3 text-center">
            <p className="text-nex-primary-ink text-2xl font-bold tabular-nums">{formatNumber(monthlyStats.total)}</p>
            <p className="text-nex-primary-ink/85 text-[11px] font-medium tracking-wider uppercase sm:text-xs">
              {t('meals.totalMeals')}
            </p>
          </div>
          <div className="bg-nex-warning-light rounded-xl p-3 text-center">
            <p className="text-nex-warning text-2xl font-bold tabular-nums">{formatNumber(monthlyStats.lunch)}</p>
            <p className="text-nex-warning/90 text-[11px] font-medium tracking-wider uppercase sm:text-xs">
              {t('meals.lunch')}
            </p>
          </div>
          <div className="bg-nex-secondary-light rounded-xl p-3 text-center">
            <p className="text-nex-secondary text-2xl font-bold tabular-nums">{formatNumber(monthlyStats.dinner)}</p>
            <p className="text-nex-secondary/90 text-[11px] font-medium tracking-wider uppercase sm:text-xs">
              {t('meals.dinner')}
            </p>
          </div>
        </div>

        <div className="overflow-x-hidden">
          <div className="grid w-full grid-cols-7 gap-1 sm:gap-1.5">
            {[
              t('days.sat'),
              t('days.sun'),
              t('days.mon'),
              t('days.tue'),
              t('days.wed'),
              t('days.thu'),
              t('days.fri'),
            ].map((d) => (
              <div
                key={d}
                className="text-nex-muted py-1.5 text-center text-[11px] font-semibold tracking-wider uppercase sm:py-2 sm:text-xs"
              >
                {d}
              </div>
            ))}

            {calendarDays.map((day) => {
              const dateStr = format(day, 'yyyy-MM-dd')
              const meal = getMealForDate(day)
              const allMeals = viewMode === 'all' ? getAllMealsForDate(day) : []
              const inMonth = isSameMonth(day, currentDate)
              const today = dateStr === todayDhaka
              const isPastDate = dateStr < todayDhaka

              const dayClickable = viewMode === 'all' && inMonth
              const lunchLocked = isPastDate || isMealCutoffPassed(dateStr, 'lunch')
              const dinnerLocked = isPastDate || isMealCutoffPassed(dateStr, 'dinner')
              const lunchTitle = isPastDate
                ? t('meals.pastDayTooltip')
                : isMealCutoffPassed(dateStr, 'lunch')
                  ? t('meals.cutoffTooltip', {
                      meal: t('meals.lunch'),
                      time: mealCutoffLabel('lunch'),
                    })
                  : t('meals.toggleLunch')
              const dinnerTitle = isPastDate
                ? t('meals.pastDayTooltip')
                : isMealCutoffPassed(dateStr, 'dinner')
                  ? t('meals.cutoffTooltip', {
                      meal: t('meals.dinner'),
                      time: mealCutoffLabel('dinner'),
                    })
                  : t('meals.toggleDinner')
              const lunchTotal =
                viewMode === 'all'
                  ? allMeals.reduce((s, m) => s + (m.lunch ? 1 : 0) + (m.guest_lunch || 0), 0)
                  : 0
              const dinnerTotal =
                viewMode === 'all'
                  ? allMeals.reduce((s, m) => s + (m.dinner ? 1 : 0) + (m.guest_dinner || 0), 0)
                  : 0

              return (
                <div
                  key={dateStr}
                  onClick={dayClickable ? () => setDetailDate(dateStr) : undefined}
                  role={dayClickable ? 'button' : undefined}
                  tabIndex={dayClickable ? 0 : undefined}
                  onKeyDown={
                    dayClickable
                      ? (e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            setDetailDate(dateStr)
                          }
                        }
                      : undefined
                  }
                  className={`relative min-h-[68px] min-w-0 rounded-xl border p-1 transition-colors sm:min-h-[72px] sm:p-1.5 ${
                    today
                      ? 'border-nex-primary bg-nex-primary-light'
                      : inMonth
                        ? 'border-nex-border bg-nex-surface'
                        : 'bg-nex-elevated/40 border-transparent'
                  } ${dayClickable ? 'hover:border-nex-primary cursor-pointer' : ''}`}
                >
                  <p
                    className={`mb-1 text-center text-xs font-medium ${
                      today ? 'text-nex-primary-ink font-bold' : inMonth ? 'text-nex-text' : 'text-nex-muted/65'
                    }`}
                  >
                    {formatLocalizedDate(day, 'd')}
                  </p>

                  {inMonth && viewMode === 'personal' && (
                    <div className="flex flex-col gap-0.5">
                      <button
                        onClick={() => toggleMeal(dateStr, 'lunch')}
                        disabled={lunchLocked}
                        className={`flex w-full items-center justify-center gap-0.5 rounded px-0.5 py-1 text-[10px] font-medium transition-colors sm:px-1 ${
                          meal?.lunch || (meal?.guest_lunch || 0) > 0
                            ? 'bg-nex-warning-light text-nex-warning'
                            : 'bg-nex-elevated text-nex-muted hover:bg-nex-hover'
                        } ${lunchLocked ? 'cursor-not-allowed opacity-70' : ''}`}
                        title={lunchTitle}
                      >
                        <Sun className="h-2.5 w-2.5 shrink-0" /> {t('meals.lunchBadge')}{' '}
                        {(meal?.guest_lunch || 0) > 0 && `+${formatNumber(meal?.guest_lunch || 0)}`}
                      </button>
                      <button
                        onClick={() => toggleMeal(dateStr, 'dinner')}
                        disabled={dinnerLocked}
                        className={`flex w-full items-center justify-center gap-0.5 rounded px-0.5 py-1 text-[10px] font-medium transition-colors sm:px-1 ${
                          meal?.dinner || (meal?.guest_dinner || 0) > 0
                            ? 'bg-nex-secondary-light text-nex-secondary'
                            : 'bg-nex-elevated text-nex-muted hover:bg-nex-hover'
                        } ${dinnerLocked ? 'cursor-not-allowed opacity-70' : ''}`}
                        title={dinnerTitle}
                      >
                        <Moon className="h-2.5 w-2.5 shrink-0" /> {t('meals.dinnerBadge')}{' '}
                        {(meal?.guest_dinner || 0) > 0 && `+${formatNumber(meal?.guest_dinner || 0)}`}
                      </button>
                    </div>
                  )}

                  {inMonth && viewMode === 'all' && (lunchTotal > 0 || dinnerTotal > 0) && (
                    <div className="mt-1 flex flex-col items-center gap-0.5">
                      {lunchTotal > 0 && (
                        <div className="bg-nex-warning-light text-nex-warning flex w-full items-center justify-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-bold">
                          <span>{t('meals.lunchBadge')}:</span>
                          <span>{formatNumber(lunchTotal)}</span>
                        </div>
                      )}
                      {dinnerTotal > 0 && (
                        <div className="bg-nex-secondary-light text-nex-secondary flex w-full items-center justify-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-bold">
                          <span>{t('meals.dinnerBadge')}:</span>
                          <span>{formatNumber(dinnerTotal)}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {/* Legend & Cutoff Info Bar */}
        <div className="border-nex-border mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-[11px] text-nex-muted">
          <div className="flex flex-wrap items-center gap-3">
            {(['lunch', 'dinner'] as const).map((mealType) => {
              const countdown = mealCutoffCountdown(dhakaToday(), mealType)
              return (
                <span key={mealType} className="inline-flex items-center gap-1.5">
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${
                      mealType === 'lunch' ? 'bg-amber-500' : 'bg-nex-secondary'
                    }`}
                  />
                  <span>
                    {t(`meals.${mealType}`)}: {mealCutoffLabel(mealType)}
                  </span>
                  {countdown.status === 'open' && (
                    <span
                      className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                        countdown.isUrgent
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                          : 'bg-nex-elevated text-nex-muted'
                      }`}
                    >
                      <Clock className="h-2.5 w-2.5" />
                      {t('meals.locksIn', {
                        time: formatCountdownDuration(countdown.hoursLeft, countdown.minutesLeft),
                      })}
                    </span>
                  )}
                </span>
              )
            })}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span>{t('meals.legendGuest')}</span>
          </div>
        </div>
      </div>

      {/* Day Member Breakdown Modal (All Members View) */}
      {detailDate && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setDetailDate(null)}
        >
          <div
            className="nex-card animate-slide-up max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-b-none p-5 sm:rounded-b-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-nex-text text-base font-semibold">{t('meals.monthlyLog')}</h3>
                <p className="text-nex-muted text-xs">{formatLocalizedDate(detailDate, 'EEEE, MMM d, yyyy')}</p>
              </div>
              <button
                type="button"
                onClick={() => setDetailDate(null)}
                className="text-nex-muted hover:text-nex-text rounded-lg p-1"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="divide-nex-border max-h-[55vh] divide-y overflow-y-auto">
              {members
                .filter(
                  (m) =>
                    m.status === 'approved' ||
                    meals.some((r) => r.user_id === m.user_id && r.date === detailDate)
                )
                .map((m) => {
                  const row = meals.find((r) => r.user_id === m.user_id && r.date === detailDate)
                  const p = m.profiles as { username?: string } | null
                  return (
                    <div key={m.user_id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                      <span className="text-nex-text flex items-center gap-1.5 truncate font-medium">
                        <span className="truncate">{p?.username || t('common.member')}</span>
                        {m.user_id === user?.id ? ` ${t('meals.you')}` : ''}
                        {m.status === 'left' && (
                          <span className="bg-nex-danger-light text-nex-danger shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider uppercase">
                            {t('finance.summaryTable.leftBadge')}
                          </span>
                        )}
                      </span>
                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className={`rounded px-2 py-0.5 font-medium ${
                            row?.lunch || (row?.guest_lunch || 0) > 0
                              ? 'bg-nex-warning-light text-nex-warning'
                              : 'bg-nex-elevated text-nex-muted'
                          }`}
                        >
                          {t('meals.lunchBadge')}: {row?.lunch ? formatNumber(1) : formatNumber(0)}
                          {(row?.guest_lunch || 0) > 0 ? `+${formatNumber(row?.guest_lunch || 0)}` : ''}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 font-medium ${
                            row?.dinner || (row?.guest_dinner || 0) > 0
                              ? 'bg-nex-secondary-light text-nex-secondary'
                              : 'bg-nex-elevated text-nex-muted'
                          }`}
                        >
                          {t('meals.dinnerBadge')}: {row?.dinner ? formatNumber(1) : formatNumber(0)}
                          {(row?.guest_dinner || 0) > 0 ? `+${formatNumber(row?.guest_dinner || 0)}` : ''}
                        </span>
                        {isManager && m.status === 'approved' && (
                          <button
                            type="button"
                            onClick={() => {
                              const targetD = detailDate
                              setDetailDate(null)
                              openOverride(m.user_id, targetD)
                            }}
                            className="text-nex-primary-ink hover:underline font-semibold"
                          >
                            {t('common.edit')}
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
            </div>
          </div>
        </div>
      )}

      {overrideOpen && isManager && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setOverrideOpen(false)}
        >
          <form
            onSubmit={submitOverride}
            onClick={(e) => e.stopPropagation()}
            className="nex-card max-h-[90dvh] w-full max-w-md space-y-4 overflow-y-auto p-5"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="text-nex-primary h-5 w-5" />
                <h3 className="text-nex-text text-lg font-semibold">{t('meals.override')}</h3>
              </div>
              <button
                type="button"
                onClick={() => setOverrideOpen(false)}
                aria-label={t('common.close')}
                className="hover:bg-nex-hover text-nex-muted rounded p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-nex-muted text-xs">
              {t('meals.overrideDesc')}
            </p>

            <div>
              <label
                htmlFor="override-member-select"
                className="text-nex-text mb-1 block text-xs font-medium"
              >
                {t('common.member')}
              </label>
              <SelectDropdown
                id="override-member-select"
                value={ovUserId}
                onChange={setOvUserId}
                placeholder={t('finance.depositModal.selectMember')}
                required
                options={members
                  .filter((m) => m.status === 'approved')
                  .map((m) => ({
                    value: m.user_id,
                    label: `${m.profiles?.username || m.user_id.slice(0, 8)}${
                      m.user_id === user?.id ? ` ${t('meals.you')}` : ''
                    }`,
                  }))}
              />
            </div>

            <div>
              <label className="text-nex-text mb-1 block text-xs font-medium">{t('common.date')}</label>
              <input
                type="date"
                value={ovDate}
                onChange={(e) => setOvDate(e.target.value)}
                className="nex-input w-full"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="rounded-btn border-nex-border bg-nex-surface flex cursor-pointer items-center gap-2 border p-3">
                <input
                  type="checkbox"
                  checked={ovLunch}
                  onChange={(e) => setOvLunch(e.target.checked)}
                />
                <Sun className="h-4 w-4 text-amber-500" />
                <span className="text-nex-text text-sm">{t('dashboard.lunch')}</span>
              </label>
              <label className="rounded-btn border-nex-border bg-nex-surface flex cursor-pointer items-center gap-2 border p-3">
                <input
                  type="checkbox"
                  checked={ovDinner}
                  onChange={(e) => setOvDinner(e.target.checked)}
                />
                <Moon className="text-nex-secondary h-4 w-4" />
                <span className="text-nex-text text-sm">{t('dashboard.dinner')}</span>
              </label>
              <div>
                <label className="text-nex-muted mb-1 block text-xs font-medium">
                  {t('dashboard.guests')} ({t('dashboard.lunch')})
                </label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={ovGuestLunch}
                  onChange={(e) => setOvGuestLunch(Math.max(0, parseInt(e.target.value) || 0))}
                  className="nex-input w-full"
                />
              </div>
              <div>
                <label className="text-nex-muted mb-1 block text-xs font-medium">
                  {t('dashboard.guests')} ({t('dashboard.dinner')})
                </label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={ovGuestDinner}
                  onChange={(e) => setOvGuestDinner(Math.max(0, parseInt(e.target.value) || 0))}
                  className="nex-input w-full"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOverrideOpen(false)}
                className="rounded-btn border-nex-border bg-nex-surface text-nex-text hover:bg-nex-hover flex-1 border px-4 py-2 text-sm font-medium"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={ovSaving || ovLoadingExisting || !ovUserId}
                className="nex-btn-primary flex-1 text-sm disabled:opacity-50"
              >
                {ovSaving ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
