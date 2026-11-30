// Supabase Edge Function — AI Market Assistant with Free Exa/Tavily Live Search + Gemini/OpenRouter Fallback
// Deploy: supabase functions deploy market-assistant
// Secrets supported:
//   GEMINI_API_KEY (primary Google AI Studio Gemini API key)
//   GEMINI_FALLBACK_API_KEY / GEMINI_API_KEYS (optional backup Gemini keys)
//   OPENROUTER_API_KEY (backup OpenRouter API key when Gemini limit/credits finish)
//   EXA_API_KEY (primary free live web search key)
//   TAVILY_API_KEY (optional backup live web search key)

import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  AiRoutingError,
  buildAiRouteConfigFromEnv,
  generateWithFallback,
  type ChatMessageTurn,
} from './aiRouter.ts'
import {
  buildSearchConfigFromEnv,
  needsMarketSearch,
  searchMarketPrices,
  type SearchCacheStore,
} from './marketSearch.ts'
import {
  compileMonthSnapshotText,
  detectRequestedMonths,
  formatArchivedReportSummary,
  formatReadableDate,
  formatWeeklyRoutineText,
  getMonthBounds,
  type DepositRow,
  type ExpenseRow,
  type FixedCostRow,
  type MealRow,
  type MessMemberInfo,
  type MonthlyReportSummaryRow,
  type RoutineRow,
} from './messContext.ts'

const ALLOWED_ORIGINS = new Set([
  'https://www.nexmess.shop',
  'https://nexmess.shop',
  'http://localhost:5173',
  'http://localhost:4173',
])

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  const customOrigin = Deno.env.get('ALLOWED_ORIGIN')
  const allowOrigin =
    origin && (ALLOWED_ORIGINS.has(origin) || (customOrigin && origin === customOrigin))
      ? origin
      : 'https://www.nexmess.shop'
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    Vary: 'Origin',
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/

interface ChatHistoryItem {
  text: string
  is_ai: boolean
}

interface RequestBody {
  mess_id: string
  message?: string
  action?: 'chat' | 'generate_daily_update'
  date_str?: string // YYYY-MM-DD local date from client
  history?: ChatHistoryItem[]
}

// ─── In-Memory Sliding Window Rate Limiter ───
const RATE_LIMIT_WINDOW_MS = 3 * 60 * 1000 // 3 minutes
const MAX_REQUESTS_PER_WINDOW = 20 // 20 requests per window
const rateLimitMap = new Map<string, { count: number; windowStart: number }>()

function checkEdgeRateLimit(identifier: string): boolean {
  const now = Date.now()
  const record = rateLimitMap.get(identifier)

  if (!record || now - record.windowStart > RATE_LIMIT_WINDOW_MS) {
    rateLimitMap.set(identifier, { count: 1, windowStart: now })
    return true
  }

  if (record.count >= MAX_REQUESTS_PER_WINDOW) {
    return false
  }

  record.count += 1
  return true
}

Deno.serve(async (req) => {
  const CORS = getCorsHeaders(req)
  // CORS Preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS })
  }

  try {
    const routeConfig = buildAiRouteConfigFromEnv((name) => Deno.env.get(name))
    if (routeConfig.geminiKeys.length === 0 && routeConfig.openRouterKeys.length === 0) {
      console.error('[market-assistant] Missing GEMINI_API_KEY and OPENROUTER_API_KEY secrets')
      return new Response(JSON.stringify({ error: 'AI service is temporarily unavailable.' }), {
        status: 503,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
        status: 401,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    // Initialize Supabase Client with caller auth JWT
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

    // Detect if caller is using the service role key (e.g. morning-reminder cron) using constant-time check
    const token = authHeader.replace(/^Bearer\s+/i, '')
    const isServiceRole = timingSafeEqual(token, serviceRoleKey)

    let user: { id: string } | null = null

    if (!isServiceRole) {
      // Standard user auth flow
      const userClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
      })

      // Verify user JWT and retrieve profile
      const {
        data: { user: authUser },
        error: authError,
      } = await userClient.auth.getUser()
      if (authError || !authUser) {
        return new Response(JSON.stringify({ error: 'Unauthorized user token' }), {
          status: 401,
          headers: { ...CORS, 'Content-Type': 'application/json' },
        })
      }
      user = authUser

      // Apply Rate Limiting per user
      if (!checkEdgeRateLimit(user.id)) {
        return new Response(
          JSON.stringify({ error: 'Too many requests. Please wait a moment before sending more messages.' }),
          {
            status: 429,
            headers: { ...CORS, 'Content-Type': 'application/json', 'Retry-After': '180' },
          }
        )
      }
    }

    // Parse & Validate Request Body
    let body: RequestBody
    try {
      body = await req.json()
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid JSON payload' }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    const { mess_id, message, action = 'chat', date_str, history = [] } = body
    if (!mess_id || typeof mess_id !== 'string' || !UUID_REGEX.test(mess_id)) {
      return new Response(JSON.stringify({ error: 'A valid mess_id UUID is required' }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    if (action !== 'chat' && action !== 'generate_daily_update') {
      return new Response(JSON.stringify({ error: 'Invalid action parameter' }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    if (date_str !== undefined && (typeof date_str !== 'string' || !DATE_REGEX.test(date_str))) {
      return new Response(JSON.stringify({ error: 'Invalid date_str format (expected YYYY-MM-DD)' }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    if (action === 'chat' && (!message || typeof message !== 'string' || !message.trim())) {
      return new Response(JSON.stringify({ error: 'Message is required for chat action' }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    if (message && (typeof message !== 'string' || message.length > 4000)) {
      return new Response(JSON.stringify({ error: 'Message cannot exceed 4000 characters' }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    // Create Service Role client to bypass RLS and fetch context securely
    const serviceSupabase = createClient(supabaseUrl, serviceRoleKey)

    // Verify the user is an approved member of this mess for ALL user-triggered actions
    if (!isServiceRole) {
      const { data: membership, error: memberError } = await serviceSupabase
        .from('mess_members')
        .select('role')
        .eq('mess_id', mess_id)
        .eq('user_id', user!.id)
        .eq('status', 'approved')
        .single()

      if (memberError || !membership) {
        return new Response(
          JSON.stringify({ error: 'User is not an approved member of this mess' }),
          {
            status: 403,
            headers: { ...CORS, 'Content-Type': 'application/json' },
          }
        )
      }
    }

    // Fetch Mess Location & Info
    const { data: mess, error: messErr } = await serviceSupabase
      .from('messes')
      .select('name, location, rules_and_info, max_members')
      .eq('id', mess_id)
      .single()

    if (messErr || !mess) {
      return new Response(JSON.stringify({ error: 'Mess not found' }), {
        status: 404,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    // Handle Empty Location Guard
    const location = mess.location?.trim() || ''
    if (!location) {
      const warningText = `Hello! I noticed that the **Mess Location** is not set yet. 
Please ask your Mess Manager to configure the location in **Settings > Mess Details** so I can retrieve live local grocery prices and give tailored market reports for your area.`

      // Save empty location warning message to chat table for daily updates
      if (action === 'generate_daily_update') {
        await serviceSupabase.from('market_chat_messages').insert({
          mess_id,
          text: warningText,
          is_ai: true,
          is_daily_update: true,
        })
      }

      return new Response(JSON.stringify({ text: warningText }), {
        status: 200,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    // Fetch context data (Meals count, expenses context, schedules)
    // Default to BST (UTC+6) if no date_str is provided by client
    let fallbackDateStr = date_str
    if (!fallbackDateStr) {
      const now = new Date()
      const bstOffset = 6 * 60 * 60 * 1000
      const bstDate = new Date(now.getTime() + bstOffset)
      fallbackDateStr = bstDate.toISOString().split('T')[0]
    }
    const targetDate = fallbackDateStr
    const readableDate = formatReadableDate(targetDate)
    const currentMonth = targetDate.substring(0, 7)
    const { monthStart, monthEnd } = getMonthBounds(currentMonth)

    const [yr, mo, dy] = targetDate.split('-').map(Number)
    const utcDate = new Date(Date.UTC(yr, mo - 1, dy))
    const mappedDow = (utcDate.getUTCDay() + 1) % 7 // JS: 0=Sun -> 0=Sat, 1=Sun...

    // Fetch Today's Meals + Current Month Snapshot + Weekly Routine + Schedules
    const [
      { data: monthMealsData },
      { data: monthExpensesData },
      { data: routinesData },
      { data: schedulesData },
      { data: membersData },
      { data: monthDepositsData },
      { data: monthFixedData },
      { data: noticesData },
      { data: emergencyContactsData },
      { data: archivedReportsData },
    ] = await Promise.all([
      serviceSupabase
        .from('meals')
        .select('user_id, date, lunch, dinner, guest_lunch, guest_dinner')
        .eq('mess_id', mess_id)
        .gte('date', monthStart)
        .lte('date', monthEnd),
      serviceSupabase
        .from('expenses')
        .select('amount, category, description, date, expense_type')
        .eq('mess_id', mess_id)
        .gte('date', monthStart)
        .lte('date', monthEnd)
        .order('date', { ascending: false }),
      serviceSupabase
        .from('meal_routines')
        .select('day_of_week, lunch, dinner')
        .eq('mess_id', mess_id),
      serviceSupabase
        .from('market_schedules')
        .select('assigned_date, profiles(username)')
        .eq('mess_id', mess_id)
        .gte('assigned_date', targetDate)
        .order('assigned_date', { ascending: true })
        .limit(10),
      action === 'chat'
        ? serviceSupabase
            .from('mess_members')
            .select('user_id, role, status, profiles(username)')
            .eq('mess_id', mess_id)
            .in('status', ['approved', 'left'])
        : serviceSupabase
            .from('mess_members')
            .select('user_id, role, status')
            .eq('mess_id', mess_id)
            .eq('status', 'approved'),
      action === 'chat'
        ? serviceSupabase
            .from('deposits')
            .select('user_id, amount, verified, date')
            .eq('mess_id', mess_id)
            .gte('date', monthStart)
            .lte('date', monthEnd)
        : Promise.resolve({ data: [] }),
      action === 'chat'
        ? serviceSupabase
            .from('fixed_costs')
            .select('category, label, amount, is_paid')
            .eq('mess_id', mess_id)
            .eq('month', currentMonth)
        : Promise.resolve({ data: [] }),
      action === 'chat'
        ? serviceSupabase
            .from('notices')
            .select('message, created_at')
            .eq('mess_id', mess_id)
            .eq('is_active', true)
            .order('created_at', { ascending: false })
            .limit(5)
        : Promise.resolve({ data: [] }),
      action === 'chat'
        ? serviceSupabase
            .from('emergency_contacts')
            .select('name, phone')
            .eq('mess_id', mess_id)
            .limit(5)
        : Promise.resolve({ data: [] }),
      action === 'chat'
        ? serviceSupabase
            .from('monthly_reports')
            .select('month, summary')
            .eq('mess_id', mess_id)
            .order('month', { ascending: false })
            .limit(6)
        : Promise.resolve({ data: [] }),
    ])

    const monthMeals = (monthMealsData ?? []) as MealRow[]
    const monthExpenses = (monthExpensesData ?? []) as ExpenseRow[]
    const routines = (routinesData ?? []) as RoutineRow[]
    const schedules = schedulesData ?? []

    let activeLunchCount = 0
    let activeDinnerCount = 0
    for (const m of monthMeals) {
      if (m.date === targetDate) {
        if (m.lunch) activeLunchCount += 1
        if (m.dinner) activeDinnerCount += 1
        activeLunchCount += m.guest_lunch || 0
        activeDinnerCount += m.guest_dinner || 0
      }
    }

    const membersList: MessMemberInfo[] = (membersData ?? []).map((m: any) => ({
      user_id: m.user_id,
      username: m.profiles?.username || 'Member',
      role: m.role || 'member',
      status: m.status || 'approved',
    }))

    const approvedMembers = membersList.filter((m) => m.status === 'approved')
    const totalMembers = approvedMembers.length
    const askingUserId = !isServiceRole ? user?.id ?? null : null
    const callerInfo = askingUserId
      ? membersList.find((m) => m.user_id === askingUserId)
      : undefined

    const monthlyTotal = monthExpenses
      .filter((e) => e.date <= targetDate)
      .reduce((sum, e) => sum + (e.amount || 0), 0)

    const todayRoutine = routines.find((r) => r.day_of_week === mappedDow)
    const todayLunch = todayRoutine?.lunch || ''
    const todayDinner = todayRoutine?.dinner || ''
    const routineText =
      todayLunch || todayDinner
        ? `Lunch: ${todayLunch || 'Not set'} | Dinner: ${todayDinner || 'Not set'}`
        : 'No routine set for today.'

    const scheduleList =
      schedules
        .slice(0, action === 'chat' ? 10 : 5)
        .map((s: any) => `${s.assigned_date}: ${s.profiles?.username || 'Unassigned'}`)
        .join('\n') || 'No upcoming duties scheduled.'

    const expensesList =
      monthExpenses
        .slice(0, 15)
        .map(
          (e) =>
            `- ${e.date}: ${e.category || 'General'}${e.expense_type ? ` [${e.expense_type}]` : ''} - ${e.amount} (${e.description || ''})`
        )
        .join('\n') || 'No recent expenses logged this month.'

    // Build extended member read-only context for interactive chat
    let memberReadOnlySection = ''
    if (action === 'chat') {
      const currentMonthSnapshot = compileMonthSnapshotText({
        month: currentMonth,
        members: membersList,
        meals: monthMeals,
        expenses: monthExpenses,
        deposits: (monthDepositsData ?? []) as DepositRow[],
        fixedCosts: (monthFixedData ?? []) as FixedCostRow[],
        askingUserId,
        includeFixedItems: true,
      })

      const weeklyRoutineText = formatWeeklyRoutineText(routines)
      const archivedReports = (archivedReportsData ?? []) as MonthlyReportSummaryRow[]
      const archivedMap = new Map<string, MonthlyReportSummaryRow>()
      for (const rep of archivedReports) {
        archivedMap.set(rep.month, rep)
      }

      const archivedSection =
        archivedReports.length > 0
          ? archivedReports.map((r) => formatArchivedReportSummary(r, askingUserId)).join('\n')
          : 'No archived monthly reports yet.'

      // Check if caller asked about any specific historical month (e.g., "june mase amr meal koyta hoysilo?")
      const recentUserHistory = Array.isArray(history)
        ? history
            .filter((h) => h && !h.is_ai && typeof h.text === 'string')
            .slice(-2)
            .map((h) => h.text)
            .join(' ')
        : ''
      const requestedMonths = detectRequestedMonths(
        `${message || ''} ${recentUserHistory}`,
        targetDate
      )

      const historicalDetails: string[] = []
      if (requestedMonths.length > 0) {
        const fetchedHist = await Promise.all(
          requestedMonths.map(async (histMonth) => {
            const archived = archivedMap.get(histMonth)
            if (archived?.summary && Array.isArray(archived.summary.balances) && archived.summary.balances.length > 0) {
              const s = archived.summary
              const balLines = s.balances.map((b) => {
                const youTag = b.user_id && b.user_id === askingUserId ? ' [YOU]' : ''
                return `- ${b.username || 'Member'}${youTag}: Meals=${b.personal_meals ?? 0} | MealCost=${b.individual_cost ?? 0} | Deposited=${b.total_deposits ?? 0}`
              })
              return `Month ${histMonth} (Archived Report): TotalMeals=${s.totalMeals ?? 0} | Bazaar=${s.totalExpenses ?? 0} | MealRate=${s.mealRate ?? 0} | Fixed=${s.totalFixed ?? 0} | Deposits=${s.totalDeposits ?? 0}\n${balLines.join('\n')}`
            }

            const { monthStart: hStart, monthEnd: hEnd } = getMonthBounds(histMonth)
            const [
              { data: hMeals },
              { data: hExpenses },
              { data: hDeposits },
              { data: hFixed },
            ] = await Promise.all([
              serviceSupabase
                .from('meals')
                .select('user_id, date, lunch, dinner, guest_lunch, guest_dinner')
                .eq('mess_id', mess_id)
                .gte('date', hStart)
                .lte('date', hEnd),
              serviceSupabase
                .from('expenses')
                .select('amount, category, description, date, expense_type')
                .eq('mess_id', mess_id)
                .gte('date', hStart)
                .lte('date', hEnd),
              serviceSupabase
                .from('deposits')
                .select('user_id, amount, verified, date')
                .eq('mess_id', mess_id)
                .gte('date', hStart)
                .lte('date', hEnd),
              serviceSupabase
                .from('fixed_costs')
                .select('category, label, amount, is_paid')
                .eq('mess_id', mess_id)
                .eq('month', histMonth),
            ])

            return compileMonthSnapshotText({
              month: histMonth,
              members: membersList,
              meals: (hMeals ?? []) as MealRow[],
              expenses: (hExpenses ?? []) as ExpenseRow[],
              deposits: (hDeposits ?? []) as DepositRow[],
              fixedCosts: (hFixed ?? []) as FixedCostRow[],
              askingUserId,
              includeFixedItems: true,
            })
          })
        )
        historicalDetails.push(...fetchedHist)
      }

      const noticesText =
        noticesData && noticesData.length > 0
          ? noticesData.map((n: any) => `- ${String(n.message || '').slice(0, 200)}`).join('\n')
          : 'No active notices.'

      const contactsText =
        emergencyContactsData && emergencyContactsData.length > 0
          ? emergencyContactsData.map((c: any) => `${c.name}: ${c.phone}`).join(' | ')
          : 'None listed.'

      const rulesText = mess.rules_and_info?.trim()
        ? mess.rules_and_info.trim().slice(0, 600)
        : 'None set.'

      memberReadOnlySection = `
👤 ASKING MEMBER: ${callerInfo ? `"${callerInfo.username}" (role: ${callerInfo.role})` : 'Mess Member'}
(When they ask "I", "my", "amr", or "আমার", answer for the member marked [YOU].)

📊 CURRENT MONTH SNAPSHOT (${currentMonth}):
${currentMonthSnapshot}

🗓️ WEEKLY MEAL ROUTINE:
${weeklyRoutineText}

📚 ARCHIVED MONTHLY REPORTS:
${archivedSection}
${historicalDetails.length > 0 ? `\n🔍 REQUESTED MONTH DETAILS:\n${historicalDetails.join('\n\n')}\n` : ''}
📌 ACTIVE NOTICES:
${noticesText}

📜 MESS RULES & INFO: ${rulesText}
📞 EMERGENCY CONTACTS: ${contactsText}

👨‍💻 PLATFORM DEVELOPER (NexMess Creator):
- Name: K.M. Siam
- Bio: Student of Computer Science and Engineering (CSE) at Southeast University
- Contact Email: k.m.siam2019@gmail.com (Platform Support: support@nexmess.shop)
- GitHub: https://github.com/KMSiam
- LinkedIn: https://www.linkedin.com/in/km-siam
`
    }

    const searchConfig = buildSearchConfigFromEnv((name) => Deno.env.get(name))
    const searchCacheStore: SearchCacheStore = {
      get: async (cacheKey) => {
        const { data } = await serviceSupabase
          .from('market_price_cache')
          .select('cache_key, location, query, provider, summary, expires_at')
          .eq('cache_key', cacheKey)
          .gt('expires_at', new Date().toISOString())
          .maybeSingle()

        if (!data) return null
        return {
          cacheKey: data.cache_key,
          location: data.location,
          query: data.query,
          provider: data.provider as 'exa' | 'tavily',
          summary: data.summary,
          expiresAt: data.expires_at,
        }
      },
      set: async (entry) => {
        await serviceSupabase.from('market_price_cache').upsert(
          {
            cache_key: entry.cacheKey,
            location: entry.location,
            query: entry.query,
            provider: entry.provider,
            summary: entry.summary,
            expires_at: entry.expiresAt,
          },
          { onConflict: 'cache_key' }
        )
      },
    }

    const requiresMarketSearch = needsMarketSearch(action, message)
    const searchResult = await searchMarketPrices({
      config: searchConfig,
      action,
      location,
      targetDate,
      message,
      cacheStore: searchCacheStore,
    })

    if (!searchResult.ok && !searchResult.skipped && searchResult.attempts.length > 0) {
      console.warn(
        '[market-assistant] Live web search fallback exhausted:',
        JSON.stringify(searchResult.attempts)
      )
    }

    const liveSearchSection = searchResult.ok
      ? `\n🌐 LIVE WEB MARKET PRICES (${searchResult.provider.toUpperCase()}${searchResult.cached ? ' cached' : ''} for "${location}" on ${targetDate}):\n${searchResult.context}\n`
      : ''

    // Construct Context details for AI System prompt
    const messContextPrompt = `
You are "NexMessAI" — the smart bazaar and read-only mess assistant for mess "${mess.name}" at "${location}".
Today's Date: ${readableDate} (${targetDate}) | Active Members: ${totalMembers || '?'} | Monthly Spend So Far: ${monthlyTotal}

📋 TODAY'S MENU: ${routineText}
🍽️ TODAY'S MEALS: Lunch ${activeLunchCount} pax | Dinner ${activeDinnerCount} pax

📅 BAZAAR SCHEDULE:
${scheduleList}

💸 RECENT EXPENSES (${currentMonth}):
${expensesList}
${memberReadOnlySection}
${liveSearchSection}
═══ RESPONSE STYLE RULES (CRITICAL) ═══
• Be SHORT & PUNCHY. Members should read your answer in under 30 seconds.
• Use tables for prices (| Item | Price | Qty | Cost |). Never write prices as paragraphs.
• Use bold for key numbers, emojis for sections, bullet points for lists.
• No filler phrases like "Certainly!", "Of course!", "Let me help you with that". Jump straight to the answer.
• Max 3-4 short sections per response. No wall of text.
• End with a one-line "💡 Tip:" when useful.

═══ OPERATIONAL RULES ═══
1. READ-ONLY assistant. You have member-level read-only access to the mess data above, and NEVER modify records. Guide members to the right app page if they need edits.
2. Answer mess questions (meals, personal meal counts, deposits, fixed costs, meal rate, balances, routines, bazaar duties, notices, rules, past months) using ONLY the exact numbers from the Mess Snapshot above. If a month shows 0 records, state that clearly without guessing.
3. ${
      searchResult.ok
        ? `Prioritize LIVE WEB MARKET PRICES above and recent mess expenses for "${location}". Whenever you cite market prices, news, or reports from LIVE WEB MARKET PRICES, add a short **🔗 Sources:** section with clickable Markdown links \`[Title](url)\` using ONLY exact URLs from LIVE WEB MARKET PRICES above (never invent URLs).`
        : `Use live search grounding if available, otherwise combine recent mess expenses with typical local market prices at "${location}".`
    }
4. Always state the date (**${readableDate}**) clearly on daily price updates or daily briefings.
5. If anyone asks who developed, created, built, or maintains this website/platform (NexMess or NexMessAI), share the exact Platform Developer details above (Full Name: K.M. Siam, Bio: Student of Computer Science and Engineering at Southeast University, Contact Email: k.m.siam2019@gmail.com, clickable [GitHub](https://github.com/KMSiam), and clickable [LinkedIn](https://www.linkedin.com/in/km-siam)).
6. Currency: Use local format (e.g., ৳ for Bangladesh, ₹ for India, $ for US).
7. Quantity estimation guide: ~100g rice/person, ~120-150g protein/person, ~80g vegetables/person, ~15ml oil/person.
8. For shopping lists, prioritize today's menu ingredients (Lunch: "${todayLunch || 'TBD'}", Dinner: "${todayDinner || 'TBD'}") for ${activeLunchCount} lunch + ${activeDinnerCount} dinner pax.
9. If monthly spending looks high, add a brief ⚠️ budget warning.
`

    // Construct normalized conversation turns for multi-provider routing
    const turns: ChatMessageTurn[] = []

    if (action === 'generate_daily_update') {
      // Prompt for daily update — short, structured bulletin with explicit date and sources
      turns.push({
        role: 'user',
        text: `Daily bazaar briefing for ${location} on ${readableDate} (${targetDate}). Keep it SHORT (under 220 words).

Format cleanly like this:
📅 **Daily Bazaar Update — ${readableDate}** (${location})
🍳 **Today's Menu** — one line for lunch & dinner
📊 **Price Check** — table of key ingredients for today's recipes + staples (rice, oil, onion). Use | Item | ৳/kg | columns.
🛒 **Shopping List** — quantities needed for ${activeLunchCount} lunch + ${activeDinnerCount} dinner pax, with estimated total cost.
💡 **Tip** — one money-saving tip for today.
${searchResult.ok ? '🔗 **Sources** — clickable Markdown links `[Title](url)` for the live prices cited.' : ''}

No intros, no filler. Straight to the data.`,
      })
    } else {
      // Standard chat: validate/cap history and append current message
      const safeHistory = Array.isArray(history) ? history.slice(-20) : []
      safeHistory.forEach((h) => {
        if (h && typeof h.text === 'string' && h.text.trim()) {
          turns.push({
            role: h.is_ai ? 'assistant' : 'user',
            text: h.text.slice(0, 2000),
          })
        }
      })

      turns.push({
        role: 'user',
        text: message || '',
      })
    }

    const aiResult = await generateWithFallback({
      config: routeConfig,
      systemPrompt: messContextPrompt,
      turns,
      hasExternalSearchContext: searchResult.ok,
    })

    if (aiResult.rerouted) {
      console.warn(
        '[market-assistant] AI request rerouted:',
        JSON.stringify({
          provider: aiResult.provider,
          model: aiResult.model,
          grounded: aiResult.grounded,
          searchProvider: searchResult.ok ? searchResult.provider : null,
          attempts: aiResult.attempts,
        })
      )
    }

    let responseText = aiResult.text

    if (requiresMarketSearch && !searchResult.ok && !aiResult.grounded) {
      if (
        !responseText.includes('typical local market') &&
        !responseText.includes('Live Google Search is')
      ) {
        responseText +=
          '\n\n*(Note: Live web price lookup is temporarily unavailable — estimates use your mess expenses and typical local market rates.)*'
      }
    }

    // Insert user question and AI response into database (shared chat logs)
    if (action === 'generate_daily_update') {
      await serviceSupabase.from('market_chat_messages').insert({
        mess_id,
        text: responseText,
        is_ai: true,
        is_daily_update: true,
      })
    } else {
      // For chat action: only save AI message (user message was inserted by client)
      if (message) {
        await serviceSupabase.from('market_chat_messages').insert(
          { mess_id, text: responseText, is_ai: true }
        )
      }
    }

    return new Response(
      JSON.stringify({
        text: responseText,
        provider: aiResult.provider,
        model: aiResult.model,
        grounded: aiResult.grounded || searchResult.ok,
        searchProvider: searchResult.ok ? searchResult.provider : null,
        searchCached: searchResult.ok ? searchResult.cached : false,
      }),
      {
        status: 200,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      }
    )
  } catch (err: unknown) {
    if (err instanceof AiRoutingError) {
      console.error('[market-assistant] All AI providers failed:', JSON.stringify(err.attempts))
      return new Response(
        JSON.stringify({
          error: 'AI service is temporarily busy or out of quota. Please try again shortly.',
        }),
        {
          status: 503,
          headers: { ...CORS, 'Content-Type': 'application/json' },
        }
      )
    }

    console.error('[market-assistant] Internal Error:', err)
    return new Response(
      JSON.stringify({ error: 'Failed to process market assistant request. Please try again later.' }),
      {
        status: 500,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      }
    )
  }
})
