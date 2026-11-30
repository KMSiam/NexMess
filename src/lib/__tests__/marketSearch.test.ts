import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildMarketSearchPlan,
  buildSearchConfigFromEnv,
  clearMemorySearchCache,
  extractSearchArea,
  needsMarketSearch,
  searchMarketPrices,
  type CachedSearchEntry,
  type SearchCacheStore,
} from '../../../supabase/functions/market-assistant/marketSearch.ts'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('marketSearch helpers', () => {
  beforeEach(() => {
    clearMemorySearchCache()
  })

  it('parses Exa and Tavily keys from environment', () => {
    const env: Record<string, string | undefined> = {
      EXA_API_KEY: 'exa-1',
      EXA_API_KEYS: 'exa-1, exa-2',
      TAVILY_API_KEY: 'tav-1',
    }
    const config = buildSearchConfigFromEnv((k) => env[k])
    expect(config.exaKeys).toEqual(['exa-1', 'exa-2'])
    expect(config.tavilyKeys).toEqual(['tav-1'])
  })

  it('skips external web search for internal mess stats/meal-count queries', () => {
    expect(needsMarketSearch('chat', 'june mase amr meal koyta hoysilo?')).toBe(false)
    expect(needsMarketSearch('chat', 'Who is on bazaar duty tomorrow?')).toBe(false)
    expect(needsMarketSearch('chat', 'What is our monthly spending balance?')).toBe(false)
    expect(needsMarketSearch('chat', 'Who developed this website?')).toBe(false)
    expect(needsMarketSearch('chat', 'এই প্ল্যাটফর্মটি কে বানিয়েছে?')).toBe(false)

    expect(needsMarketSearch('generate_daily_update')).toBe(true)
    expect(needsMarketSearch('chat', 'Please generate a new daily price report')).toBe(true)
    expect(needsMarketSearch('chat', 'আজকের ডিম ও মুরগির দাম কত?')).toBe(true)
    expect(needsMarketSearch('chat', 'Create a shopping list for today')).toBe(true)
  })

  it('normalizes street addresses into shared city/area cache keys', () => {
    expect(extractSearchArea('337 East Nakhalpara, Tejgaon, Dhaka')).toBe('Tejgaon, Dhaka')
    expect(extractSearchArea('Dhanmondi, Dhaka')).toBe('Dhanmondi, Dhaka')

    const plan1 = buildMarketSearchPlan({
      action: 'generate_daily_update',
      location: '337 East Nakhalpara, Tejgaon, Dhaka',
      targetDate: '2026-11-30',
    })
    const plan2 = buildMarketSearchPlan({
      action: 'chat',
      location: 'Tejgaon, Dhaka',
      targetDate: '2026-11-30',
      message: 'Please generate a new daily price report for this area',
    })

    expect(plan1.cacheKey).toBe(plan2.cacheKey)
    expect(plan1.query).toContain('Tejgaon, Dhaka')
  })
})

describe('searchMarketPrices fallback and caching', () => {
  beforeEach(() => {
    clearMemorySearchCache()
  })

  it('searches via Exa lite and caches into memory and persistent cache store', async () => {
    const stored = new Map<string, CachedSearchEntry>()
    const cacheStore: SearchCacheStore = {
      get: async (key) => stored.get(key) ?? null,
      set: async (entry) => {
        stored.set(entry.cacheKey, entry)
      },
    }

    const fetchMock = vi.fn(async () =>
      jsonResponse({
        results: [
          {
            title: 'Dhaka Daily Bazaar Rate',
            url: 'https://news.example.com/dhaka-bazaar',
            publishedDate: '2026-11-30T06:00:00Z',
            highlights: ['Broiler chicken ৳185/kg, Farm eggs ৳140/dozen, Local onion ৳65/kg'],
          },
          {
            title: 'Unsafe Source',
            url: 'javascript:alert(1)',
            highlights: ['Rice ৳72/kg'],
          },
        ],
      })
    )

    const first = await searchMarketPrices({
      config: { exaKeys: ['exa-key-1'], tavilyKeys: [] },
      action: 'generate_daily_update',
      location: '337 East Nakhalpara, Tejgaon, Dhaka',
      targetDate: '2026-11-30',
      cacheStore,
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: 1_000_000,
    })

    expect(first.ok).toBe(true)
    if (first.ok) {
      expect(first.provider).toBe('exa')
      expect(first.cached).toBe(false)
      expect(first.context).toContain('[Dhaka Daily Bazaar Rate](https://news.example.com/dhaka-bazaar)')
      expect(first.context).toContain('Broiler chicken ৳185/kg')
      expect(first.context).not.toContain('javascript:')
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(stored.size).toBe(1)

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.exa.ai/search')
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('exa-key-1')
    expect(JSON.parse(init.body as string).type).toBe('lite')

    // Second request hits L1 cache with zero API calls
    const second = await searchMarketPrices({
      config: { exaKeys: ['exa-key-1'], tavilyKeys: [] },
      action: 'chat',
      location: 'Tejgaon, Dhaka',
      targetDate: '2026-11-30',
      message: 'Please generate a new daily price report',
      cacheStore,
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: 1_060_000,
    })

    expect(second.ok).toBe(true)
    if (second.ok) {
      expect(second.cached).toBe(true)
      expect(second.provider).toBe('exa')
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reads from persistent Supabase cache after cold start (empty L1 memory)', async () => {
    const plan = buildMarketSearchPlan({
      action: 'generate_daily_update',
      location: 'Mirpur, Dhaka',
      targetDate: '2026-11-30',
    })

    const cacheStore: SearchCacheStore = {
      get: async (key) =>
        key === plan.cacheKey
          ? {
              cacheKey: key,
              location: 'Mirpur, Dhaka',
              query: plan.query,
              provider: 'exa',
              summary: '- Cached TCB Dhaka report: Miniket rice ৳75/kg',
              expiresAt: new Date(2_000_000).toISOString(),
            }
          : null,
      set: async () => undefined,
    }

    const fetchMock = vi.fn()
    const result = await searchMarketPrices({
      config: { exaKeys: ['exa-1'], tavilyKeys: [] },
      action: 'generate_daily_update',
      location: 'Mirpur, Dhaka',
      targetDate: '2026-11-30',
      cacheStore,
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: 1_000_000,
    })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.cached).toBe(true)
      expect(result.context).toContain('Miniket rice ৳75/kg')
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('falls back from Exa lite -> auto on 400 and then to Tavily when Exa quota runs out', async () => {
    const fetchMock = vi
      .fn()
      // Key 1 lite -> 400 unsupported
      .mockResolvedValueOnce(jsonResponse({ error: 'Unsupported type' }, 400))
      // Key 1 auto -> 429 limit exhausted
      .mockResolvedValueOnce(jsonResponse({ error: 'Monthly credits exhausted' }, 429))
      // Tavily backup succeeds
      .mockResolvedValueOnce(
        jsonResponse({
          answer: 'Soybean oil ৳175/L in Dhaka today',
          results: [
            {
              title: 'Dhaka Market',
              url: 'https://market.example.org/oil',
              content: 'Onion ৳60/kg',
            },
          ],
        })
      )

    const result = await searchMarketPrices({
      config: { exaKeys: ['exa-1'], tavilyKeys: ['tavily-1'] },
      action: 'chat',
      location: 'Dhaka',
      targetDate: '2026-11-30',
      message: 'Soybean oil price today?',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.provider).toBe('tavily')
      expect(result.context).toContain('Soybean oil ৳175/L')
      expect(result.context).toContain('[Dhaka Market](https://market.example.org/oil)')
    }
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('returns ok=false gracefully when all search providers fail (never breaks chat)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'Credits exhausted' }, 402))
      .mockRejectedValueOnce(new Error('Network timeout'))

    const result = await searchMarketPrices({
      config: { exaKeys: ['exa-1'], tavilyKeys: ['tav-1'] },
      action: 'chat',
      location: 'Dhaka',
      targetDate: '2026-11-30',
      message: 'Chicken price today?',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result.ok).toBe(false)
    expect(result.attempts.length).toBe(2)
    expect(JSON.stringify(result.attempts)).not.toContain('exa-1')
    expect(JSON.stringify(result.attempts)).not.toContain('tav-1')
  })
})
