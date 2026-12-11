import { describe, expect, it, vi } from 'vitest'
import {
  extractJsonFromAiText,
  generateWithFallback,
  AiRoutingError,
  type AiRouteConfig,
} from '../../../supabase/functions/market-assistant/aiRouter.ts'
import {
  isSupportedVoiceMimeType,
  normalizeExpenseCategory,
  sanitizeParsedVoiceBazaar,
} from '../../../supabase/functions/market-assistant/voiceBazaar.ts'
import {
  detectActionIntent,
  isValidIsoDate,
  validateAndBuildProposedActions,
} from '../../../supabase/functions/market-assistant/actionPlanner.ts'
import {
  normalizePdfAiSummary,
  sanitizeWinAnsiAscii,
} from '../../../supabase/functions/market-assistant/pdfSummary.ts'
import {
  detectRoommateAiMention,
  stripRoommateAiMention,
} from '../../../supabase/functions/market-assistant/roommateChat.ts'
import {
  checkDemoRateLimit,
  clearDemoRateLimitForTest,
  DEMO_MAX_PER_IP,
  extractTrustedClientIp,
} from '../../../supabase/functions/market-assistant/publicDemo.ts'
import { buildDeterministicPdfSummary } from '../pdfAiSummary'
import type { ReportData } from '../reportSettlements'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function makeConfig(overrides: Partial<AiRouteConfig> = {}): AiRouteConfig {
  return {
    geminiKeys: ['gemini-primary'],
    geminiModels: ['gemini-3.5-flash-lite'],
    openRouterKeys: ['or-primary'],
    openRouterModels: ['openrouter/free'],
    enableGeminiSearchGrounding: false,
    timeoutMs: 5000,
    ...overrides,
  }
}

describe('aiRouter multimodal and structured JSON extensions', () => {
  it('parses fenced and inline JSON objects safely', () => {
    expect(extractJsonFromAiText('```json\n{"amount": 420}\n```')).toEqual({ amount: 420 })
    expect(extractJsonFromAiText('Here is the result: {"ok": true} done.')).toEqual({ ok: true })
    expect(extractJsonFromAiText('no json here')).toBeNull()
  })

  it('sends inlineMedia to Gemini and skips OpenRouter fallback when audio bytes are attached', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        candidates: [{ content: { parts: [{ text: '{"amount": 500}' }] } }],
      })
    )

    const result = await generateWithFallback({
      config: makeConfig({ enableGeminiSearchGrounding: true }),
      systemPrompt: 'Parse voice',
      turns: [
        {
          role: 'user',
          text: 'Transcribe',
          inlineMedia: [{ mimeType: 'audio/webm', data: 'QUJD' }],
        },
      ],
      options: {
        responseMimeType: 'application/json',
        allowUngroundedFallbackSuffix: false,
      },
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result.provider).toBe('gemini')
    expect(result.grounded).toBe(false)
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    const payload = JSON.parse(String(init.body))
    expect(payload.generationConfig.responseMimeType).toBe('application/json')
    expect(payload.contents[0].parts[1]).toEqual({
      inlineData: { mimeType: 'audio/webm', data: 'QUJD' },
    })

    // When Gemini fails and inlineMedia is present, OpenRouter must NOT be called with missing audio
    const failFetch = vi.fn(async () => jsonResponse({ error: 'quota' }, 429))
    await expect(
      generateWithFallback({
        config: makeConfig(),
        systemPrompt: 'Parse voice',
        turns: [
          {
            role: 'user',
            text: 'Audio',
            inlineMedia: [{ mimeType: 'audio/webm', data: 'QUJD' }],
          },
        ],
        fetchImpl: failFetch as unknown as typeof fetch,
      })
    ).rejects.toBeInstanceOf(AiRoutingError)
    expect(failFetch).toHaveBeenCalledTimes(1)
  })
})

describe('Voice-to-Bazaar parser helpers', () => {
  it('normalizes expense categories and audio mime types', () => {
    expect(normalizeExpenseCategory('kacha bazar')).toBe('bazaar')
    expect(normalizeExpenseCategory('wifi')).toBe('internet')
    expect(normalizeExpenseCategory('moyla')).toBe('waste')
    expect(normalizeExpenseCategory('GAS')).toBe('gas')
    expect(isSupportedVoiceMimeType('audio/webm;codecs=opus')).toBe(true)
    expect(isSupportedVoiceMimeType('audio/mp4')).toBe(true)
    expect(isSupportedVoiceMimeType('image/png')).toBe(false)
  })

  it('auto-sums item prices when total amount is omitted and cleans transcript', () => {
    const parsed = sanitizeParsedVoiceBazaar(
      {
        transcript: 'murgi 2 kg 440 taka, peyaj 2 kg 110 taka, dim 1 hali 52 taka',
        category: 'grocery',
        items: [
          { name: 'Broiler Chicken', qty: '2 kg', price: 440 },
          { name: 'Onion', qty: '2 kg', price: 110 },
          { name: 'Eggs', qty: '4 pcs', price: 52 },
        ],
      },
      ''
    )

    expect(parsed).not.toBeNull()
    expect(parsed?.amount).toBe(602)
    expect(parsed?.category).toBe('bazaar')
    expect(parsed?.items).toHaveLength(3)
    expect(parsed?.description).toContain('Broiler Chicken 2 kg')
    expect(parsed?.confidence).toBe('high')
  })
})

describe('Natural-Language Action Co-Pilot', () => {
  const members = [
    { user_id: 'u-1', username: 'Siam', role: 'manager', status: 'approved' },
    { user_id: 'u-2', username: 'Rafi', role: 'member', status: 'approved' },
  ]

  it('distinguishes imperative commands from normal Q&A across EN, Banglish, and BN', () => {
    expect(detectActionIntent('Turn off my lunch tomorrow')).toBe(true)
    expect(detectActionIntent('Add 2 guests for dinner today')).toBe(true)
    expect(detectActionIntent('ajk rater meal ta add koro')).toBe(true)
    expect(detectActionIntent('kal dupurer lunch off koro')).toBe(true)
    expect(detectActionIntent('Log 650 taka bazaar for chicken')).toBe(true)
    expect(detectActionIntent('কালকে আমার মিল বন্ধ করে দাও')).toBe(true)
    expect(detectActionIntent('Assign Rafi for bazaar duty tomorrow')).toBe(true)

    expect(detectActionIntent('How many meals did I eat this month?')).toBe(false)
    expect(detectActionIntent('ajk rater meal ki?')).toBe(false)
    expect(detectActionIntent("What is today's chicken price in Dhanmondi?")).toBe(false)
    expect(detectActionIntent('Who is on bazaar duty tomorrow?')).toBe(false)
  })

  it('enforces meal cut-offs and manager permissions cleanly', () => {
    // Non-manager trying to turn off today's lunch after 10 AM (hour 11) -> blocked
    const blockedLunch = validateAndBuildProposedActions({
      rawActions: [{ type: 'toggle_meal', date: '2026-12-11', lunch: false }],
      askingUserId: 'u-2',
      callerUsername: 'Rafi',
      callerRole: 'member',
      approvedMembers: members,
      targetDate: '2026-12-11',
      dhakaHour: 11,
    })
    expect(blockedLunch).toHaveLength(1)
    expect(blockedLunch[0].status).toBe('blocked')
    expect(blockedLunch[0].blockReason).toContain('10:00 AM')

    // Non-manager turning off tomorrow's lunch -> ready
    const tomorrowLunch = validateAndBuildProposedActions({
      rawActions: [{ type: 'toggle_meal', date: '2026-12-12', lunch: false, guest_dinner: 2 }],
      askingUserId: 'u-2',
      callerUsername: 'Rafi',
      callerRole: 'member',
      approvedMembers: members,
      targetDate: '2026-12-11',
      dhakaHour: 11,
    })
    expect(tomorrowLunch[0].status).toBe('ready')
    if (tomorrowLunch[0].type === 'toggle_meal') {
      expect(tomorrowLunch[0].payload.isOverride).toBe(false)
      expect(tomorrowLunch[0].payload.guest_dinner).toBe(2)
    }

    // Non-manager posting notice or assigning bazaar -> blocked
    const blockedAdmin = validateAndBuildProposedActions({
      rawActions: [
        { type: 'post_notice', message: 'Pay rent tomorrow' },
        { type: 'assign_bazaar', username: 'Siam', assigned_date: '2026-12-12' },
      ],
      askingUserId: 'u-2',
      callerUsername: 'Rafi',
      callerRole: 'member',
      approvedMembers: members,
      targetDate: '2026-12-11',
      dhakaHour: 9,
    })
    expect(blockedAdmin.every((a) => a.status === 'blocked')).toBe(true)

    // Manager assigning bazaar and overriding today's lunch -> ready
    const managerActions = validateAndBuildProposedActions({
      rawActions: [
        { type: 'toggle_meal', target_username: 'Rafi', date: '2026-12-11', lunch: true },
        { type: 'assign_bazaar', username: 'Rafi', assigned_date: '2026-12-12' },
        { type: 'add_expense', amount: 850, category: 'bazaar', description: 'Fish and veg' },
      ],
      askingUserId: 'u-1',
      callerUsername: 'Siam',
      callerRole: 'manager',
      approvedMembers: members,
      targetDate: '2026-12-11',
      dhakaHour: 13,
    })
    expect(managerActions).toHaveLength(3)
    expect(managerActions.every((a) => a.status === 'ready')).toBe(true)
    if (managerActions[0].type === 'toggle_meal') {
      expect(managerActions[0].payload.isOverride).toBe(true)
      expect(managerActions[0].payload.targetUserId).toBe('u-2')
    }
  })

  it('uses authoritativeToday instead of spoofed client targetDate for cutoff and past-date checks', () => {
    const spoofedPastClientDate = validateAndBuildProposedActions({
      rawActions: [
        { type: 'toggle_meal', date: '2026-12-11', lunch: false },
        { type: 'toggle_meal', date: '2026-12-10', dinner: true },
      ],
      askingUserId: 'u-2',
      callerUsername: 'Rafi',
      callerRole: 'member',
      approvedMembers: members,
      targetDate: '2026-12-01',
      authoritativeToday: '2026-12-11',
      dhakaHour: 11,
    })

    expect(spoofedPastClientDate).toHaveLength(2)
    expect(spoofedPastClientDate[0].status).toBe('blocked')
    expect(spoofedPastClientDate[0].blockReason).toContain('10:00 AM')
    expect(spoofedPastClientDate[1].status).toBe('blocked')
    expect(spoofedPastClientDate[1].blockReason).toContain('Past date')

    const spoofedBazaarPast = validateAndBuildProposedActions({
      rawActions: [{ type: 'assign_bazaar', username: 'Rafi', assigned_date: '2026-12-05' }],
      askingUserId: 'u-1',
      callerUsername: 'Siam',
      callerRole: 'manager',
      approvedMembers: members,
      targetDate: '2026-12-01',
      authoritativeToday: '2026-12-11',
      dhakaHour: 9,
    })
    expect(spoofedBazaarPast).toHaveLength(1)
    expect(spoofedBazaarPast[0].status).toBe('blocked')
    expect(spoofedBazaarPast[0].blockReason).toContain('past date')
  })
})

describe('PDF Executive Summary helpers', () => {
  it('sanitizes non-ASCII symbols into WinAnsi-safe text', () => {
    expect(sanitizeWinAnsiAscii('Total ৳12,400 — Surplus 🚀')).toBe('Total Tk 12,400 - Surplus')
    const normalized = normalizePdfAiSummary({
      headline: 'November ended at ৳58/meal 🎉',
      bullets: ['Bazaar spent ৳15,000', 'All dues settled ✅'],
      recommendation: 'Keep deposits updated before 5th.',
    })
    expect(normalized).not.toBeNull()
    expect(normalized?.headline).toBe('November ended at Tk 58/meal')
    expect(normalized?.bullets).toEqual(['Bazaar spent Tk 15,000', 'All dues settled'])
    expect(normalized?.source).toBe('ai')
  })

  it('builds a deterministic fallback summary accurately', () => {
    const sampleReport: ReportData = {
      messName: 'Test Mess',
      month: '2026-11',
      totalExpenses: 12000,
      totalDeposits: 20000,
      totalFixed: 6000,
      mealRate: 60,
      totalMeals: 200,
      financeMembersCount: 4,
      members: [],
      fixedCosts: [],
      settlements: [{ from: 'Rafi', to: 'Mess Treasury/Manager', amount: 500 }],
      dailyExpenses: [{ date: '2026-11-10', category: 'bazaar', description: 'Rice & Meat', amount: 4200 }],
    }
    const fallback = buildDeterministicPdfSummary(sampleReport)
    expect(fallback.source).toBe('deterministic')
    expect(fallback.headline).toContain('Tk 60.00/meal')
    expect(fallback.bullets).toHaveLength(3)
  })
})

describe('Roommate Chat @ai and Public Demo rate limits', () => {
  it('detects and strips @ai and @nexmess mentions accurately', () => {
    expect(detectRoommateAiMention('@ai who is on bazaar duty?')).toBe(true)
    expect(detectRoommateAiMention('Hey @nexmess check my meal count')).toBe(true)
    expect(detectRoommateAiMention('email me at foo@ai.com')).toBe(false)
    expect(stripRoommateAiMention('@ai: check chicken price')).toBe('check chicken price')
  })

  it('enforces per-IP sliding window limit for public landing demo', () => {
    clearDemoRateLimitForTest()
    const baseTime = 1_700_000_000_000
    for (let i = 0; i < DEMO_MAX_PER_IP; i++) {
      expect(checkDemoRateLimit('203.0.113.5', baseTime + i * 1000)).toBe(true)
    }
    expect(checkDemoRateLimit('203.0.113.5', baseTime + 10_000)).toBe(false)
    // Different IP still allowed
    expect(checkDemoRateLimit('203.0.113.6', baseTime + 10_000)).toBe(true)
  })

  it('rejects impossible ISO calendar dates and blocks invalid action dates', () => {
    expect(isValidIsoDate('2026-12-11')).toBe(true)
    expect(isValidIsoDate('2024-02-29')).toBe(true)
    expect(isValidIsoDate('2026-02-29')).toBe(false)
    expect(isValidIsoDate('2026-02-31')).toBe(false)
    expect(isValidIsoDate('2026-13-01')).toBe(false)
    expect(isValidIsoDate('not-a-date')).toBe(false)

    const members = [{ user_id: 'u-1', username: 'Siam', role: 'manager', status: 'approved' }]
    const actions = validateAndBuildProposedActions({
      rawActions: [
        { type: 'toggle_meal', date: '2026-02-31', lunch: true },
        { type: 'assign_bazaar', username: 'Siam', assigned_date: '2026-02-31' },
        { type: 'toggle_meal', target_username: 'GhostUser', date: '2026-12-12', dinner: true },
      ],
      askingUserId: 'u-1',
      callerUsername: 'Siam',
      callerRole: 'manager',
      approvedMembers: members,
      targetDate: '2026-12-11',
      dhakaHour: 9,
    })

    expect(actions).toHaveLength(3)
    expect(actions.every((a) => a.status === 'blocked')).toBe(true)
  })

  it('ignores spoofable cf-connecting-ip and leftmost x-forwarded-for client headers', () => {
    const spoofedHeaders = new Headers({
      'cf-connecting-ip': '198.51.100.99',
      'x-forwarded-for': '203.0.113.1, 10.0.0.5, 198.51.100.42',
    })
    expect(extractTrustedClientIp(spoofedHeaders)).toBe('198.51.100.42')

    const xRealIpHeaders = new Headers({
      'cf-connecting-ip': '198.51.100.99',
      'x-real-ip': '192.0.2.15',
      'x-forwarded-for': '203.0.113.1, 198.51.100.42',
    })
    expect(extractTrustedClientIp(xRealIpHeaders)).toBe('192.0.2.15')
  })
})
