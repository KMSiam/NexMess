export interface InlineMediaPart {
  mimeType: string
  data: string
}

export interface ChatMessageTurn {
  role: 'user' | 'assistant'
  text: string
  inlineMedia?: InlineMediaPart[]
}

export interface AiRouteConfig {
  geminiKeys: string[]
  geminiModels: string[]
  openRouterKeys: string[]
  openRouterModels: string[]
  enableGeminiSearchGrounding?: boolean
  siteUrl?: string
  siteName?: string
  timeoutMs?: number
}

export interface AiAttemptSummary {
  provider: 'gemini' | 'openrouter'
  model: string
  grounded: boolean
  ok: boolean
  status?: number
  reason?: string
}

export interface AiRouteResult {
  text: string
  provider: 'gemini' | 'openrouter'
  model: string
  grounded: boolean
  rerouted: boolean
  attempts: AiAttemptSummary[]
}

export class AiRoutingError extends Error {
  attempts: AiAttemptSummary[]

  constructor(message: string, attempts: AiAttemptSummary[]) {
    super(message)
    this.name = 'AiRoutingError'
    this.attempts = attempts
  }
}

export const DEFAULT_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.6-flash',
  'gemini-2.5-flash',
] as const

export const DEFAULT_OPENROUTER_MODELS = ['openrouter/free'] as const

const DEFAULT_TIMEOUT_MS = 20_000
const DEFAULT_GEMINI_MAX_OUTPUT_TOKENS = 1024
const DEFAULT_OPENROUTER_MAX_TOKENS = 2048

const UNGROUNDED_FALLBACK_SYSTEM_SUFFIX =
  '\n\nADDITIONAL INFO:\nLive web search is unavailable for this request. Combine the mess recent expenses with your general knowledge to estimate typical local prices for this region.'

/**
 * Parses comma/newline/semicolon-separated values and deduplicates while preserving order.
 */
export function parseEnvList(...rawValues: Array<string | undefined>): string[] {
  const seen = new Set<string>()
  const result: string[] = []

  for (const raw of rawValues) {
    if (!raw) continue
    for (const part of raw.split(/[\n,;]+/)) {
      const trimmed = part.trim()
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed)
        result.push(trimmed)
      }
    }
  }

  return result
}

/**
 * Builds an AiRouteConfig from an environment getter without retaining secrets in logs.
 */
export function buildAiRouteConfigFromEnv(
  getEnv: (key: string) => string | undefined
): AiRouteConfig {
  const geminiKeys = parseEnvList(
    getEnv('GEMINI_API_KEY'),
    getEnv('GEMINI_FALLBACK_API_KEY'),
    getEnv('GEMINI_API_KEYS')
  )

  const configuredGeminiModels = parseEnvList(getEnv('GEMINI_MODEL'), getEnv('GEMINI_MODELS'))
  const geminiModels =
    configuredGeminiModels.length > 0
      ? parseEnvList(...configuredGeminiModels, ...DEFAULT_GEMINI_MODELS)
      : [...DEFAULT_GEMINI_MODELS]

  const openRouterKeys = parseEnvList(
    getEnv('OPENROUTER_API_KEY'),
    getEnv('OPENROUTER_FALLBACK_API_KEY'),
    getEnv('OPENROUTER_API_KEYS')
  )

  const configuredOrModels = parseEnvList(
    getEnv('OPENROUTER_MODEL'),
    getEnv('OPENROUTER_MODELS')
  )
  const allowPaidFallback = getEnv('OPENROUTER_ALLOW_PAID_FALLBACK') === 'true'
  const baseOrDefaults = allowPaidFallback
    ? [...DEFAULT_OPENROUTER_MODELS, 'openrouter/auto']
    : [...DEFAULT_OPENROUTER_MODELS]
  const openRouterModels =
    configuredOrModels.length > 0
      ? parseEnvList(...configuredOrModels, ...baseOrDefaults)
      : baseOrDefaults

  return {
    geminiKeys,
    geminiModels,
    openRouterKeys,
    openRouterModels,
    enableGeminiSearchGrounding: getEnv('GEMINI_ENABLE_SEARCH') === 'true',
    siteUrl: getEnv('ALLOWED_ORIGIN') || 'https://www.nexmess.shop',
    siteName: 'NexMessAI',
  }
}

interface HttpFailureKind {
  isModelUnsupported: boolean
  isKeyInvalid: boolean
  isQuotaOrBilling: boolean
  isRetryable: boolean
  reason: string
}

function classifyHttpFailure(status: number, bodyText: string): HttpFailureKind {
  const lower = bodyText.toLowerCase()
  const isModelUnsupported =
    status === 404 ||
    (status === 400 &&
      /(model.*(not found|not supported|deprecated|invalid|unknown)|unsupported model|is not found for api version|no endpoints found|not a valid model)/i.test(
        bodyText
      ))

  const isKeyInvalid =
    status === 401 ||
    /(api[_ ]?key[_ ]?invalid|invalid api key|incorrect api key|unauthorized|user not found)/i.test(
      lower
    )

  const isQuotaOrBilling =
    status === 402 ||
    status === 429 ||
    (status === 403 && !isKeyInvalid) ||
    /(resource_exhausted|quota|rate.?limit|billing|prepayment|credits|insufficient|exceeded)/i.test(
      lower
    )

  const isTransient = status === 408 || status >= 500
  const isRetryable = isModelUnsupported || isQuotaOrBilling || isKeyInvalid || isTransient

  let reason = `http_${status}`
  if (isModelUnsupported) reason = `model_unsupported_${status}`
  else if (isKeyInvalid) reason = `key_invalid_${status}`
  else if (isQuotaOrBilling) reason = `quota_or_billing_${status}`
  else if (isTransient) reason = `upstream_error_${status}`

  return { isModelUnsupported, isKeyInvalid, isQuotaOrBilling, isRetryable, reason }
}

function extractGeminiText(payload: unknown): string {
  const candidate = (
    payload as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
    }
  )?.candidates?.[0]
  const parts = candidate?.content?.parts
  if (!Array.isArray(parts)) return ''

  return parts
    .filter((part) => typeof part?.text === 'string' && !part.thought)
    .map((part) => part.text ?? '')
    .join('')
    .trim()
}

function extractOpenRouterText(payload: unknown): string {
  const content = (
    payload as {
      choices?: Array<{
        message?: {
          content?: string | Array<{ type?: string; text?: string }>
        }
      }>
    }
  )?.choices?.[0]?.message?.content

  let raw = ''
  if (typeof content === 'string') {
    raw = content
  } else if (Array.isArray(content)) {
    raw = content
      .filter((block) => typeof block?.text === 'string')
      .map((block) => block.text ?? '')
      .join('')
  }

  return raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
}

type ProviderCallOutcome =
  | { ok: true; text: string }
  | { ok: false; failure: HttpFailureKind; status?: number }

async function executeProviderRequest(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  extractText: (payload: unknown) => string,
  timeoutMs: number
): Promise<ProviderCallOutcome> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal })

    if (!response.ok) {
      const errText = await response.text().catch(() => '')
      return { ok: false, failure: classifyHttpFailure(response.status, errText), status: response.status }
    }

    const resultJson = await response.json().catch(() => null)
    const text = extractText(resultJson)
    if (!text) {
      return {
        ok: false,
        status: response.status,
        failure: {
          isModelUnsupported: false,
          isKeyInvalid: false,
          isQuotaOrBilling: false,
          isRetryable: true,
          reason: 'empty_response',
        },
      }
    }

    return { ok: true, text }
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError'
    return {
      ok: false,
      failure: {
        isModelUnsupported: false,
        isKeyInvalid: false,
        isQuotaOrBilling: false,
        isRetryable: true,
        reason: isAbort ? 'timeout' : 'network_error',
      },
    }
  } finally {
    clearTimeout(timer)
  }
}

export interface AiGenerationOptions {
  responseMimeType?: 'text/plain' | 'application/json'
  maxOutputTokens?: number
  temperature?: number
  allowUngroundedFallbackSuffix?: boolean
}

/**
 * Parses a JSON object/array from an AI response, stripping optional markdown code fences.
 */
export function extractJsonFromAiText<T = unknown>(raw: string): T | null {
  const cleaned = (raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  if (!cleaned) return null

  try {
    return JSON.parse(cleaned) as T
  } catch {
    const startObj = cleaned.indexOf('{')
    const endObj = cleaned.lastIndexOf('}')
    if (startObj >= 0 && endObj > startObj) {
      try {
        return JSON.parse(cleaned.slice(startObj, endObj + 1)) as T
      } catch {
        return null
      }
    }
    return null
  }
}

function buildGeminiGenerationConfig(
  model: string,
  options?: AiGenerationOptions
): Record<string, unknown> {
  const thinkingConfig = model.startsWith('gemini-2.')
    ? { thinkingBudget: 0 }
    : { thinkingLevel: 'MINIMAL' }

  const config: Record<string, unknown> = {
    maxOutputTokens: options?.maxOutputTokens ?? DEFAULT_GEMINI_MAX_OUTPUT_TOKENS,
    thinkingConfig,
  }

  if (options?.responseMimeType === 'application/json') {
    config.responseMimeType = 'application/json'
  }
  if (typeof options?.temperature === 'number') {
    config.temperature = options.temperature
  }

  return config
}

async function callGeminiOnce(
  fetchImpl: typeof fetch,
  apiKey: string,
  model: string,
  systemPrompt: string,
  turns: ChatMessageTurn[],
  grounded: boolean,
  hasExternalSearchContext: boolean,
  timeoutMs: number,
  options?: AiGenerationOptions
): Promise<ProviderCallOutcome> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`
  const appendFallbackSuffix = options?.allowUngroundedFallbackSuffix !== false
  const effectiveSystemPrompt =
    grounded || hasExternalSearchContext || !appendFallbackSuffix
      ? systemPrompt
      : systemPrompt + UNGROUNDED_FALLBACK_SYSTEM_SUFFIX

  const body: Record<string, unknown> = {
    contents: turns.map((turn) => {
      const parts: Array<Record<string, unknown>> = [{ text: turn.text }]
      if (Array.isArray(turn.inlineMedia)) {
        for (const media of turn.inlineMedia) {
          if (media?.mimeType && media?.data) {
            parts.push({
              inlineData: {
                mimeType: media.mimeType,
                data: media.data,
              },
            })
          }
        }
      }
      return {
        role: turn.role === 'assistant' ? 'model' : 'user',
        parts,
      }
    }),
    systemInstruction: {
      parts: [{ text: effectiveSystemPrompt }],
    },
    generationConfig: buildGeminiGenerationConfig(model, options),
  }

  if (grounded) {
    body.tools = [{ google_search: {} }]
  }

  return executeProviderRequest(
    fetchImpl,
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
    },
    extractGeminiText,
    timeoutMs
  )
}

async function callOpenRouterOnce(
  fetchImpl: typeof fetch,
  apiKey: string,
  model: string,
  systemPrompt: string,
  turns: ChatMessageTurn[],
  hasExternalSearchContext: boolean,
  siteUrl: string,
  siteName: string,
  timeoutMs: number,
  options?: AiGenerationOptions
): Promise<ProviderCallOutcome> {
  const appendFallbackSuffix = options?.allowUngroundedFallbackSuffix !== false
  const effectiveSystemPrompt =
    hasExternalSearchContext || !appendFallbackSuffix
      ? systemPrompt
      : systemPrompt + UNGROUNDED_FALLBACK_SYSTEM_SUFFIX

  const payload: Record<string, unknown> = {
    model,
    max_tokens: options?.maxOutputTokens ?? DEFAULT_OPENROUTER_MAX_TOKENS,
    messages: [
      { role: 'system', content: effectiveSystemPrompt },
      ...turns.map((turn) => ({ role: turn.role, content: turn.text })),
    ],
  }
  if (typeof options?.temperature === 'number') {
    payload.temperature = options.temperature
  }

  return executeProviderRequest(
    fetchImpl,
    'https://openrouter.ai/api/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': siteUrl,
        'X-Title': siteName,
      },
      body: JSON.stringify(payload),
    },
    extractOpenRouterText,
    timeoutMs
  )
}

/**
 * Generates an AI response with automatic multi-tier fallback:
 * 1. Optional Gemini with Google Search grounding (when GEMINI_ENABLE_SEARCH=true)
 * 2. Free-tier Gemini across configured keys & models (with Exa/Tavily context if present)
 * 3. OpenRouter free-tier automatic rerouting (when Gemini quota/limits fail)
 */
export async function generateWithFallback(params: {
  config: AiRouteConfig
  systemPrompt: string
  turns: ChatMessageTurn[]
  hasExternalSearchContext?: boolean
  fetchImpl?: typeof fetch
  options?: AiGenerationOptions
}): Promise<AiRouteResult> {
  const {
    config,
    systemPrompt,
    turns,
    hasExternalSearchContext = false,
    fetchImpl = fetch,
    options,
  } = params
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const hasInlineMedia = turns.some((t) => Array.isArray(t.inlineMedia) && t.inlineMedia.length > 0)
  const tryGeminiSearch =
    config.enableGeminiSearchGrounding === true &&
    options?.responseMimeType !== 'application/json' &&
    !hasInlineMedia
  const attempts: AiAttemptSummary[] = []

  // Tier 1 & 2: Try each Gemini key (optional grounded search first, then free-tier ungrounded)
  for (const geminiKey of config.geminiKeys) {
    const unsupportedModels = new Set<string>()
    let keyInvalid = false

    if (tryGeminiSearch) {
      for (const model of config.geminiModels) {
        const res = await callGeminiOnce(
          fetchImpl,
          geminiKey,
          model,
          systemPrompt,
          turns,
          true,
          hasExternalSearchContext,
          timeoutMs,
          options
        )

        if (res.ok) {
          attempts.push({ provider: 'gemini', model, grounded: true, ok: true, status: 200 })
          return {
            text: res.text,
            provider: 'gemini',
            model,
            grounded: true,
            rerouted: attempts.length > 1,
            attempts,
          }
        }

        attempts.push({
          provider: 'gemini',
          model,
          grounded: true,
          ok: false,
          status: res.status,
          reason: res.failure.reason,
        })

        if (res.failure.isKeyInvalid) {
          keyInvalid = true
          break
        }

        if (res.failure.isModelUnsupported) {
          unsupportedModels.add(model)
          continue
        }

        break
      }

      if (keyInvalid) {
        continue
      }
    }

    // Standard Gemini call on supported models
    for (const model of config.geminiModels) {
      if (unsupportedModels.has(model)) continue

      const res = await callGeminiOnce(
        fetchImpl,
        geminiKey,
        model,
        systemPrompt,
        turns,
        false,
        hasExternalSearchContext,
        timeoutMs,
        options
      )

      if (res.ok) {
        attempts.push({ provider: 'gemini', model, grounded: false, ok: true, status: 200 })
        return {
          text: res.text,
          provider: 'gemini',
          model,
          grounded: false,
          rerouted: attempts.length > 1,
          attempts,
        }
      }

      attempts.push({
        provider: 'gemini',
        model,
        grounded: false,
        ok: false,
        status: res.status,
        reason: res.failure.reason,
      })

      if (res.failure.isKeyInvalid) {
        break
      }

      if (res.failure.isModelUnsupported) {
        continue
      }

      // Key quota/credits exhausted or server failure -> move to next Gemini key or OpenRouter
      break
    }
  }

  // Tier 3: Automatic reroute to OpenRouter (skip if multimodal binary audio is required and no text transcript is available)
  if (!hasInlineMedia) {
    const siteUrl = config.siteUrl || 'https://www.nexmess.shop'
    const siteName = config.siteName || 'NexMessAI'

    for (const openRouterKey of config.openRouterKeys) {
      for (const model of config.openRouterModels) {
        const res = await callOpenRouterOnce(
          fetchImpl,
          openRouterKey,
          model,
          systemPrompt,
          turns,
          hasExternalSearchContext,
          siteUrl,
          siteName,
          timeoutMs,
          options
        )

        if (res.ok) {
          attempts.push({ provider: 'openrouter', model, grounded: false, ok: true, status: 200 })
          return {
            text: res.text,
            provider: 'openrouter',
            model,
            grounded: false,
            rerouted: true,
            attempts,
          }
        }

        attempts.push({
          provider: 'openrouter',
          model,
          grounded: false,
          ok: false,
          status: res.status,
          reason: res.failure.reason,
        })

        if (res.failure.isKeyInvalid) {
          break
        }

        // For 402, 429, 404, 5xx, timeout -> try next model
        if (!res.failure.isRetryable) {
          break
        }
      }
    }
  }

  throw new AiRoutingError('All configured AI providers failed or reached quota limits.', attempts)
}
