export interface PdfAiSummary {
  headline: string
  bullets: string[]
  recommendation: string
  source: 'ai' | 'deterministic'
}

export interface PdfSummarySnapshotInput {
  month: string
  messName: string
  totalExpenses: number
  totalDeposits: number
  totalFixed: number
  mealRate: number
  totalMeals: number
  memberCount: number
  settlementCount: number
  topExpenseCategories?: Array<{ category: string; amount: number }>
  previousMonth?: {
    month: string
    totalExpenses: number
    mealRate: number
    totalMeals: number
  } | null
}

/**
 * Strips non-WinAnsi characters (like emojis, Bengali script, or smart punctuation)
 * so jsPDF Helvetica renders 100% cleanly without garbled glyphs.
 */
export function sanitizeWinAnsiAscii(text: string | null | undefined, maxLen = 200): string {
  if (!text) return ''
  return text
    .replace(/৳/g, 'Tk ')
    .replace(/→/g, '->')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    // Remove anything outside printable ASCII (0x20-0x7E)
    .replace(/[^\x20-\x7E]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

export function buildPdfSummaryPrompt(input: PdfSummarySnapshotInput): string {
  const topCats = (input.topExpenseCategories || [])
    .slice(0, 4)
    .map((c) => `${c.category}: Tk ${Math.round(c.amount)}`)
    .join(', ')

  const prevCompare = input.previousMonth
    ? `Previous Month (${input.previousMonth.month}): Bazaar Tk ${Math.round(input.previousMonth.totalExpenses)}, Meal Rate Tk ${input.previousMonth.mealRate.toFixed(2)}, Meals ${input.previousMonth.totalMeals}.`
    : 'No previous archived month available for comparison.'

  const netTreasury = input.totalDeposits - (input.totalExpenses + input.totalFixed)

  return `Generate an executive financial summary for a monthly mess ledger PDF report.
Respond with ONLY valid JSON in this exact format:
{
  "headline": "One crisp 8-14 word summary sentence",
  "bullets": [
    "Key insight 1 with exact numbers",
    "Key insight 2 comparing meal rate / category spending",
    "Key insight 3 on treasury balance & settlement status"
  ],
  "recommendation": "One actionable cost/management tip for next month"
}

STRICT RULES:
1. Use ONLY plain English ASCII characters. Use "Tk" for currency (NEVER use ৳ or emojis or non-ASCII symbols).
2. Use ONLY the verified numbers below. Never invent figures.
3. Keep each bullet under 115 characters and recommendation under 140 characters.

VERIFIED DATA (${input.month} — ${sanitizeWinAnsiAscii(input.messName, 60)}):
- Active/Finance Members: ${input.memberCount}
- Total Meals Served: ${input.totalMeals}
- Meal Rate: Tk ${input.mealRate.toFixed(2)} per meal
- Bazaar Expenses: Tk ${Math.round(input.totalExpenses)}
- Fixed Costs: Tk ${Math.round(input.totalFixed)}
- Verified Deposits: Tk ${Math.round(input.totalDeposits)}
- Net Treasury Balance: Tk ${Math.round(netTreasury)} (${netTreasury >= 0 ? 'Surplus' : 'Deficit'})
- Pending Settlements: ${input.settlementCount} transfers
- Spending Categories: ${topCats || 'Bazaar'}
- ${prevCompare}`
}

export function normalizePdfAiSummary(raw: unknown): PdfAiSummary | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>

  const headline = sanitizeWinAnsiAscii(
    typeof obj.headline === 'string' ? obj.headline : '',
    110
  )
  const rawBullets = Array.isArray(obj.bullets) ? obj.bullets : []
  const bullets = rawBullets
    .map((b) => sanitizeWinAnsiAscii(typeof b === 'string' ? b : '', 130))
    .filter(Boolean)
    .slice(0, 3)

  const recommendation = sanitizeWinAnsiAscii(
    typeof obj.recommendation === 'string' ? obj.recommendation : '',
    155
  )

  if (!headline || bullets.length === 0) return null

  return {
    headline,
    bullets,
    recommendation:
      recommendation || 'Review high-cost bazaar days early next month to keep the meal rate steady.',
    source: 'ai',
  }
}
