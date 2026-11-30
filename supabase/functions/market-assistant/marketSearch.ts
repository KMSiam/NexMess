import { parseEnvList } from './aiRouter.ts'

export interface MarketSearchConfig {
  exaKeys: string[]
  tavilyKeys: string[]
  cacheTtlMs?: number
  timeoutMs?: number
}

export interface SearchAttemptSummary {
  provider: 'exa' | 'tavily'
  mode: string
  ok: boolean
  status?: number
  reason?: string
}

export interface CachedSearchEntry {
  cacheKey: string
  location: string
  query: string
  provider: 'exa' | 'tavily'
  summary: string
  expiresAt: string
}

export interface SearchCacheStore {
  get: (cacheKey: string) => Promise<CachedSearchEntry | null>
  set: (entry: CachedSearchEntry) => Promise<void>
}

export type MarketSearchResult =
  | {
      ok: true
      provider: 'exa' | 'tavily'
      context: string
      cached: boolean
      query: string
      attempts: SearchAttemptSummary[]
    }
  | {
      ok: false
      skipped?: boolean
      query?: string
      attempts: SearchAttemptSummary[]
    }

const DEFAULT_CACHE_TTL_MS = 6 * 60 * 60 * 1000 // 6 hours
const DEFAULT_SEARCH_TIMEOUT_MS = 8_000
const MAX_SNIPPET_TOTAL_CHARS = 2200

const memoryCache = new Map<string, CachedSearchEntry>()

export function clearMemorySearchCache(): void {
  memoryCache.clear()
}

export function buildSearchConfigFromEnv(
  getEnv: (key: string) => string | undefined
): MarketSearchConfig {
  return {
    exaKeys: parseEnvList(
      getEnv('EXA_API_KEY'),
      getEnv('EXA_FALLBACK_API_KEY'),
      getEnv('EXA_API_KEYS')
    ),
    tavilyKeys: parseEnvList(
      getEnv('TAVILY_API_KEY'),
      getEnv('TAVILY_FALLBACK_API_KEY'),
      getEnv('TAVILY_API_KEYS')
    ),
    cacheTtlMs: DEFAULT_CACHE_TTL_MS,
    timeoutMs: DEFAULT_SEARCH_TIMEOUT_MS,
  }
}

const PRICE_OR_BAZAAR_PATTERN =
  /\b(price|prices|cost|rate|rates|market|grocery|groceries|shopping|list|deal|deals|cheap|cheapest|buy|news|update|updates|headline|latest|rice|chicken|broiler|egg|eggs|fish|beef|mutton|meat|oil|soybean|onion|potato|garlic|ginger|lentil|dal|vegetable|vegetables|tomato|chili|spice|spices|flour|milk|sugar|salt|tea|fruit|fruits|estimate|report)\b|\bbazar\b|\bbazaar\b(?!\s+(?:duty|schedule|roster|budget))|দাম|দর|বাজার দর|ফর্দ|কেনা|সস্তা|খবর|সংবাদ|আপডেট|চাল|মুরগি|ডিম|মাছ|গরু|মাংস|তেল|পেঁয়াজ|পেঁয়াজ|আলু|সবজি|ডাল|রসুন|আদা|টমেটো|রেট|dam|dim|murgi|chal|tel|sobji|mach|peyaj|alu|goru/i

const INTERNAL_MESS_ONLY_PATTERN =
  /\b(meal|meals|koyta|koita|hoysilo|hoise|bazaar\s+(?:duty|schedule|roster|budget)|schedule|roster|deposit|balance|fixed\s+cost|spending|spent|expense|expenses|member|members|notice|routine|developer|creator|founder|author|made\s+this|built\s+this|developed\s+this|created\s+this|who\s+are\s+you|about\s+nexmess|github|linkedin|portfolio)\b|আমার মিল|মিল সংখ্যা|মোট মিল|জমা|ব্যালেন্স|খরচ|ডিউটি|সদস্য|কে\s*বানিয়েছে|কে\s*তৈরি|ডেভেলপার|নির্মাতা/i

/**
 * Determines whether a request needs external web search (saving search credits on internal mess stats).
 */
export function needsMarketSearch(
  action: 'chat' | 'generate_daily_update',
  message?: string
): boolean {
  if (action === 'generate_daily_update') return true
  const trimmed = (message ?? '').trim()
  if (!trimmed) return false

  if (PRICE_OR_BAZAAR_PATTERN.test(trimmed)) return true
  if (INTERNAL_MESS_ONLY_PATTERN.test(trimmed)) return false
  return true
}

/**
 * Collapses street-level addresses ("337 East Nakhalpara, Tejgaon, Dhaka") to city/area
 * ("Tejgaon, Dhaka") for cleaner local price results and shared cache hits across nearby messes.
 */
export function extractSearchArea(location: string): string {
  const parts = location
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)

  if (parts.length >= 3) {
    return parts.slice(-2).join(', ')
  }
  return parts.join(', ') || location.trim()
}

export function buildMarketSearchPlan(params: {
  action: 'chat' | 'generate_daily_update'
  location: string
  targetDate: string
  message?: string
}): { cacheKey: string; query: string; area: string } {
  const area = extractSearchArea(params.location)
  const normArea = area.toLowerCase().replace(/[^a-z0-9\u0980-\u09ff]+/g, '_')
  const year = params.targetDate.slice(0, 4)
  const msg = (params.message ?? '').trim()
  const lower = msg.toLowerCase()

  if (
    params.action === 'generate_daily_update' ||
    /daily price report|shopping list|বাজার দর রিপোর্ট|বাজারের ফর্দ/i.test(msg)
  ) {
    return {
      area,
      cacheKey: `v2:${normArea}:${params.targetDate}:daily_staples`,
      query: `today retail grocery market price rice chicken egg onion potato cooking oil in ${area} ${year}`,
    }
  }

  if (/best deals|cheapest|সবচেয়ে কম|দাম কম/i.test(lower)) {
    return {
      area,
      cacheKey: `v2:${normArea}:${params.targetDate}:deals`,
      query: `cheapest grocery bazaar price egg broiler chicken vegetables today in ${area} ${year}`,
    }
  }

  const normalizedTopic = lower
    .replace(/[^a-z0-9\u0980-\u09ff\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90)

  const topicKey = normalizedTopic.replace(/\s+/g, '_').slice(0, 48) || 'general'
  return {
    area,
    cacheKey: `v2:${normArea}:${params.targetDate}:q_${topicKey}`,
    query: `today retail grocery market price ${normalizedTopic} in ${area} ${year}`.trim(),
  }
}

function truncateContext(lines: string[]): string {
  const output: string[] = []
  let total = 0
  for (const line of lines) {
    const clean = line.replace(/\s+/g, ' ').trim()
    if (!clean) continue
    if (total + clean.length + 1 > MAX_SNIPPET_TOTAL_CHARS) {
      if (output.length === 0) {
        output.push(clean.slice(0, MAX_SNIPPET_TOTAL_CHARS - 3) + '...')
      }
      break
    }
    output.push(clean)
    total += clean.length + 1
  }
  return output.join('\n')
}

async function fetchJsonWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ ok: true; status: number; data: unknown } | { ok: false; status?: number; reason: string }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal })
    if (!response.ok) {
      const errText = await response.text().catch(() => '')
      const reason =
        response.status === 402 || response.status === 429 || /credit|quota|limit/i.test(errText)
          ? `quota_or_limit_${response.status}`
          : response.status === 401 || response.status === 403
            ? `auth_${response.status}`
            : `http_${response.status}`
      return { ok: false, status: response.status, reason }
    }
    const data = await response.json().catch(() => null)
    return { ok: true, status: response.status, data }
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError'
    return { ok: false, reason: isAbort ? 'timeout' : 'network_error' }
  } finally {
    clearTimeout(timer)
  }
}

function sanitizeHttpUrl(raw?: string): string {
  if (!raw || typeof raw !== 'string') return ''
  try {
    const parsed = new URL(raw.trim())
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return ''
    return parsed.toString()
  } catch {
    return ''
  }
}

function formatSourceLabel(title: string, rawUrl?: string): string {
  const cleanTitle = title.replace(/[\[\]]/g, '').trim() || 'Market source'
  const safeUrl = sanitizeHttpUrl(rawUrl)
  return safeUrl ? `[${cleanTitle}](${safeUrl})` : cleanTitle
}

function formatExaResults(payload: unknown): string {
  const results = (
    payload as {
      results?: Array<{
        title?: string
        url?: string
        publishedDate?: string
        highlights?: string[]
        text?: string
      }>
    }
  )?.results

  if (!Array.isArray(results) || results.length === 0) return ''

  const lines: string[] = []
  for (const item of results.slice(0, 5)) {
    const title = (item.title || '').trim()
    const snippetSource =
      Array.isArray(item.highlights) && item.highlights.length > 0
        ? item.highlights.join(' | ')
        : item.text || ''
    const snippet = snippetSource.replace(/\s+/g, ' ').trim().slice(0, 340)
    if (!title && !snippet) continue

    const dateTag = item.publishedDate ? ` (${item.publishedDate.slice(0, 10)})` : ''
    const sourceLabel = formatSourceLabel(title || 'Market listing', item.url)
    lines.push(`- ${sourceLabel}${dateTag}: ${snippet}`)
  }

  return truncateContext(lines)
}

function formatTavilyResults(payload: unknown): string {
  const typed = payload as {
    answer?: string
    results?: Array<{ title?: string; url?: string; content?: string }>
  } | null

  const lines: string[] = []
  if (typed?.answer && typeof typed.answer === 'string') {
    lines.push(`- Summary: ${typed.answer.trim().slice(0, 380)}`)
  }
  if (Array.isArray(typed?.results)) {
    for (const item of typed.results.slice(0, 4)) {
      const title = (item.title || '').trim()
      const content = (item.content || '').replace(/\s+/g, ' ').trim().slice(0, 280)
      if (!title && !content) continue
      const sourceLabel = formatSourceLabel(title || 'Source', item.url)
      lines.push(`- ${sourceLabel}: ${content}`)
    }
  }

  return truncateContext(lines)
}

async function searchWithExa(
  fetchImpl: typeof fetch,
  apiKey: string,
  query: string,
  timeoutMs: number,
  attempts: SearchAttemptSummary[]
): Promise<string | null> {
  for (const searchType of ['lite', 'auto'] as const) {
    const res = await fetchJsonWithTimeout(
      fetchImpl,
      'https://api.exa.ai/search',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
        },
        body: JSON.stringify({
          query,
          type: searchType,
          numResults: 5,
          contents: {
            highlights: true,
          },
        }),
      },
      timeoutMs
    )

    if (!res.ok) {
      attempts.push({
        provider: 'exa',
        mode: searchType,
        ok: false,
        status: res.status,
        reason: res.reason,
      })
      // Only fall back from lite -> auto if endpoint rejects search type (400)
      if (res.status === 400 && searchType === 'lite') {
        continue
      }
      return null
    }

    const formatted = formatExaResults(res.data)
    if (formatted) {
      attempts.push({ provider: 'exa', mode: searchType, ok: true, status: res.status })
      return formatted
    }

    attempts.push({
      provider: 'exa',
      mode: searchType,
      ok: false,
      status: res.status,
      reason: 'empty_results',
    })
    if (searchType === 'lite') continue
    return null
  }

  return null
}

async function searchWithTavily(
  fetchImpl: typeof fetch,
  apiKey: string,
  query: string,
  timeoutMs: number,
  attempts: SearchAttemptSummary[]
): Promise<string | null> {
  const res = await fetchJsonWithTimeout(
    fetchImpl,
    'https://api.tavily.com/search',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        search_depth: 'basic',
        max_results: 5,
        include_answer: true,
      }),
    },
    timeoutMs
  )

  if (!res.ok) {
    attempts.push({
      provider: 'tavily',
      mode: 'basic',
      ok: false,
      status: res.status,
      reason: res.reason,
    })
    return null
  }

  const formatted = formatTavilyResults(res.data)
  if (formatted) {
    attempts.push({ provider: 'tavily', mode: 'basic', ok: true, status: res.status })
    return formatted
  }

  attempts.push({
    provider: 'tavily',
    mode: 'basic',
    ok: false,
    status: res.status,
    reason: 'empty_results',
  })
  return null
}

/**
 * Fetches live local market context using:
 * 1. L1 Memory Cache -> L2 Persistent Cache (Supabase)
 * 2. Exa Search API (`type: 'lite'` / `'auto'`) across configured keys
 * 3. Tavily Search API fallback across configured keys
 */
export async function searchMarketPrices(params: {
  config: MarketSearchConfig
  action: 'chat' | 'generate_daily_update'
  location: string
  targetDate: string
  message?: string
  cacheStore?: SearchCacheStore
  fetchImpl?: typeof fetch
  nowMs?: number
}): Promise<MarketSearchResult> {
  const {
    config,
    action,
    location,
    targetDate,
    message,
    cacheStore,
    fetchImpl = fetch,
    nowMs = Date.now(),
  } = params

  if (!needsMarketSearch(action, message)) {
    return { ok: false, skipped: true, attempts: [] }
  }

  if (config.exaKeys.length === 0 && config.tavilyKeys.length === 0) {
    return { ok: false, skipped: true, attempts: [] }
  }

  const plan = buildMarketSearchPlan({ action, location, targetDate, message })
  const timeoutMs = config.timeoutMs ?? DEFAULT_SEARCH_TIMEOUT_MS
  const cacheTtlMs = config.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS

  // Check L1 in-memory cache
  const memHit = memoryCache.get(plan.cacheKey)
  if (memHit && Date.parse(memHit.expiresAt) > nowMs) {
    return {
      ok: true,
      provider: memHit.provider,
      context: memHit.summary,
      cached: true,
      query: plan.query,
      attempts: [],
    }
  }

  // Check L2 persistent cache
  if (cacheStore) {
    try {
      const dbHit = await cacheStore.get(plan.cacheKey)
      if (dbHit && Date.parse(dbHit.expiresAt) > nowMs && dbHit.summary.trim()) {
        memoryCache.set(plan.cacheKey, dbHit)
        return {
          ok: true,
          provider: dbHit.provider,
          context: dbHit.summary,
          cached: true,
          query: plan.query,
          attempts: [],
        }
      }
    } catch (err) {
      console.warn('[market-search] Cache read failed, continuing live search:', err)
    }
  }

  const attempts: SearchAttemptSummary[] = []
  let provider: 'exa' | 'tavily' | null = null
  let summary: string | null = null

  // Primary: Exa
  for (const exaKey of config.exaKeys) {
    summary = await searchWithExa(fetchImpl, exaKey, plan.query, timeoutMs, attempts)
    if (summary) {
      provider = 'exa'
      break
    }
  }

  // Fallback: Tavily
  if (!summary) {
    for (const tavilyKey of config.tavilyKeys) {
      summary = await searchWithTavily(fetchImpl, tavilyKey, plan.query, timeoutMs, attempts)
      if (summary) {
        provider = 'tavily'
        break
      }
    }
  }

  if (!summary || !provider) {
    return { ok: false, query: plan.query, attempts }
  }

  const entry: CachedSearchEntry = {
    cacheKey: plan.cacheKey,
    location: plan.area,
    query: plan.query,
    provider,
    summary,
    expiresAt: new Date(nowMs + cacheTtlMs).toISOString(),
  }

  memoryCache.set(plan.cacheKey, entry)
  if (cacheStore) {
    try {
      await cacheStore.set(entry)
    } catch (err) {
      console.warn('[market-search] Cache write failed:', err)
    }
  }

  return {
    ok: true,
    provider,
    context: summary,
    cached: false,
    query: plan.query,
    attempts,
  }
}
