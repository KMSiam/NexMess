const ROOMMATE_AI_MENTION_REGEX = /(?:^|\s)@(?:ai|nexmess)\b/i

export interface RoommateContextMessage {
  username: string
  text: string
}

/**
 * Returns true when a roommate group chat message tags @ai or @nexmess.
 */
export function detectRoommateAiMention(text?: string): boolean {
  if (!text || typeof text !== 'string') return false
  return ROOMMATE_AI_MENTION_REGEX.test(text)
}

/**
 * Removes @ai / @nexmess mention tokens cleanly before search & prompt parsing.
 */
export function stripRoommateAiMention(text: string): string {
  return (text || '')
    .replace(/(?:^|\s)@(?:ai|nexmess)\b[:,]?\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function buildRoommateChatSystemAddon(params: {
  callerUsername: string
  recentMessages?: RoommateContextMessage[]
}): string {
  const recentBlock =
    params.recentMessages && params.recentMessages.length > 0
      ? params.recentMessages
          .slice(-8)
          .map((m) => `- ${m.username.slice(0, 32)}: ${m.text.slice(0, 220)}`)
          .join('\n')
      : 'No recent roommate messages provided.'

  return `
═══ ROOMMATE GROUP CHAT MODE (@ai MENTION) ═══
You are replying inside the shared Mess Group Chat where ALL roommates read your response.
- The member who tagged you is "${params.callerUsername}" (also marked [YOU] in the snapshot).
- Address "${params.callerUsername}" by name if answering a personal question (e.g., "Hi ${params.callerUsername}, ...").
- Keep replies EXTRA concise (2 to 5 lines or a tiny markdown table) so it fits naturally in group chat.
- Recent Group Chat context (read-only):
${recentBlock}`
}
