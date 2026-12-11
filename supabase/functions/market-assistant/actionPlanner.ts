import type { MessMemberInfo } from './messContext.ts'
import { normalizeExpenseCategory } from './voiceBazaar.ts'

export type AiActionType = 'toggle_meal' | 'add_expense' | 'post_notice' | 'assign_bazaar'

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

export interface RawAiProposedAction {
  type?: string
  target_username?: string | null
  date?: string | null
  lunch?: boolean | null
  dinner?: boolean | null
  guest_lunch?: number | null
  guest_dinner?: number | null
  amount?: number | null
  category?: string | null
  description?: string | null
  message?: string | null
  assigned_date?: string | null
  username?: string | null
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/

export function isValidIsoDate(dateStr?: string | null): dateStr is string {
  if (!dateStr || typeof dateStr !== 'string' || !DATE_REGEX.test(dateStr)) return false
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  )
}

const ACTION_INTENT_PATTERNS: RegExp[] = [
  // Meal toggles & guest meals (EN, Banglish, BN)
  /\b(turn\s*(on|off)|switch\s*(on|off)|toggle|cancel|skip|enable|disable|set|mark|update|change|add|remove)\b.{0,35}\b(lunch|dinner|meal|meals|mill|mil|guests?)\b/i,
  /\b(lunch|dinner|meal|meals|mill|mil|rater(?:\s+(?:meal|mil|khabar))?|dupurer(?:\s+(?:meal|mil|khabar))?)\b.{0,24}\b(on|off|cancel|skip|add|remove|set|update|change|bondho|bondo|chalu|rakh|rakho|daw|dao|din|koro|korun|korben|bad)\b/i,
  /\b(add|remove|set|include|lagbe)\b.{0,24}\bguests?\b/i,
  /\bguests?\b.{0,20}\b(add|remove|lagbe|hobe|rakh|rakho|daw|dao|din|koro|korun)\b/i,
  /(মিল|লাঞ্চ|ডিনার|দুপুরের খাবার|রাতের খাবার).{0,25}(বন্ধ|চালু|অফ|অন|বাতিল|যোগ|অ্যাড|বাদ|রাখো|করো|করুন|দাও|দিন)/i,
  /(মেহমান|গেস্ট).{0,20}(যোগ|অ্যাড|বাদ|রাখো|করো|করুন|দাও|থাকবে)/i,
  // Expenses logging
  /\b(log|add|record|enter|save|create)\b.{0,30}\b(expense|bazaar|bazar|cost|bill|spent|spend)\b/i,
  /\b(i|we)\s+(spent|bought|paid)\b.{0,35}\b(tk|taka|bdt|৳|\d+)\b/i,
  /(খরচ|বাজার).{0,25}(যোগ|অ্যাড|লিখ|এন্ট্রি|সেভ|করো|করুন|দাও|রাখো)/i,
  // Notice posting
  /\b(post|publish|add|pin|create|send)\b.{0,25}\b(notice|announcement)\b/i,
  /(নোটিশ|ঘোষণা).{0,25}(পোস্ট|দাও|দিন|করো|করুন|লিখ)/i,
  // Bazaar schedule assignment
  /\b(assign|schedule|set|give|swap|change)\b.{0,30}\b(bazaar|bazar)\s*(duty|schedule|turn)?\b/i,
  /(বাজার|বাজারের)\s*(ডিউটি|দায়িত্ব).{0,25}(দাও|দিন|পরিবর্তন|বদলাও|অ্যাসাইন|করো|করুন)/i,
]

/**
 * Fast deterministic gate so regular Q&A and price lookups stay on the fast text path,
 * while imperative action requests enter the structured Co-Pilot planner.
 */
export function detectActionIntent(message?: string): boolean {
  const trimmed = (message || '').trim()
  if (!trimmed) return false
  return ACTION_INTENT_PATTERNS.some((pattern) => pattern.test(trimmed))
}

export function buildActionPlannerInstructions(params: {
  targetDate: string
  tomorrowDate: string
  dhakaHour: number
  callerUsername: string
  callerRole: string
  approvedMembers: MessMemberInfo[]
}): string {
  const memberNames = params.approvedMembers.map((m) => m.username).join(', ') || 'None'
  return `
═══ NATURAL-LANGUAGE ACTION CO-PILOT ═══
The user may be asking you to perform an action in NexMess.
You MUST respond with a single valid JSON object (no markdown fences outside JSON):
{
  "replyText": "Short Markdown explanation or confirmation prompt for the user",
  "actions": [ ... ]
}

Current Asia/Dhaka time context:
- Today: ${params.targetDate} | Tomorrow: ${params.tomorrowDate} | Current Dhaka Hour (0-23): ${params.dhakaHour}
- Meal Cut-offs: Lunch 10:00 AM (hour >= 10 locked), Dinner 4:00 PM (hour >= 16 locked).
- Asking User: "${params.callerUsername}" (role: "${params.callerRole}")
- Approved Mess Members: ${memberNames}

Supported action objects (include up to 3 in "actions", or [] if purely answering a question):
1. toggle_meal:
   { "type": "toggle_meal", "target_username": "${params.callerUsername}", "date": "YYYY-MM-DD", "lunch": true|false|null, "dinner": true|false|null, "guest_lunch": 0..20|null, "guest_dinner": 0..20|null }
   - Only include fields the user explicitly wants to change; leave unchanged fields null/omitted.
2. add_expense:
   { "type": "add_expense", "amount": 500, "category": "bazaar|utilities|electricity|water|gas|internet|maid|waste|rent|other", "description": "Short item list", "date": "${params.targetDate}" }
3. post_notice (MANAGER ONLY):
   { "type": "post_notice", "message": "Clean announcement text" }
4. assign_bazaar (MANAGER ONLY):
   { "type": "assign_bazaar", "username": "Exact member name", "assigned_date": "YYYY-MM-DD" }

Rules:
- Banglish/Bengali meal terms: "dupur"/"dupurer"/দুপুর = Lunch, "rat"/"rater"/রাত = Dinner, "ajk"/আজ = Today (${params.targetDate}), "kal"/"kalke"/কাল = Tomorrow (${params.tomorrowDate}), "add"/"on"/"chalu"/"rakho" = true, "off"/"bondho"/"cancel"/"bad" = false.
- Never pretend an action is already saved in the database! Tell the user clearly to tap "Confirm & Apply" below (or explain why it is blocked if a cut-off passed or manager permission is required).
- Keep "replyText" concise and formatted with clean Markdown.`
}

function makeActionId(index: number, type: string): string {
  return `act-${index}-${type}-${Math.random().toString(36).slice(2, 7)}`
}

function clampGuestCount(val: unknown): number | undefined {
  if (val === null || val === undefined || val === '') return undefined
  const num = Number(val)
  if (!Number.isFinite(num)) return undefined
  return Math.max(0, Math.min(20, Math.round(num)))
}

function resolveExplicitOrDefaultDate(
  explicitDate: string | undefined | null,
  fallbackDate: string
): { valid: true; date: string } | { valid: false; invalidValue: string } {
  const clean = typeof explicitDate === 'string' ? explicitDate.trim() : ''
  if (!clean) return { valid: true, date: fallbackDate }
  if (isValidIsoDate(clean)) return { valid: true, date: clean }
  return { valid: false, invalidValue: clean }
}

function resolveMemberByName(
  approvedMembers: MessMemberInfo[],
  rawName?: string | null
): MessMemberInfo | undefined {
  const clean = (rawName || '').trim().toLowerCase()
  if (!clean) return undefined
  return (
    approvedMembers.find((m) => m.username.toLowerCase() === clean) ||
    approvedMembers.find((m) => m.username.toLowerCase().includes(clean))
  )
}

export function validateAndBuildProposedActions(params: {
  rawActions: unknown
  askingUserId: string
  callerUsername: string
  callerRole: string
  approvedMembers: MessMemberInfo[]
  targetDate: string
  authoritativeToday?: string
  dhakaHour: number
}): ProposedAiAction[] {
  if (!Array.isArray(params.rawActions)) return []
  const isManager = params.callerRole === 'manager'
  const todayStr =
    params.authoritativeToday && isValidIsoDate(params.authoritativeToday)
      ? params.authoritativeToday
      : params.targetDate
  const result: ProposedAiAction[] = []

  for (const [idx, item] of params.rawActions.slice(0, 3).entries()) {
    if (!item || typeof item !== 'object') continue
    const raw = item as RawAiProposedAction

    if (raw.type === 'toggle_meal') {
      const dateCheck = resolveExplicitOrDefaultDate(raw.date, params.targetDate)
      const targetDate = dateCheck.valid ? dateCheck.date : dateCheck.invalidValue

      const rawTargetName =
        typeof raw.target_username === 'string' ? raw.target_username.trim() : ''
      const requestedTarget = rawTargetName
        ? resolveMemberByName(params.approvedMembers, rawTargetName)
        : undefined

      const lunch = typeof raw.lunch === 'boolean' ? raw.lunch : undefined
      const dinner = typeof raw.dinner === 'boolean' ? raw.dinner : undefined
      const guest_lunch = clampGuestCount(raw.guest_lunch)
      const guest_dinner = clampGuestCount(raw.guest_dinner)

      if (
        lunch === undefined &&
        dinner === undefined &&
        guest_lunch === undefined &&
        guest_dinner === undefined
      ) {
        continue
      }

      if (rawTargetName && !requestedTarget) {
        result.push({
          id: makeActionId(idx, 'toggle_meal'),
          type: 'toggle_meal',
          status: 'blocked',
          blockReason: `Could not match "${rawTargetName}" to an approved mess member.`,
          label: 'Update Meal Plan',
          summary: `${rawTargetName} · ${targetDate}`,
          payload: {
            targetUserId: '',
            targetUsername: rawTargetName,
            isOverride: false,
            date: targetDate,
            ...(lunch !== undefined ? { lunch } : {}),
            ...(dinner !== undefined ? { dinner } : {}),
            ...(guest_lunch !== undefined ? { guest_lunch } : {}),
            ...(guest_dinner !== undefined ? { guest_dinner } : {}),
          },
        })
        continue
      }

      const targetMember =
        requestedTarget ||
        params.approvedMembers.find((m) => m.user_id === params.askingUserId) || {
          user_id: params.askingUserId,
          username: params.callerUsername,
          role: params.callerRole,
          status: 'approved',
        }

      const isOtherMember =
        Boolean(rawTargetName) && targetMember.user_id !== params.askingUserId

      let status: 'ready' | 'blocked' = 'ready'
      let blockReason: string | undefined
      let isOverride = false

      if (!dateCheck.valid) {
        status = 'blocked'
        blockReason = `Invalid calendar date (${dateCheck.invalidValue}).`
      } else if (isOtherMember && !isManager) {
        status = 'blocked'
        blockReason = 'Only Mess Managers can edit another member’s meals.'
      } else if (targetDate < todayStr) {
        if (isManager) {
          isOverride = true
        } else {
          status = 'blocked'
          blockReason = `Past date (${targetDate}) meals can only be modified by a manager.`
        }
      } else if (targetDate === todayStr) {
        const touchesLunch = lunch !== undefined || guest_lunch !== undefined
        const touchesDinner = dinner !== undefined || guest_dinner !== undefined
        const lunchBlocked = touchesLunch && params.dhakaHour >= 10
        const dinnerBlocked = touchesDinner && params.dhakaHour >= 16

        if (lunchBlocked || dinnerBlocked) {
          if (isManager) {
            isOverride = true
          } else {
            status = 'blocked'
            blockReason = lunchBlocked
              ? 'Today’s Lunch cut-off (10:00 AM Asia/Dhaka) has already passed.'
              : 'Today’s Dinner cut-off (4:00 PM Asia/Dhaka) has already passed.'
          }
        }
      }

      if (isOtherMember && isManager) {
        isOverride = true
      }

      const parts: string[] = []
      if (lunch !== undefined) parts.push(`Lunch: ${lunch ? 'ON' : 'OFF'}`)
      if (dinner !== undefined) parts.push(`Dinner: ${dinner ? 'ON' : 'OFF'}`)
      if (guest_lunch !== undefined) parts.push(`Guest Lunch: ${guest_lunch}`)
      if (guest_dinner !== undefined) parts.push(`Guest Dinner: ${guest_dinner}`)

      result.push({
        id: makeActionId(idx, 'toggle_meal'),
        type: 'toggle_meal',
        status,
        ...(blockReason ? { blockReason } : {}),
        label: isOverride ? 'Manager Meal Override' : 'Update Meal Plan',
        summary: `${targetMember.username} · ${targetDate} · ${parts.join(', ')}`,
        payload: {
          targetUserId: targetMember.user_id,
          targetUsername: targetMember.username,
          isOverride,
          date: targetDate,
          ...(lunch !== undefined ? { lunch } : {}),
          ...(dinner !== undefined ? { dinner } : {}),
          ...(guest_lunch !== undefined ? { guest_lunch } : {}),
          ...(guest_dinner !== undefined ? { guest_dinner } : {}),
        },
      })
      continue
    }

    if (raw.type === 'add_expense') {
      const amount = Number(raw.amount)
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) continue
      const roundedAmount = Math.round(amount * 100) / 100
      const category = normalizeExpenseCategory(raw.category)
      const description =
        typeof raw.description === 'string' && raw.description.trim()
          ? raw.description.trim().slice(0, 500)
          : `${category} expense`
      const dateCheck = resolveExplicitOrDefaultDate(raw.date, params.targetDate)
      const date = dateCheck.valid ? dateCheck.date : dateCheck.invalidValue

      result.push({
        id: makeActionId(idx, 'add_expense'),
        type: 'add_expense',
        status: dateCheck.valid ? 'ready' : 'blocked',
        ...(!dateCheck.valid
          ? { blockReason: `Invalid calendar date (${dateCheck.invalidValue}).` }
          : {}),
        label: 'Log Expense',
        summary: `৳${roundedAmount} · ${category} · ${description}`,
        payload: {
          amount: roundedAmount,
          category,
          description,
          date,
        },
      })
      continue
    }

    if (raw.type === 'post_notice') {
      const msg = typeof raw.message === 'string' ? raw.message.trim().slice(0, 500) : ''
      if (!msg) continue

      result.push({
        id: makeActionId(idx, 'post_notice'),
        type: 'post_notice',
        status: isManager ? 'ready' : 'blocked',
        ...(!isManager ? { blockReason: 'Only Mess Managers can post notices.' } : {}),
        label: 'Post Notice Board Alert',
        summary: msg,
        payload: { message: msg },
      })
      continue
    }

    if (raw.type === 'assign_bazaar') {
      const dateCheck = resolveExplicitOrDefaultDate(raw.assigned_date, params.targetDate)
      const assignedDate = dateCheck.valid ? dateCheck.date : dateCheck.invalidValue

      const member = resolveMemberByName(params.approvedMembers, raw.username)
      if (!member) {
        result.push({
          id: makeActionId(idx, 'assign_bazaar'),
          type: 'assign_bazaar',
          status: 'blocked',
          blockReason: `Could not match "${raw.username || 'member'}" to an approved mess member.`,
          label: 'Assign Bazaar Duty',
          summary: `${raw.username || 'Unknown'} · ${assignedDate}`,
          payload: {
            user_id: '',
            username: raw.username || 'Unknown',
            assigned_date: assignedDate,
          },
        })
        continue
      }

      let status: 'ready' | 'blocked' = 'ready'
      let blockReason: string | undefined
      if (!dateCheck.valid) {
        status = 'blocked'
        blockReason = `Invalid calendar date (${dateCheck.invalidValue}).`
      } else if (!isManager) {
        status = 'blocked'
        blockReason = 'Only Mess Managers can assign or modify bazaar duties.'
      } else if (assignedDate < todayStr) {
        status = 'blocked'
        blockReason = `Cannot assign bazaar duty to a past date (${assignedDate}).`
      }

      result.push({
        id: makeActionId(idx, 'assign_bazaar'),
        type: 'assign_bazaar',
        status,
        ...(blockReason ? { blockReason } : {}),
        label: 'Assign Bazaar Duty',
        summary: `${member.username} · ${assignedDate}`,
        payload: {
          user_id: member.user_id,
          username: member.username,
          assigned_date: assignedDate,
        },
      })
    }
  }

  return result
}
