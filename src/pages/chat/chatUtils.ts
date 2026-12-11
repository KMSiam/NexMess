import type { ChatMessage, Profile } from '../../types/database'

export const CHAT_PAGE_SIZE = 15
export const CHAT_SCROLL_TOP_THRESHOLD = 120
export const CHAT_SCROLL_BOTTOM_THRESHOLD = 120

const ROOMMATE_AI_MENTION_REGEX = /(?:^|\s)@(?:ai|nexmess)\b/i

export function detectRoommateAiMention(text?: string | null): boolean {
  if (!text || typeof text !== 'string') return false
  return ROOMMATE_AI_MENTION_REGEX.test(text)
}

export function isAiChatMessage(msg: Pick<ChatMessage, 'sender_id' | 'message_type'>): boolean {
  return msg.sender_id === null && msg.message_type === 'system'
}

export interface ChatReaction {
  id: string
  message_id: string
  user_id: string
  emoji: string
  profiles?: Profile
}

export const EMPTY_REACTIONS: ChatReaction[] = []

export function getOldestPersistedMessage(messages: ChatMessage[]): ChatMessage | undefined {
  return messages.find((m) => !m.id.startsWith('temp-'))
}

export function prependUniqueMessages(
  existing: ChatMessage[],
  olderPage: ChatMessage[]
): ChatMessage[] {
  if (olderPage.length === 0) return existing
  const existingIds = new Set(existing.map((m) => m.id))
  const uniqueOlder = olderPage.filter((m) => !existingIds.has(m.id))
  return uniqueOlder.length > 0 ? [...uniqueOlder, ...existing] : existing
}

export function mergeRealtimeInsertMessage(
  existing: ChatMessage[],
  incoming: ChatMessage,
  currentUserId?: string
): ChatMessage[] {
  if (existing.some((m) => m.id === incoming.id)) {
    return existing
  }

  if (currentUserId && incoming.sender_id === currentUserId) {
    const tempIndex = existing.findIndex(
      (m) =>
        m.id.startsWith('temp-') &&
        m.sender_id === incoming.sender_id &&
        m.text === incoming.text &&
        m.message_type === incoming.message_type
    )
    if (tempIndex !== -1) {
      return existing.map((m, idx) => (idx === tempIndex ? incoming : m))
    }
  }

  return [...existing, incoming]
}

export function reconcileSentMessage(
  existing: ChatMessage[],
  tempId: string,
  saved: ChatMessage
): ChatMessage[] {
  if (existing.some((m) => m.id === saved.id)) {
    return existing.filter((m) => m.id !== tempId)
  }
  return existing.map((m) => (m.id === tempId ? saved : m))
}

export function mergePageReactions(
  existing: ChatReaction[],
  incoming: ChatReaction[],
  pageMessageIds: string[]
): ChatReaction[] {
  if (pageMessageIds.length === 0 && incoming.length === 0) return existing
  const pageIdSet = new Set(pageMessageIds)
  const retained = existing.filter((r) => !pageIdSet.has(r.message_id))
  const seenIds = new Set(retained.map((r) => r.id))
  const merged = [...retained]

  for (const reaction of incoming) {
    if (!seenIds.has(reaction.id)) {
      seenIds.add(reaction.id)
      merged.push(reaction)
    }
  }

  return merged
}

export function isNearChatBottom(metrics: {
  scrollHeight: number
  clientHeight: number
  scrollTop: number
}): boolean {
  return (
    metrics.scrollHeight - metrics.clientHeight - metrics.scrollTop <= CHAT_SCROLL_BOTTOM_THRESHOLD
  )
}

export function shouldLoadOlderMessages(params: {
  scrollTop: number
  hasMore: boolean
  loadingOlder: boolean
  initialLoading: boolean
  hasPersistedCursor: boolean
}): boolean {
  return (
    !params.initialLoading &&
    !params.loadingOlder &&
    params.hasMore &&
    params.hasPersistedCursor &&
    params.scrollTop <= CHAT_SCROLL_TOP_THRESHOLD
  )
}
