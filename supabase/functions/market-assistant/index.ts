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
      .select('name, location')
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


    // Today's Meals
    const { data: meals } = await serviceSupabase
      .from('meals')
      .select('lunch, dinner, guest_lunch, guest_dinner')
      .eq('mess_id', mess_id)
      .eq('date', targetDate)

    let activeLunchCount = 0
    let activeDinnerCount = 0
    if (meals) {
      meals.forEach((m) => {
        if (m.lunch) activeLunchCount += 1
        if (m.dinner) activeDinnerCount += 1
        activeLunchCount += m.guest_lunch || 0
        activeDinnerCount += m.guest_dinner || 0
      })
    }

    // Total approved members for per-capita context
    const { count: totalMembers } = await serviceSupabase
      .from('mess_members')
      .select('*', { count: 'exact', head: true })
      .eq('mess_id', mess_id)
      .eq('status', 'approved')

    // Monthly spending total (current month)
    const monthStart = targetDate.substring(0, 7) + '-01' // YYYY-MM-01
    const { data: monthlyExpenses } = await serviceSupabase
      .from('expenses')
      .select('amount')
      .eq('mess_id', mess_id)
      .gte('date', monthStart)
      .lte('date', targetDate)

    const monthlyTotal = monthlyExpenses?.reduce((sum, e) => sum + (e.amount || 0), 0) || 0

    // Fetch today's meal routine (cooking menu)
    const [yr, mo, dy] = targetDate.split('-').map(Number)
    const utcDate = new Date(Date.UTC(yr, mo - 1, dy))
    const jsDay = utcDate.getUTCDay()
    const mappedDow = (jsDay + 1) % 7 // JS: 0=Sun -> our mapping: 0=Sat, 1=Sun, 2=Mon...

    const { data: routine } = await serviceSupabase
      .from('meal_routines')
      .select('lunch, dinner')
      .eq('mess_id', mess_id)
      .eq('day_of_week', mappedDow)
      .maybeSingle()

    const todayLunch = routine?.lunch || ''
    const todayDinner = routine?.dinner || ''
    const routineText =
      todayLunch || todayDinner
        ? `Lunch: ${todayLunch || 'Not set'} | Dinner: ${todayDinner || 'Not set'}`
        : 'No routine set for today.'

    // Recent Expenses (last 15 for better budget pattern analysis)
    const { data: expenses } = await serviceSupabase
      .from('expenses')
      .select('amount, category, description, date')
      .eq('mess_id', mess_id)
      .order('date', { ascending: false })
      .limit(15)

    // Bazaar Schedule (next 5 duties)
    const { data: schedules } = await serviceSupabase
      .from('market_schedules')
      .select('assigned_date, profiles(username)')
      .eq('mess_id', mess_id)
      .gte('assigned_date', targetDate)
      .order('assigned_date', { ascending: true })
      .limit(5)

    const scheduleList =
      schedules
        ?.map((s: any) => `${s.assigned_date}: ${s.profiles?.username || 'Unassigned'}`)
        .join('\n') || 'No upcoming duties scheduled.'

    const expensesList =
      expenses
        ?.map(
          (e) => `- ${e.date}: ${e.category || 'General'} - ${e.amount} (${e.description || ''})`
        )
        .join('\n') || 'No recent expenses logged.'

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
You are "NexMessAI" — the smart bazaar assistant for mess "${mess.name}" at "${location}".
Date: ${targetDate} | Members: ${totalMembers || '?'} | Monthly Spend So Far: ${monthlyTotal}

📋 TODAY'S MENU: ${routineText}
🍽️ MEALS: Lunch ${activeLunchCount} pax | Dinner ${activeDinnerCount} pax

📅 BAZAAR SCHEDULE:
${scheduleList}

💸 RECENT EXPENSES:
${expensesList}
${liveSearchSection}
═══ RESPONSE STYLE RULES (CRITICAL) ═══
• Be SHORT & PUNCHY. Members should read your answer in under 30 seconds.
• Use tables for prices (| Item | Price | Qty | Cost |). Never write prices as paragraphs.
• Use bold for key numbers, emojis for sections, bullet points for lists.
• No filler phrases like "Certainly!", "Of course!", "Let me help you with that". Jump straight to the answer.
• Max 3-4 short sections per response. No wall of text.
• End with a one-line "💡 Tip:" when useful.

═══ OPERATIONAL RULES ═══
1. READ-ONLY advisor. Cannot edit data. Guide members to the correct app page instead.
2. ${
      searchResult.ok
        ? `Prioritize the LIVE WEB MARKET PRICES above and recent mess expenses for "${location}".`
        : `Use live search grounding if available, otherwise combine recent mess expenses with typical local market prices at "${location}".`
    }
3. Currency: Use local format (e.g., ৳ for Bangladesh, ₹ for India, $ for US).
4. Quantity estimation guide: ~100g rice/person, ~120-150g protein/person, ~80g vegetables/person, ~15ml oil/person.
5. For shopping lists, prioritize today's menu ingredients (Lunch: "${todayLunch || 'TBD'}", Dinner: "${todayDinner || 'TBD'}") for ${activeLunchCount} lunch + ${activeDinnerCount} dinner pax.
6. If monthly spending looks high, add a brief ⚠️ budget warning.
`

    // Construct normalized conversation turns for multi-provider routing
    const turns: ChatMessageTurn[] = []

    if (action === 'generate_daily_update') {
      // Prompt for daily update — short, structured bulletin
      turns.push({
        role: 'user',
        text: `Daily bazaar briefing for ${location}. Keep it SHORT (under 200 words).

Format exactly like this:
🍳 **Today's Menu** — one line for lunch & dinner
📊 **Price Check** — table of key ingredients for today's recipes + staples (rice, oil, onion). Use | Item | ৳/kg | columns.
🛒 **Shopping List** — quantities needed for ${activeLunchCount} lunch + ${activeDinnerCount} dinner pax, with estimated total cost.
💡 **Tip** — one money-saving tip for today.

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
