export interface MessMemberInfo {
  user_id: string
  username: string
  role: string
  status: string
}

export interface MealRow {
  user_id: string
  date?: string
  lunch: boolean | null
  dinner: boolean | null
  guest_lunch: number | null
  guest_dinner: number | null
}

export interface ExpenseRow {
  amount: number | null
  category?: string | null
  description?: string | null
  date: string
  expense_type?: string | null
}

export interface DepositRow {
  user_id: string
  amount: number | null
  verified: boolean | null
  date?: string
}

export interface FixedCostRow {
  category?: string | null
  label?: string | null
  amount: number | null
  is_paid?: boolean | null
}

export interface RoutineRow {
  day_of_week: number
  lunch: string | null
  dinner: string | null
}

export interface MonthlyReportSummaryRow {
  month: string
  summary?: {
    totalExpenses?: number
    totalDeposits?: number
    totalFixed?: number
    totalMeals?: number
    mealRate?: number
    balances?: Array<{
      user_id?: string
      username?: string
      personal_meals?: number
      individual_cost?: number
      total_deposits?: number
    }>
  } | null
}

const DAY_NAMES = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']

const MONTH_PATTERNS: Array<{ month: number; pattern: RegExp }> = [
  { month: 1, pattern: /\b(january|jan)\b|জানুয়ারি|জানুয়ারি/i },
  { month: 2, pattern: /\b(february|feb)\b|ফেব্রুয়ারি|ফেব্রুয়ারি/i },
  { month: 3, pattern: /\b(march|mar)\b|মার্চ/i },
  { month: 4, pattern: /\b(april|apr)\b|এপ্রিল/i },
  {
    month: 5,
    pattern:
      /\b(?:in|for|of|from|during|last|month)\s+may\b|\bmay\s+(?:month|mase|mas|mash|20\d{2}|meal|meals|report|bill|expense|deposit)\b|মে\s*মাস/i,
  },
  { month: 6, pattern: /\b(june|jun)\b|জুন/i },
  { month: 7, pattern: /\b(july|jul)\b|জুলাই/i },
  { month: 8, pattern: /\b(august|aug)\b|আগস্ট|অগাস্ট/i },
  { month: 9, pattern: /\b(september|sept|sep)\b|সেপ্টেম্বর/i },
  { month: 10, pattern: /\b(october|oct)\b|অক্টোবর/i },
  { month: 11, pattern: /\b(november|nov)\b|নভেম্বর/i },
  { month: 12, pattern: /\b(december|dec)\b|ডিসেম্বর/i },
]

/**
 * Formats a YYYY-MM-DD date string into a readable label (e.g., "Monday, Nov 30, 2026").
 */
export function formatReadableDate(dateStr: string): string {
  const parts = dateStr.split('-').map(Number)
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return dateStr

  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt)
}

/**
 * Returns exact YYYY-MM-01 and YYYY-MM-lastDay bounds for a YYYY-MM month.
 */
export function getMonthBounds(monthStr: string): { monthStart: string; monthEnd: string } {
  const [yr, mo] = monthStr.split('-').map(Number)
  const lastDay = new Date(Date.UTC(yr, mo, 0)).getUTCDate()
  return {
    monthStart: `${monthStr}-01`,
    monthEnd: `${monthStr}-${String(lastDay).padStart(2, '0')}`,
  }
}

function shiftMonth(monthStr: string, deltaMonths: number): string {
  const [yr, mo] = monthStr.split('-').map(Number)
  const dt = new Date(Date.UTC(yr, mo - 1 + deltaMonths, 1))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
}

/**
 * Detects historical YYYY-MM months mentioned in a chat prompt or recent turns.
 * Excludes the current month (already included in the live monthly snapshot).
 */
export function detectRequestedMonths(text: string, targetDate: string): string[] {
  const currentMonth = targetDate.slice(0, 7)
  const [curYear, curMonthNum] = currentMonth.split('-').map(Number)
  const found = new Set<string>()

  // 1. Explicit YYYY-MM references
  const explicitMatches = text.match(/\b20\d{2}-(?:0[1-9]|1[0-2])\b/g) || []
  for (const m of explicitMatches) {
    if (m !== currentMonth) found.add(m)
  }

  // 2. Relative "last month" / "গত মাস" / "ager mas"
  if (/\b(last month|previous month|prev month|ager mas|ager mash)\b|গত\s*মাস/i.test(text)) {
    found.add(shiftMonth(currentMonth, -1))
  }

  // 3. Explicit month names (resolved relative to targetDate, supporting optional 4-digit year nearby)
  for (const entry of MONTH_PATTERNS) {
    const match = entry.pattern.exec(text)
    if (!match) continue

    const surrounding = text.slice(
      Math.max(0, match.index - 12),
      Math.min(text.length, match.index + match[0].length + 12)
    )
    const yearMatch = surrounding.match(/\b(20\d{2})\b/)
    const resolvedYear = yearMatch
      ? Number(yearMatch[1])
      : entry.month <= curMonthNum
        ? curYear
        : curYear - 1

    const ym = `${resolvedYear}-${String(entry.month).padStart(2, '0')}`
    if (ym !== currentMonth) {
      found.add(ym)
    }
  }

  return Array.from(found).slice(0, 2)
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/**
 * Compiles a concise, member-accurate monthly summary matching calculate_member_balance().
 */
export function compileMonthSnapshotText(params: {
  month: string
  members: MessMemberInfo[]
  meals: MealRow[]
  expenses: ExpenseRow[]
  deposits: DepositRow[]
  fixedCosts: FixedCostRow[]
  askingUserId?: string | null
  includeFixedItems?: boolean
}): string {
  const {
    month,
    members,
    meals,
    expenses,
    deposits,
    fixedCosts,
    askingUserId,
    includeFixedItems = false,
  } = params

  const nameMap = new Map<string, { username: string; role: string }>()
  for (const m of members) {
    nameMap.set(m.user_id, { username: m.username || 'Member', role: m.role || 'member' })
  }

  const mealAgg = new Map<string, { lunch: number; dinner: number; guest: number; total: number }>()
  let totalMeals = 0

  for (const row of meals) {
    const l = row.lunch ? 1 : 0
    const d = row.dinner ? 1 : 0
    const g = (row.guest_lunch || 0) + (row.guest_dinner || 0)
    const rowTotal = l + d + g
    totalMeals += rowTotal

    const prev = mealAgg.get(row.user_id) || { lunch: 0, dinner: 0, guest: 0, total: 0 }
    prev.lunch += l
    prev.dinner += d
    prev.guest += g
    prev.total += rowTotal
    mealAgg.set(row.user_id, prev)

    if (!nameMap.has(row.user_id)) {
      nameMap.set(row.user_id, { username: 'Former Member', role: 'member' })
    }
  }

  let totalBazaar = 0
  let totalOtherExpense = 0
  for (const e of expenses) {
    const amt = e.amount || 0
    if (!e.expense_type || e.expense_type === 'bazaar') {
      totalBazaar += amt
    } else {
      totalOtherExpense += amt
    }
  }

  const verifiedDepositAgg = new Map<string, number>()
  const pendingDepositAgg = new Map<string, number>()
  let totalVerifiedDeposits = 0
  let totalPendingDeposits = 0

  for (const d of deposits) {
    const amt = d.amount || 0
    if (d.verified) {
      totalVerifiedDeposits += amt
      verifiedDepositAgg.set(d.user_id, (verifiedDepositAgg.get(d.user_id) || 0) + amt)
    } else {
      totalPendingDeposits += amt
      pendingDepositAgg.set(d.user_id, (pendingDepositAgg.get(d.user_id) || 0) + amt)
    }
    if (!nameMap.has(d.user_id)) {
      nameMap.set(d.user_id, { username: 'Former Member', role: 'member' })
    }
  }

  const totalFixed = fixedCosts.reduce((sum, fc) => sum + (fc.amount || 0), 0)
  const memberIds = Array.from(nameMap.keys())
  const activeCount = members.filter((m) => m.status === 'approved').length || memberIds.length
  const divisor = activeCount > 0 ? activeCount : 1
  const mealRate = totalMeals > 0 ? totalBazaar / totalMeals : 0
  const perPersonFixed = totalFixed / divisor

  const sortedIds = [...memberIds].sort((a, b) => {
    if (a === askingUserId) return -1
    if (b === askingUserId) return 1
    return (nameMap.get(a)?.username || '').localeCompare(nameMap.get(b)?.username || '')
  })

  const memberLines = sortedIds.map((uid) => {
    const info = nameMap.get(uid)!
    const m = mealAgg.get(uid) || { lunch: 0, dinner: 0, guest: 0, total: 0 }
    const dep = round2(verifiedDepositAgg.get(uid) || 0)
    const pendingDep = round2(pendingDepositAgg.get(uid) || 0)
    const mealCost = round2(m.total * mealRate)
    const balance = round2(dep - (mealCost + round2(perPersonFixed)))
    const youTag = uid === askingUserId ? ' [YOU]' : ''
    const pendingTag = pendingDep > 0 ? ` (pending: ${pendingDep})` : ''
    const balSign = balance >= 0 ? `+${balance}` : `${balance}`

    return `- ${info.username}${youTag} (${info.role}): Meals=${m.total} (${m.lunch}L+${m.dinner}D+${m.guest}G) | MealCost=${mealCost} | FixedShare=${round2(perPersonFixed)} | Deposited=${dep}${pendingTag} | NetBalance=${balSign}`
  })

  const lines: string[] = [
    `Month ${month}: TotalMeals=${totalMeals} | BazaarSpend=${round2(totalBazaar)}${totalOtherExpense > 0 ? ` | OtherSpend=${round2(totalOtherExpense)}` : ''} | MealRate=${round2(mealRate)} | FixedCosts=${round2(totalFixed)} | VerifiedDeposits=${round2(totalVerifiedDeposits)}${totalPendingDeposits > 0 ? ` | PendingDeposits=${round2(totalPendingDeposits)}` : ''}`,
  ]

  if (includeFixedItems && fixedCosts.length > 0) {
    const fixedSummary = fixedCosts
      .map(
        (fc) =>
          `${fc.label || fc.category || 'Fixed'}=${round2(fc.amount || 0)} (${fc.is_paid ? 'paid' : 'unpaid'})`
      )
      .join(', ')
    lines.push(`Fixed Cost Items: ${fixedSummary}`)
  }

  if (memberLines.length > 0) {
    lines.push(...memberLines)
  } else {
    lines.push('- No meal or finance records found for this month.')
  }

  return lines.join('\n')
}

export function formatWeeklyRoutineText(routines: RoutineRow[]): string {
  if (!routines || routines.length === 0) return 'No weekly routine configured.'
  const byDay = new Map<number, RoutineRow>()
  for (const r of routines) {
    byDay.set(r.day_of_week, r)
  }

  return DAY_NAMES.map((dayName, idx) => {
    const r = byDay.get(idx)
    if (!r || (!r.lunch && !r.dinner)) return `- ${dayName}: Not set`
    return `- ${dayName}: Lunch=${r.lunch || 'TBD'} | Dinner=${r.dinner || 'TBD'}`
  }).join('\n')
}

export function formatArchivedReportSummary(
  report: MonthlyReportSummaryRow,
  askingUserId?: string | null
): string {
  const s = report.summary
  if (!s) return `- ${report.month}: Archived report present`

  const base = `- ${report.month}: Meals=${s.totalMeals ?? 0} | MealRate=${round2(s.mealRate ?? 0)} | Bazaar=${round2(s.totalExpenses ?? 0)} | Fixed=${round2(s.totalFixed ?? 0)} | Deposits=${round2(s.totalDeposits ?? 0)}`
  const myRow = askingUserId ? s.balances?.find((b) => b.user_id === askingUserId) : undefined
  if (!myRow) return base

  return `${base} | YourMeals=${myRow.personal_meals ?? 0}, YourMealCost=${round2(myRow.individual_cost ?? 0)}, YourDeposits=${round2(myRow.total_deposits ?? 0)}`
}
