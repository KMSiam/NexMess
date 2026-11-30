import { describe, expect, it, vi } from 'vitest'
import {
  AiRoutingError,
  buildAiRouteConfigFromEnv,
  DEFAULT_GEMINI_MODELS,
  DEFAULT_OPENROUTER_MODELS,
  generateWithFallback,
  parseEnvList,
  type AiRouteConfig,
} from '../../../supabase/functions/market-assistant/aiRouter.ts'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function makeConfig(overrides: Partial<AiRouteConfig> = {}): AiRouteConfig {
  return {
    geminiKeys: ['gemini-primary'],
    geminiModels: ['gemini-3.5-flash-lite', 'gemini-3-flash-preview'],
    openRouterKeys: ['or-primary'],
    openRouterModels: ['openrouter/free', 'openrouter/auto'],
    siteUrl: 'https://www.nexmess.shop',
    siteName: 'NexMessAI',
    timeoutMs: 5000,
    ...overrides,
  }
}

describe('aiRouter config helpers', () => {
  it('parses and deduplicates multi-source key/model lists', () => {
    expect(parseEnvList('key1, key2\nkey1; key3', 'key2, key4')).toEqual([
      'key1',
      'key2',
      'key3',
      'key4',
    ])
  })

  it('builds default config with primary, fallback, and list keys', () => {
    const env: Record<string, string | undefined> = {
      GEMINI_API_KEY: 'g-1',
      GEMINI_FALLBACK_API_KEY: 'g-2',
      GEMINI_API_KEYS: 'g-2, g-3',
      OPENROUTER_API_KEY: 'or-1',
      OPENROUTER_MODEL: 'meta-llama/llama-3.3-70b-instruct:free',
    }
    const config = buildAiRouteConfigFromEnv((k) => env[k])

    expect(config.geminiKeys).toEqual(['g-1', 'g-2', 'g-3'])
    expect(config.geminiModels).toEqual([...DEFAULT_GEMINI_MODELS])
    expect(config.openRouterKeys).toEqual(['or-1'])
    expect(config.openRouterModels).toEqual([
      'meta-llama/llama-3.3-70b-instruct:free',
      ...DEFAULT_OPENROUTER_MODELS,
    ])
  })

  it('omits paid OpenRouter fallback when OPENROUTER_ALLOW_PAID_FALLBACK=false', () => {
    const env: Record<string, string | undefined> = {
      OPENROUTER_API_KEY: 'or-1',
      OPENROUTER_ALLOW_PAID_FALLBACK: 'false',
    }
    const config = buildAiRouteConfigFromEnv((k) => env[k])
    expect(config.openRouterModels).toEqual(['openrouter/free'])
  })
})

describe('generateWithFallback', () => {
  it('returns grounded Gemini response on primary success without rerouting', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        candidates: [{ content: { parts: [{ text: 'Rice: ৳75/kg' }] } }],
      })
    )

    const result = await generateWithFallback({
      config: makeConfig(),
      systemPrompt: 'System prompt',
      turns: [{ role: 'user', text: 'Rice price?' }],
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result.provider).toBe('gemini')
    expect(result.model).toBe('gemini-3.5-flash-lite')
    expect(result.grounded).toBe(true)
    expect(result.rerouted).toBe(false)
    expect(result.text).toBe('Rice: ৳75/kg')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('models/gemini-3.5-flash-lite:generateContent')
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('gemini-primary')
    const parsedBody = JSON.parse(init.body as string)
    expect(parsedBody.tools).toEqual([{ google_search: {} }])
    expect(parsedBody.generationConfig).toEqual({
      maxOutputTokens: 1024,
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
    })
  })

  it('uses thinkingBudget=0 when falling back to legacy Gemini 2.5 models', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 404, message: 'Model not found' } }, 404)
      )
      .mockResolvedValueOnce(
        jsonResponse({
          candidates: [{ content: { parts: [{ text: '2.5 fallback worked' }] } }],
        })
      )

    const result = await generateWithFallback({
      config: makeConfig({ geminiModels: ['gemini-3.5-flash-lite', 'gemini-2.5-flash'] }),
      systemPrompt: 'Sys',
      turns: [{ role: 'user', text: 'Hi' }],
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result.model).toBe('gemini-2.5-flash')
    const [, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit]
    expect(JSON.parse(init.body as string).generationConfig).toEqual({
      maxOutputTokens: 1024,
      thinkingConfig: { thinkingBudget: 0 },
    })
  })

  it('skips thought parts from Gemini 3 thinking responses', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        candidates: [
          {
            content: {
              parts: [
                { text: 'internal reasoning', thought: true },
                { text: 'Final answer' },
              ],
            },
          },
        ],
      })
    )

    const result = await generateWithFallback({
      config: makeConfig(),
      systemPrompt: 'Sys',
      turns: [{ role: 'user', text: 'Hi' }],
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result.text).toBe('Final answer')
  })

  it('falls back across Gemini models on 404 model-not-found', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 404, message: 'Model not found' } }, 404)
      )
      .mockResolvedValueOnce(
        jsonResponse({
          candidates: [{ content: { parts: [{ text: 'Fallback model worked' }] } }],
        })
      )

    const result = await generateWithFallback({
      config: makeConfig(),
      systemPrompt: 'Sys',
      turns: [{ role: 'user', text: 'Prices?' }],
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result.provider).toBe('gemini')
    expect(result.model).toBe('gemini-3-flash-preview')
    expect(result.grounded).toBe(true)
    expect(result.rerouted).toBe(true)
    expect(result.text).toBe('Fallback model worked')
  })

  it('falls back to ungrounded Gemini when grounded call hits 402 billing exhaustion', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: 402, status: 'RESOURCE_EXHAUSTED', message: 'Prepayment depleted' } },
          402
        )
      )
      .mockResolvedValueOnce(
        jsonResponse({
          candidates: [{ content: { parts: [{ text: 'Estimated prices' }] } }],
        })
      )

    const result = await generateWithFallback({
      config: makeConfig(),
      systemPrompt: 'Sys',
      turns: [{ role: 'user', text: 'Prices?' }],
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result.provider).toBe('gemini')
    expect(result.grounded).toBe(false)
    expect(result.rerouted).toBe(true)
    expect(result.text).toBe('Estimated prices')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('reroutes automatically to OpenRouter when Gemini quota/credits finish', async () => {
    const fetchMock = vi
      .fn()
      // Grounded Gemini 429
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }, 429)
      )
      // Ungrounded Gemini 402
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 402, status: 'RESOURCE_EXHAUSTED' } }, 402)
      )
      // OpenRouter succeeds and strips <think> tags
      .mockResolvedValueOnce(
        jsonResponse({
          choices: [
            {
              message: {
                content: '<think>checking Dhaka prices</think>\nOnion: ৳55/kg',
              },
            },
          ],
        })
      )

    const result = await generateWithFallback({
      config: makeConfig(),
      systemPrompt: 'Mess context',
      turns: [
        { role: 'assistant', text: 'Previous update' },
        { role: 'user', text: 'Onion price today?' },
      ],
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result.provider).toBe('openrouter')
    expect(result.model).toBe('openrouter/free')
    expect(result.grounded).toBe(false)
    expect(result.rerouted).toBe(true)
    expect(result.text).toBe('Onion: ৳55/kg')

    const [orUrl, orInit] = fetchMock.mock.calls[2] as unknown as [string, RequestInit]
    expect(orUrl).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect((orInit.headers as Record<string, string>).Authorization).toBe('Bearer or-primary')
    const orBody = JSON.parse(orInit.body as string)
    expect(orBody.model).toBe('openrouter/free')
    expect(orBody.max_tokens).toBe(2048)
    expect(orBody.messages[0].role).toBe('system')
    expect(orBody.messages[1]).toEqual({ role: 'assistant', content: 'Previous update' })
    expect(orBody.messages[2]).toEqual({ role: 'user', content: 'Onion price today?' })
  })

  it('falls back to backup Gemini key before OpenRouter when configured', async () => {
    const fetchMock = vi
      .fn()
      // Key 1 invalid (401) -> skips ungrounded on key 1 immediately
      .mockResolvedValueOnce(jsonResponse({ error: { code: 401, message: 'Invalid key' } }, 401))
      // Key 2 succeeds grounded
      .mockResolvedValueOnce(
        jsonResponse({
          candidates: [{ content: { parts: [{ text: 'Backup Gemini worked' }] } }],
        })
      )

    const result = await generateWithFallback({
      config: makeConfig({ geminiKeys: ['bad-key', 'good-gemini-key'] }),
      systemPrompt: 'Sys',
      turns: [{ role: 'user', text: 'Hi' }],
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result.provider).toBe('gemini')
    expect(result.grounded).toBe(true)
    expect(result.text).toBe('Backup Gemini worked')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('reroutes to OpenRouter on Gemini network failure and falls over OpenRouter models', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network down'))
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'Rate limited' } }, 429))
      .mockResolvedValueOnce(
        jsonResponse({
          choices: [{ message: { content: 'Served by auto fallback' } }],
        })
      )

    const result = await generateWithFallback({
      config: makeConfig(),
      systemPrompt: 'Sys',
      turns: [{ role: 'user', text: 'Budget check' }],
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result.provider).toBe('openrouter')
    expect(result.model).toBe('openrouter/auto')
    expect(result.text).toBe('Served by auto fallback')
  })

  it('works with OpenRouter alone when no Gemini keys are configured', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        choices: [{ message: { content: 'OpenRouter only response' } }],
      })
    )

    const result = await generateWithFallback({
      config: makeConfig({ geminiKeys: [] }),
      systemPrompt: 'Sys',
      turns: [{ role: 'user', text: 'Hi' }],
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result.provider).toBe('openrouter')
    expect(result.text).toBe('OpenRouter only response')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('throws AiRoutingError with non-secret attempt details when all providers fail', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ error: { message: 'Quota finished' } }, 429))

    await expect(
      generateWithFallback({
        config: makeConfig({ geminiModels: ['gemini-3.5-flash-lite'] }),
        systemPrompt: 'Sys',
        turns: [{ role: 'user', text: 'Hi' }],
        fetchImpl: fetchMock as unknown as typeof fetch,
      })
    ).rejects.toThrowError(AiRoutingError)

    try {
      await generateWithFallback({
        config: makeConfig({ geminiModels: ['gemini-3.5-flash-lite'] }),
        systemPrompt: 'Sys',
        turns: [{ role: 'user', text: 'Hi' }],
        fetchImpl: fetchMock as unknown as typeof fetch,
      })
    } catch (err) {
      const routingErr = err as AiRoutingError
      expect(routingErr.attempts.length).toBe(4)
      expect(JSON.stringify(routingErr.attempts)).not.toContain('gemini-primary')
      expect(JSON.stringify(routingErr.attempts)).not.toContain('or-primary')
    }
  })
})
