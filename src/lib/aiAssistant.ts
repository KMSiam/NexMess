import type { PdfAiSummary } from './reportSettlements'
import type { ChatMessage } from '../types/database'

export interface VoiceBazaarItem {
  name: string
  qty?: string
  price?: number
}

export interface ParsedVoiceBazaar {
  amount: number
  category: string
  description: string
  transcript: string
  items: VoiceBazaarItem[]
  confidence: 'high' | 'medium' | 'low'
}

export interface ToggleMealActionPayload {
  targetUserId: string
  targetUsername: string
  isOverride: boolean
  date: string
  lunch?: boolean
  dinner?: boolean
  guest_lunch?: number
  guest_dinner?: number
}

export interface AddExpenseActionPayload {
  amount: number
  category: string
  description: string
  date: string
}

export interface PostNoticeActionPayload {
  message: string
}

export interface AssignBazaarActionPayload {
  user_id: string
  username: string
  assigned_date: string
}

export type ProposedAiAction =
  | {
      id: string
      type: 'toggle_meal'
      status: 'ready' | 'blocked'
      blockReason?: string
      label: string
      summary: string
      payload: ToggleMealActionPayload
    }
  | {
      id: string
      type: 'add_expense'
      status: 'ready' | 'blocked'
      blockReason?: string
      label: string
      summary: string
      payload: AddExpenseActionPayload
    }
  | {
      id: string
      type: 'post_notice'
      status: 'ready' | 'blocked'
      blockReason?: string
      label: string
      summary: string
      payload: PostNoticeActionPayload
    }
  | {
      id: string
      type: 'assign_bazaar'
      status: 'ready' | 'blocked'
      blockReason?: string
      label: string
      summary: string
      payload: AssignBazaarActionPayload
    }

export interface MarketAssistantChatResponse {
  text: string
  savedMessageId?: string | null
  proposed_actions?: ProposedAiAction[]
  provider?: 'gemini' | 'openrouter'
  model?: string
  grounded?: boolean
}

export interface ParseVoiceBazaarResponse {
  parsed: ParsedVoiceBazaar
  provider?: string
  model?: string
}

export interface PdfSummaryResponse {
  summary: PdfAiSummary
  cached?: boolean
}

export interface RoommateMentionResponse {
  text: string
  savedMessage?: ChatMessage | null
}

export interface PublicDemoResponse {
  text: string
  provider?: string
  model?: string
  demo?: boolean
}

export async function callMarketAssistant<T>(
  body: Record<string, unknown>,
  accessToken?: string | null,
  signal?: AbortSignal
): Promise<T> {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

  if (!supabaseUrl || !anonKey) {
    throw new Error('Supabase configuration is missing.')
  }

  const token = accessToken || anonKey
  const response = await fetch(`${supabaseUrl}/functions/v1/market-assistant`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: anonKey,
    },
    body: JSON.stringify(body),
    signal,
  })

  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null
  if (!response.ok || !data) {
    throw new Error(data?.error || 'Failed to communicate with NexMessAI.')
  }

  return data
}
