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
  extractJsonFromAiText,
  generateWithFallback,
  type ChatMessageTurn,
} from './aiRouter.ts'
import {
  buildSearchConfigFromEnv,
  extractSearchArea,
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
import {
  buildVoiceBazaarSystemPrompt,
  isSupportedVoiceMimeType,
  sanitizeParsedVoiceBazaar,
} from './voiceBazaar.ts'
import {
  buildActionPlannerInstructions,
  detectActionIntent,
  isValidIsoDate,
  validateAndBuildProposedActions,
  type ProposedAiAction,
} from './actionPlanner.ts'
import {
  buildPdfSummaryPrompt,
  normalizePdfAiSummary,
  sanitizeWinAnsiAscii,
  type PdfSummarySnapshotInput,
} from './pdfSummary.ts'
import {
  buildRoommateChatSystemAddon,
  stripRoommateAiMention,
  type RoommateContextMessage,
} from './roommateChat.ts'
import {
  buildPublicDemoSystemPrompt,
  checkDemoRateLimit,
  extractTrustedClientIp,
  SAMPLE_DEMO_AREA_SNAPSHOT,
} from './publicDemo.ts'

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
const MONTH_REGEX = /^\d{4}-(?:0[1-9]|1[0-2])$/

const VALID_ACTIONS = new Set([
  'chat',
  'generate_daily_update',
  'parse_bazaar_voice',
  'generate_pdf_summary',
  'roommate_chat_mention',
  'public_demo',
])

type AssistantAction =
  | 'chat'
  | 'generate_daily_update'
  | 'parse_bazaar_voice'
  | 'generate_pdf_summary'
  | 'roommate_chat_mention'
  | 'public_demo'

interface ChatHistoryItem {
  text: string
  is_ai: boolean
}

interface RequestBody {
  mess_id?: string
  message?: string
  action?: AssistantAction
  scope?: 'shared' | 'personal'
  date_str?: string
  history?: ChatHistoryItem[]
  // Voice-to-Bazaar Logger
  transcript?: string
  audio_base64?: string
  audio_mime_type?: string
  language_hint?: string
  // PDF Executive Summary
  month?: string
  report_id?: string
  force_refresh?: boolean
  snapshot?: PdfSummarySnapshotInput
  // Roommate Chat @ai mention
  recent_messages?: RoommateContextMessage[]
  // Public Landing Page Demo
  area?: string
}

// ─── In-Memory Sliding Window Rate Limiter ───
const RATE_LIMIT_WINDOW_MS = 3 * 60 * 1000 // 3 minutes
const MAX_REQUESTS_PER_WINDOW = 20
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

function getDhakaClockNow(): { dateStr: string; tomorrowStr: string; hour: number } {
  const bstMs = Date.now() + 6 * 60 * 60 * 1000
  const bst = new Date(bstMs)
  const tomorrow = new Date(bstMs + 24 * 60 * 60 * 1000)
  return {
    dateStr: bst.toISOString().slice(0, 10),
    tomorrowStr: tomorrow.toISOString().slice(0, 10),
    hour: bst.getUTCHours(),
  }
}

function addDaysIso(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + delta))
  return dt.toISOString().slice(0, 10)
}

Deno.serve(async (req) => {
  const CORS = getCorsHeaders(req)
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

    // Parse request body early so `public_demo` can use IP rate-limiting without JWT
    let body: RequestBody
    try {
      body = await req.json()
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid JSON payload' }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    const action = (body.action ?? 'chat') as AssistantAction
    if (!VALID_ACTIONS.has(action)) {
      return new Response(JSON.stringify({ error: 'Invalid action parameter' }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    const serviceSupabase = createClient(supabaseUrl, serviceRoleKey)
    const dhakaClock = getDhakaClockNow()

    // ─── PUBLIC LANDING DEMO BRANCH (Strictly Sandboxed, IP Rate-Limited) ───
    if (action === 'public_demo') {
      const clientIp = extractTrustedClientIp(req.headers)
      if (!checkDemoRateLimit(clientIp)) {
        return new Response(
          JSON.stringify({
            error:
              'Demo limit reached for now. Create a free NexMess account for full AI access!',
          }),
          {
            status: 429,
            headers: { ...CORS, 'Content-Type': 'application/json', 'Retry-After': '600' },
          }
        )
      }

      const demoPrompt = typeof body.message === 'string' ? body.message.trim() : ''
      if (!demoPrompt || demoPrompt.length > 320) {
        return new Response(
          JSON.stringify({ error: 'Please enter a demo question (1-320 characters).' }),
          {
            status: 400,
            headers: { ...CORS, 'Content-Type': 'application/json' },
          }
        )
      }

      const selectedArea =
        typeof body.area === 'string' && body.area in SAMPLE_DEMO_AREA_SNAPSHOT
          ? body.area
          : 'Dhanmondi, Dhaka'

      // Read-only cache lookup (never triggers paid Exa/Tavily calls for anonymous visitors)
      const normArea = extractSearchArea(selectedArea)
        .toLowerCase()
        .replace(/[^a-z0-9\u0980-\u09ff]+/g, '_')
      const cacheKey = `v2:${normArea}:${dhakaClock.dateStr}:daily_staples`
      const { data: cachedPrice } = await serviceSupabase
        .from('market_price_cache')
        .select('summary')
        .eq('cache_key', cacheKey)
        .gt('expires_at', new Date().toISOString())
        .maybeSingle()

      const turns: ChatMessageTurn[] = []
      const safeDemoHistory = Array.isArray(body.history) ? body.history.slice(-4) : []
      for (const h of safeDemoHistory) {
        if (h && typeof h.text === 'string' && h.text.trim()) {
          turns.push({
            role: h.is_ai ? 'assistant' : 'user',
            text: h.text.trim().slice(0, 320),
          })
        }
      }
      turns.push({ role: 'user', text: demoPrompt })

      const demoSystemPrompt = buildPublicDemoSystemPrompt({
        area: selectedArea,
        targetDate: dhakaClock.dateStr,
        cachedPriceSummary: cachedPrice?.summary ?? null,
      })

      const demoResult = await generateWithFallback({
        config: routeConfig,
        systemPrompt: demoSystemPrompt,
        turns,
        hasExternalSearchContext: Boolean(cachedPrice?.summary),
        options: {
          maxOutputTokens: 480,
          allowUngroundedFallbackSuffix: false,
        },
      })

      return new Response(
        JSON.stringify({
          text: demoResult.text,
          provider: demoResult.provider,
          model: demoResult.model,
          demo: true,
        }),
        {
          status: 200,
          headers: { ...CORS, 'Content-Type': 'application/json' },
        }
      )
    }

    // ─── AUTHENTICATED / SERVICE-ROLE ACTIONS ───
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
        status: 401,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    const token = authHeader.replace(/^Bearer\s+/i, '')
    const isServiceRole = timingSafeEqual(token, serviceRoleKey)

    if (isServiceRole && action !== 'generate_daily_update') {
      return new Response(JSON.stringify({ error: 'Service role is restricted to daily updates' }), {
        status: 403,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    let user: { id: string } | null = null

    if (!isServiceRole) {
      const userClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
      })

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

      if (!checkEdgeRateLimit(user.id)) {
        return new Response(
          JSON.stringify({
            error: 'Too many requests. Please wait a moment before sending more messages.',
          }),
          {
            status: 429,
            headers: { ...CORS, 'Content-Type': 'application/json', 'Retry-After': '180' },
          }
        )
      }
    }

    const { mess_id, message, date_str, history = [] } = body
    if (body.scope !== undefined && body.scope !== 'shared' && body.scope !== 'personal') {
      return new Response(JSON.stringify({ error: 'Invalid scope parameter' }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }
    const chatScope: 'shared' | 'personal' =
      action === 'chat' && body.scope === 'personal' ? 'personal' : 'shared'

    if (!mess_id || typeof mess_id !== 'string' || !UUID_REGEX.test(mess_id)) {
      return new Response(JSON.stringify({ error: 'A valid mess_id UUID is required' }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    if (date_str !== undefined && !isValidIsoDate(date_str)) {
      return new Response(
        JSON.stringify({ error: 'Invalid date_str calendar date (expected valid YYYY-MM-DD)' }),
        {
          status: 400,
          headers: { ...CORS, 'Content-Type': 'application/json' },
        }
      )
    }

    if (
      (action === 'chat' || action === 'roommate_chat_mention') &&
      (!message || typeof message !== 'string' || !message.trim())
    ) {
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

    // Verify approved mess membership
    let callerMembershipRole = 'member'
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
      callerMembershipRole = membership.role || 'member'
    }

    if (action === 'generate_daily_update' && !(isServiceRole || callerMembershipRole === 'manager')) {
      return new Response(
        JSON.stringify({ error: 'Only Mess Managers can generate daily bazaar updates.' }),
        {
          status: 403,
          headers: { ...CORS, 'Content-Type': 'application/json' },
        }
      )
    }

    // Fetch Mess Info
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

    // ─── VOICE-TO-BAZAAR LOGGER BRANCH ───
    if (action === 'parse_bazaar_voice') {
      const transcript = typeof body.transcript === 'string' ? body.transcript.trim() : ''
      const audioBase64 = typeof body.audio_base64 === 'string' ? body.audio_base64.trim() : ''
      const audioMime = typeof body.audio_mime_type === 'string' ? body.audio_mime_type.trim() : ''
      const langHint = typeof body.language_hint === 'string' ? body.language_hint.trim() : 'auto'

      if (!transcript && !audioBase64) {
        return new Response(
          JSON.stringify({ error: 'Provide either voice audio or a bazaar text note to parse.' }),
          {
            status: 400,
            headers: { ...CORS, 'Content-Type': 'application/json' },
          }
        )
      }

      if (transcript.length > 1500) {
        return new Response(JSON.stringify({ error: 'Transcript cannot exceed 1500 characters.' }), {
          status: 400,
          headers: { ...CORS, 'Content-Type': 'application/json' },
        })
      }

      if (audioBase64) {
        if (audioBase64.length > 3_200_000) {
          return new Response(
            JSON.stringify({ error: 'Audio recording is too large. Keep it under 45 seconds.' }),
            {
              status: 400,
              headers: { ...CORS, 'Content-Type': 'application/json' },
            }
          )
        }
        if (!isSupportedVoiceMimeType(audioMime)) {
          return new Response(JSON.stringify({ error: 'Unsupported audio format.' }), {
            status: 400,
            headers: { ...CORS, 'Content-Type': 'application/json' },
          })
        }
      }

      const voiceSystemPrompt = buildVoiceBazaarSystemPrompt(langHint)
      const userPromptText = transcript
        ? `Parse this bazaar/expense input (language hint: ${langHint}):\n"${transcript}"`
        : `Listen to this bazaar/expense audio note (language hint: ${langHint}), transcribe it cleanly, and extract the JSON expense.`

      const voiceTurn: ChatMessageTurn = {
        role: 'user',
        text: userPromptText,
        ...(audioBase64
          ? {
              inlineMedia: [
                {
                  mimeType: audioMime.split(';')[0].trim(),
                  data: audioBase64,
                },
              ],
            }
          : {}),
      }

      let voiceAiRes
      try {
        voiceAiRes = await generateWithFallback({
          config: routeConfig,
          systemPrompt: voiceSystemPrompt,
          turns: [voiceTurn],
          options: {
            responseMimeType: 'application/json',
            maxOutputTokens: 700,
            temperature: 0.1,
            allowUngroundedFallbackSuffix: false,
          },
        })
      } catch (voiceErr) {
        // If multimodal audio failed across Gemini keys AND a browser transcript is available, retry text-only
        if (audioBase64 && transcript && voiceErr instanceof AiRoutingError) {
          voiceAiRes = await generateWithFallback({
            config: routeConfig,
            systemPrompt: voiceSystemPrompt,
            turns: [{ role: 'user', text: userPromptText }],
            options: {
              responseMimeType: 'application/json',
              maxOutputTokens: 700,
              temperature: 0.1,
              allowUngroundedFallbackSuffix: false,
            },
          })
        } else {
          throw voiceErr
        }
      }

      const rawJson = extractJsonFromAiText(voiceAiRes.text)
      const parsed = sanitizeParsedVoiceBazaar(rawJson, transcript)
      if (!parsed) {
        return new Response(
          JSON.stringify({
            error: 'Could not extract expense items from that recording. Please try speaking again.',
          }),
          {
            status: 422,
            headers: { ...CORS, 'Content-Type': 'application/json' },
          }
        )
      }

      return new Response(
        JSON.stringify({
          parsed,
          provider: voiceAiRes.provider,
          model: voiceAiRes.model,
        }),
        {
          status: 200,
          headers: { ...CORS, 'Content-Type': 'application/json' },
        }
      )
    }

    // ─── PDF EXECUTIVE SUMMARY BRANCH ───
    if (action === 'generate_pdf_summary') {
      if (body.force_refresh === true && callerMembershipRole !== 'manager') {
        return new Response(
          JSON.stringify({ error: 'Only Mess Managers can refresh archived PDF summaries.' }),
          {
            status: 403,
            headers: { ...CORS, 'Content-Type': 'application/json' },
          }
        )
      }

      const month = typeof body.month === 'string' && MONTH_REGEX.test(body.month) ? body.month : ''
      if (!month) {
        return new Response(JSON.stringify({ error: 'Valid month (YYYY-MM) is required.' }), {
          status: 400,
          headers: { ...CORS, 'Content-Type': 'application/json' },
        })
      }

      const reportId =
        typeof body.report_id === 'string' && UUID_REGEX.test(body.report_id)
          ? body.report_id
          : null

      // Return cached archived AI summary immediately if present (unless force_refresh)
      let existingArchivedRow: { id: string; month: string; summary: Record<string, unknown> } | null = null
      if (reportId) {
        const { data: repRow } = await serviceSupabase
          .from('monthly_reports')
          .select('id, month, summary')
          .eq('id', reportId)
          .eq('mess_id', mess_id)
          .maybeSingle()

        if (!repRow) {
          return new Response(JSON.stringify({ error: 'Archived report not found.' }), {
            status: 404,
            headers: { ...CORS, 'Content-Type': 'application/json' },
          })
        }

        if (repRow.month && repRow.month !== month) {
          return new Response(JSON.stringify({ error: 'Archived report month mismatch.' }), {
            status: 400,
            headers: { ...CORS, 'Content-Type': 'application/json' },
          })
        }

        if (repRow.summary && typeof repRow.summary === 'object') {
          existingArchivedRow = {
            id: repRow.id,
            month: repRow.month || month,
            summary: repRow.summary as Record<string, unknown>,
          }
          if (!body.force_refresh) {
            const cachedSummary = normalizePdfAiSummary(existingArchivedRow.summary.aiSummary)
            if (cachedSummary) {
              return new Response(
                JSON.stringify({ summary: cachedSummary, cached: true }),
                {
                  status: 200,
                  headers: { ...CORS, 'Content-Type': 'application/json' },
                }
              )
            }
          }
        }
      }

      const safeNonNeg = (val: unknown) => {
        const n = Number(val)
        return Number.isFinite(n) && n >= 0 ? Math.min(n, 1_000_000_000) : 0
      }

      // Build authoritative input strictly from archived DB summary when report_id exists
      let promptInput: PdfSummarySnapshotInput
      if (existingArchivedRow) {
        const s = existingArchivedRow.summary
        const categoryTotals = new Map<string, number>()
        if (Array.isArray(s.dailyExpenses)) {
          for (const rawItem of s.dailyExpenses) {
            if (!rawItem || typeof rawItem !== 'object') continue
            const item = rawItem as Record<string, unknown>
            const amt = safeNonNeg(item.amount)
            if (amt <= 0) continue
            const cat = sanitizeWinAnsiAscii(String(item.category || 'other'), 32).toLowerCase() || 'other'
            categoryTotals.set(cat, (categoryTotals.get(cat) || 0) + amt)
          }
        }
        const archivedTopCategories = Array.from(categoryTotals.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([category, amount]) => ({ category, amount }))

        const balancesArr = Array.isArray(s.balances) ? s.balances : []
        const nonZeroBalances = balancesArr.filter((rawBal) => {
          if (!rawBal || typeof rawBal !== 'object') return false
          const b = rawBal as Record<string, unknown>
          const net = Number(b.netBalance ?? b.net ?? b.balance ?? 0)
          return Number.isFinite(net) && Math.abs(net) >= 1
        }).length

        promptInput = {
          month,
          messName: sanitizeWinAnsiAscii(mess.name || 'NexMess', 60) || 'NexMess',
          totalExpenses: safeNonNeg(s.totalExpenses),
          totalDeposits: safeNonNeg(s.totalDeposits),
          totalFixed: safeNonNeg(s.totalFixed),
          mealRate: safeNonNeg(s.mealRate),
          totalMeals: safeNonNeg(s.totalMeals),
          memberCount: safeNonNeg(s.financeMembersCount || balancesArr.length),
          settlementCount: nonZeroBalances > 1 ? nonZeroBalances - 1 : nonZeroBalances,
          topExpenseCategories: archivedTopCategories,
          previousMonth: null,
        }
      } else {
        const snap = body.snapshot
        if (!snap || typeof snap !== 'object') {
          return new Response(JSON.stringify({ error: 'Report snapshot is required.' }), {
            status: 400,
            headers: { ...CORS, 'Content-Type': 'application/json' },
          })
        }
        const liveCats = Array.isArray(snap.topExpenseCategories)
          ? snap.topExpenseCategories
              .filter((c) => c && typeof c === 'object')
              .slice(0, 6)
              .map((c) => ({
                category: sanitizeWinAnsiAscii(String(c.category || 'other'), 32) || 'other',
                amount: safeNonNeg(c.amount),
              }))
          : []
        const prevSnap = snap.previousMonth
        const sanitizedClientPrev =
          prevSnap &&
          typeof prevSnap === 'object' &&
          typeof prevSnap.month === 'string' &&
          MONTH_REGEX.test(prevSnap.month)
            ? {
                month: prevSnap.month,
                totalExpenses: safeNonNeg(prevSnap.totalExpenses),
                mealRate: safeNonNeg(prevSnap.mealRate),
                totalMeals: safeNonNeg(prevSnap.totalMeals),
              }
            : null

        promptInput = {
          month,
          messName: sanitizeWinAnsiAscii(mess.name || 'NexMess', 60) || 'NexMess',
          totalExpenses: safeNonNeg(snap.totalExpenses),
          totalDeposits: safeNonNeg(snap.totalDeposits),
          totalFixed: safeNonNeg(snap.totalFixed),
          mealRate: safeNonNeg(snap.mealRate),
          totalMeals: safeNonNeg(snap.totalMeals),
          memberCount: safeNonNeg(snap.memberCount),
          settlementCount: safeNonNeg(snap.settlementCount),
          topExpenseCategories: liveCats,
          previousMonth: sanitizedClientPrev,
        }
      }

      // Prefer previous archived month from DB for comparison
      const { data: prevReport } = await serviceSupabase
        .from('monthly_reports')
        .select('month, summary')
        .eq('mess_id', mess_id)
        .lt('month', month)
        .order('month', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (prevReport?.summary && typeof prevReport.summary === 'object') {
        const ps = prevReport.summary as Record<string, unknown>
        promptInput.previousMonth = {
          month: prevReport.month,
          totalExpenses: safeNonNeg(ps.totalExpenses),
          mealRate: safeNonNeg(ps.mealRate),
          totalMeals: safeNonNeg(ps.totalMeals),
        }
      }

      const pdfPrompt = buildPdfSummaryPrompt(promptInput)

      const pdfAiRes = await generateWithFallback({
        config: routeConfig,
        systemPrompt:
          'You are a concise financial analyst generating clean ASCII executive summaries for NexMess PDF statements.',
        turns: [{ role: 'user', text: pdfPrompt }],
        options: {
          responseMimeType: 'application/json',
          maxOutputTokens: 450,
          temperature: 0.2,
          allowUngroundedFallbackSuffix: false,
        },
      })

      const parsedSummary = normalizePdfAiSummary(extractJsonFromAiText(pdfAiRes.text))
      if (!parsedSummary) {
        return new Response(
          JSON.stringify({ error: 'Unable to parse AI PDF summary.' }),
          {
            status: 422,
            headers: { ...CORS, 'Content-Type': 'application/json' },
          }
        )
      }

      // Cache onto archived report row so future PDF downloads are instant
      if (existingArchivedRow && callerMembershipRole === 'manager') {
        await serviceSupabase
          .from('monthly_reports')
          .update({
            summary: {
              ...existingArchivedRow.summary,
              aiSummary: parsedSummary,
            },
          })
          .eq('id', existingArchivedRow.id)
          .eq('mess_id', mess_id)
      }

      return new Response(
        JSON.stringify({
          summary: parsedSummary,
          cached: false,
          provider: pdfAiRes.provider,
          model: pdfAiRes.model,
        }),
        {
          status: 200,
          headers: { ...CORS, 'Content-Type': 'application/json' },
        }
      )
    }

    // ─── CHAT / DAILY UPDATE / ROOMMATE @AI MENTION BRANCHES ───
    const location = mess.location?.trim() || ''
    if (!location && (action === 'chat' || action === 'generate_daily_update')) {
      const warningText = `Hello! I noticed that the **Mess Location** is not set yet. 
Please ask your Mess Manager to configure the location in **Settings > Mess Details** so I can retrieve live local grocery prices and give tailored market reports for your area.`

      if (action === 'generate_daily_update') {
        await serviceSupabase.from('market_chat_messages').insert({
          mess_id,
          text: warningText,
          is_ai: true,
          is_daily_update: true,
          visibility: 'shared',
          owner_id: null,
        })
      }

      return new Response(JSON.stringify({ text: warningText }), {
        status: 200,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    const effectiveLocation = location || 'Dhaka, Bangladesh'
    const targetDate = date_str || dhakaClock.dateStr
    const tomorrowDate = addDaysIso(targetDate, 1)
    const readableDate = formatReadableDate(targetDate)
    const currentMonth = targetDate.substring(0, 7)
    const { monthStart, monthEnd } = getMonthBounds(currentMonth)

    const [yr, mo, dy] = targetDate.split('-').map(Number)
    const utcDate = new Date(Date.UTC(yr, mo - 1, dy))
    const mappedDow = (utcDate.getUTCDay() + 1) % 7 // 0=Sat ... 6=Fri

    const needsInteractiveContext = action === 'chat' || action === 'roommate_chat_mention'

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
      needsInteractiveContext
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
      needsInteractiveContext
        ? serviceSupabase
            .from('deposits')
            .select('user_id, amount, verified, date')
            .eq('mess_id', mess_id)
            .gte('date', monthStart)
            .lte('date', monthEnd)
        : Promise.resolve({ data: [] }),
      needsInteractiveContext
        ? serviceSupabase
            .from('fixed_costs')
            .select('category, label, amount, is_paid')
            .eq('mess_id', mess_id)
            .eq('month', currentMonth)
        : Promise.resolve({ data: [] }),
      needsInteractiveContext
        ? serviceSupabase
            .from('notices')
            .select('message, created_at')
            .eq('mess_id', mess_id)
            .eq('is_active', true)
            .order('created_at', { ascending: false })
            .limit(5)
        : Promise.resolve({ data: [] }),
      needsInteractiveContext
        ? serviceSupabase
            .from('emergency_contacts')
            .select('name, phone')
            .eq('mess_id', mess_id)
            .limit(5)
        : Promise.resolve({ data: [] }),
      needsInteractiveContext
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
        .slice(0, needsInteractiveContext ? 10 : 5)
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

    const isSharedChat = action === 'chat' && chatScope === 'shared'
    const effectiveAskingUserId = isSharedChat ? null : askingUserId

    let memberReadOnlySection = ''
    if (needsInteractiveContext) {
      const currentMonthSnapshot = compileMonthSnapshotText({
        month: currentMonth,
        members: membersList,
        meals: monthMeals,
        expenses: monthExpenses,
        deposits: (monthDepositsData ?? []) as DepositRow[],
        fixedCosts: (monthFixedData ?? []) as FixedCostRow[],
        askingUserId: effectiveAskingUserId,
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
          ? archivedReports
              .map((r) => formatArchivedReportSummary(r, effectiveAskingUserId))
              .join('\n')
          : 'No archived monthly reports yet.'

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
            if (
              archived?.summary &&
              Array.isArray(archived.summary.balances) &&
              archived.summary.balances.length > 0
            ) {
              const s = archived.summary
              const balLines = s.balances.map((b) => {
                const youTag =
                  b.user_id && effectiveAskingUserId && b.user_id === effectiveAskingUserId
                    ? ' [YOU]'
                    : ''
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
              askingUserId: effectiveAskingUserId,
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

      const scopeHeaderSection = isSharedChat
        ? `👥 CHAT SPACE: SHARED MESS AI (Visible to ALL roommates in this mess)
- Focus on Daily Bazaar Updates, live local prices, grocery shopping lists, recipes, and shared mess overview.
- Action Co-Pilot and private [YOU] personal checks are disabled here. If a member asks for private personal balances/meal edits, expenses logging, notice posting, or bazaar assignments, politely direct them to switch to the **Personal** tab in NexMessAI.`
        : `👤 ASKING MEMBER: ${callerInfo ? `"${callerInfo.username}" (role: ${callerInfo.role})` : 'Mess Member'}
(When they ask "I", "my", "amr", or "আমার", answer for the member marked [YOU].)`

      memberReadOnlySection = `
${scopeHeaderSection}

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

    const hasActionIntent = action === 'chat' && detectActionIntent(message)
    const isActionCommand = hasActionIntent && chatScope === 'personal'
    const searchQueryMessage =
      action === 'roommate_chat_mention' ? stripRoommateAiMention(message || '') : message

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

    const requiresMarketSearch =
      !hasActionIntent &&
      needsMarketSearch(
        action === 'generate_daily_update' ? 'generate_daily_update' : 'chat',
        searchQueryMessage
      )

    const searchResult = requiresMarketSearch
      ? await searchMarketPrices({
          config: searchConfig,
          action: action === 'generate_daily_update' ? 'generate_daily_update' : 'chat',
          location: effectiveLocation,
          targetDate,
          message: searchQueryMessage,
          cacheStore: searchCacheStore,
        })
      : { ok: false as const, skipped: true, attempts: [] }

    if (!searchResult.ok && !searchResult.skipped && searchResult.attempts.length > 0) {
      console.warn(
        '[market-assistant] Live web search fallback exhausted:',
        JSON.stringify(searchResult.attempts)
      )
    }

    const liveSearchSection = searchResult.ok
      ? `\n🌐 LIVE WEB MARKET PRICES (${searchResult.provider.toUpperCase()}${searchResult.cached ? ' cached' : ''} for "${effectiveLocation}" on ${targetDate}):\n${searchResult.context}\n`
      : ''

    const roommateAddon =
      action === 'roommate_chat_mention'
        ? buildRoommateChatSystemAddon({
            callerUsername: callerInfo?.username || 'Member',
            recentMessages: Array.isArray(body.recent_messages) ? body.recent_messages : [],
          })
        : ''

    const actionAddon = isActionCommand
      ? buildActionPlannerInstructions({
          targetDate: dhakaClock.dateStr,
          tomorrowDate: dhakaClock.tomorrowStr,
          dhakaHour: dhakaClock.hour,
          callerUsername: callerInfo?.username || 'Member',
          callerRole: callerMembershipRole,
          approvedMembers,
        })
      : ''

    const messContextPrompt = `
You are "NexMessAI" — the smart bazaar and mess assistant for mess "${mess.name}" at "${effectiveLocation}".
Today's Date: ${readableDate} (${targetDate}) | Active Members: ${totalMembers || '?'} | Monthly Spend So Far: ${monthlyTotal}

📋 TODAY'S MENU: ${routineText}
🍽️ TODAY'S MEALS: Lunch ${activeLunchCount} pax | Dinner ${activeDinnerCount} pax

📅 BAZAAR SCHEDULE:
${scheduleList}

💸 RECENT EXPENSES (${currentMonth}):
${expensesList}
${memberReadOnlySection}
${liveSearchSection}
${roommateAddon}
${actionAddon}
═══ RESPONSE STYLE RULES (CRITICAL) ═══
• Be SHORT & PUNCHY. Members should read your answer in under 30 seconds.
• Use tables for prices (| Item | Price | Qty | Cost |). Never write prices as paragraphs.
• Use bold for key numbers, emojis for sections, bullet points for lists.
• No filler phrases like "Certainly!", "Of course!", "Let me help you with that". Jump straight to the answer.
• Max 3-4 short sections per response. No wall of text.
• End with a one-line "💡 Tip:" when useful.

═══ OPERATIONAL RULES ═══
1. ${
      isActionCommand
        ? 'You can PROPOSE actions in JSON for the user to confirm before saving. Never claim an edit is already saved until the user taps Confirm.'
        : 'Answer mess questions (meals, personal meal counts, deposits, fixed costs, meal rate, balances, routines, bazaar duties, notices, rules, past months) using ONLY the exact numbers from the Mess Snapshot above. If a month shows 0 records, state that clearly without guessing.'
    }
2. ${
      searchResult.ok
        ? `Prioritize LIVE WEB MARKET PRICES above and recent mess expenses for "${effectiveLocation}". Whenever you cite market prices, news, or reports from LIVE WEB MARKET PRICES, add a short **🔗 Sources:** section with clickable Markdown links \`[Title](url)\` using ONLY exact URLs from LIVE WEB MARKET PRICES above (never invent URLs).`
        : `Use live search grounding if available, otherwise combine recent mess expenses with typical local market prices at "${effectiveLocation}".`
    }
3. Always state the date (**${readableDate}**) clearly on daily price updates or daily briefings.
4. If anyone asks who developed, created, built, or maintains this website/platform (NexMess or NexMessAI), share the exact Platform Developer details above (Full Name: K.M. Siam, Bio: Student of Computer Science and Engineering at Southeast University, Contact Email: k.m.siam2019@gmail.com, clickable [GitHub](https://github.com/KMSiam), and clickable [LinkedIn](https://www.linkedin.com/in/km-siam)).
5. Currency: Use local format (e.g., ৳ for Bangladesh, ₹ for India, $ for US).
6. Quantity estimation guide: ~100g rice/person, ~120-150g protein/person, ~80g vegetables/person, ~15ml oil/person.
7. For shopping lists, prioritize today's menu ingredients (Lunch: "${todayLunch || 'TBD'}", Dinner: "${todayDinner || 'TBD'}") for ${activeLunchCount} lunch + ${activeDinnerCount} dinner pax.
8. If monthly spending looks high, add a brief ⚠️ budget warning.
`

    const turns: ChatMessageTurn[] = []

    if (action === 'generate_daily_update') {
      turns.push({
        role: 'user',
        text: `Daily bazaar briefing for ${effectiveLocation} on ${readableDate} (${targetDate}). Keep it SHORT (under 220 words).

Format cleanly like this:
📅 **Daily Bazaar Update — ${readableDate}** (${effectiveLocation})
🍳 **Today's Menu** — one line for lunch & dinner
📊 **Price Check** — table of key ingredients for today's recipes + staples (rice, oil, onion). Use | Item | ৳/kg | columns.
🛒 **Shopping List** — quantities needed for ${activeLunchCount} lunch + ${activeDinnerCount} dinner pax, with estimated total cost.
💡 **Tip** — one money-saving tip for today.
${searchResult.ok ? '🔗 **Sources** — clickable Markdown links `[Title](url)` for the live prices cited.' : ''}

No intros, no filler. Straight to the data.`,
      })
    } else {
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
        text:
          action === 'roommate_chat_mention'
            ? searchQueryMessage || message || ''
            : message || '',
      })
    }

    const aiResult = await generateWithFallback({
      config: routeConfig,
      systemPrompt: messContextPrompt,
      turns,
      hasExternalSearchContext: searchResult.ok,
      options: isActionCommand
        ? {
            responseMimeType: 'application/json',
            temperature: 0.2,
            allowUngroundedFallbackSuffix: false,
          }
        : action === 'roommate_chat_mention'
          ? {
              maxOutputTokens: 520,
            }
          : undefined,
    })

    if (aiResult.rerouted) {
      console.warn(
        '[market-assistant] AI request rerouted:',
        JSON.stringify({
          action,
          provider: aiResult.provider,
          model: aiResult.model,
          grounded: aiResult.grounded,
          searchProvider: searchResult.ok ? searchResult.provider : null,
          attempts: aiResult.attempts,
        })
      )
    }

    let responseText = aiResult.text
    let proposedActions: ProposedAiAction[] = []

    if (isActionCommand) {
      const parsedPlan = extractJsonFromAiText<{ replyText?: string; actions?: unknown[] }>(
        aiResult.text
      )
      if (parsedPlan) {
        if (askingUserId && Array.isArray(parsedPlan.actions)) {
          proposedActions = validateAndBuildProposedActions({
            rawActions: parsedPlan.actions,
            askingUserId,
            callerUsername: callerInfo?.username || 'Member',
            callerRole: callerMembershipRole,
            approvedMembers,
            targetDate: dhakaClock.dateStr,
            authoritativeToday: dhakaClock.dateStr,
            dhakaHour: dhakaClock.hour,
          })
        }
        if (typeof parsedPlan.replyText === 'string' && parsedPlan.replyText.trim()) {
          responseText = parsedPlan.replyText.trim()
        } else if (proposedActions.length > 0) {
          responseText =
            'I prepared the action below. Review it and tap **Confirm & Apply** to save.'
        } else {
          responseText =
            'Please specify the meal, date, expense amount, or member so I can prepare an action card.'
        }
      }
    }

    if (requiresMarketSearch && !searchResult.ok && !aiResult.grounded) {
      if (
        !responseText.includes('typical local market') &&
        !responseText.includes('Live Google Search is')
      ) {
        responseText +=
          '\n\n*(Note: Live web price lookup is temporarily unavailable — estimates use your mess expenses and typical local market rates.)*'
      }
    }

    if (action === 'roommate_chat_mention') {
      const { data: savedMessage } = await serviceSupabase
        .from('chat_messages')
        .insert({
          mess_id,
          sender_id: null,
          text: responseText.slice(0, 2000),
          message_type: 'system',
        })
        .select('*')
        .single()

      return new Response(
        JSON.stringify({
          text: responseText,
          savedMessage: savedMessage ?? null,
          provider: aiResult.provider,
          model: aiResult.model,
          grounded: aiResult.grounded || searchResult.ok,
        }),
        {
          status: 200,
          headers: { ...CORS, 'Content-Type': 'application/json' },
        }
      )
    }

    let savedMessageId: string | null = null
    if (action === 'generate_daily_update') {
      const { data: savedRow } = await serviceSupabase
        .from('market_chat_messages')
        .insert({
          mess_id,
          text: responseText,
          is_ai: true,
          is_daily_update: true,
          visibility: 'shared',
          owner_id: null,
        })
        .select('id')
        .maybeSingle()
      savedMessageId = savedRow?.id ?? null
    } else if (message) {
      const { data: savedRow } = await serviceSupabase
        .from('market_chat_messages')
        .insert({
          mess_id,
          text: responseText,
          is_ai: true,
          is_daily_update: false,
          visibility: chatScope,
          owner_id: chatScope === 'personal' ? user!.id : null,
        })
        .select('id')
        .maybeSingle()
      savedMessageId = savedRow?.id ?? null
    }

    return new Response(
      JSON.stringify({
        text: responseText,
        savedMessageId,
        proposed_actions: proposedActions,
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
      JSON.stringify({
        error: 'Failed to process market assistant request. Please try again later.',
      }),
      {
        status: 500,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      }
    )
  }
})
