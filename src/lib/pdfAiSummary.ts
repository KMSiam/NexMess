import { callMarketAssistant, type PdfSummaryResponse } from './aiAssistant'
import { sanitizePdfText } from './reportPdf'
import type { PdfAiSummary, ReportData } from './reportSettlements'

/**
 * Deterministic WinAnsi-safe fallback executive summary if AI is offline or times out.
 */
export function buildDeterministicPdfSummary(data: ReportData): PdfAiSummary {
  const totalOutflow = data.totalExpenses + data.totalFixed
  const netBalance = data.totalDeposits - totalOutflow
  const avgMealPerMember =
    data.financeMembersCount > 0 ? data.totalMeals / data.financeMembersCount : 0

  const topExpense = [...(data.dailyExpenses || [])].sort((a, b) => b.amount - a.amount)[0]
  const topExpenseNote = topExpense
    ? `Largest single expense was Tk ${Math.round(topExpense.amount)} (${sanitizePdfText(topExpense.description || topExpense.category || 'Bazaar').slice(0, 35)}).`
    : `${data.dailyExpenses?.length || 0} bazaar entries logged across the month.`

  const balanceWord = netBalance >= 0 ? 'surplus' : 'deficit'
  const settlementNote =
    data.settlements.length > 0
      ? `${data.settlements.length} clearing transfer(s) needed to balance member accounts.`
      : 'All member accounts are balanced with zero pending transfers.'

  return {
    headline: `${data.month} closed at Tk ${data.mealRate.toFixed(2)}/meal across ${data.totalMeals} total meals.`,
    bullets: [
      `Total outflow reached Tk ${Math.round(totalOutflow)} (Bazaar Tk ${Math.round(data.totalExpenses)} + Fixed Tk ${Math.round(data.totalFixed)}) with a Tk ${Math.round(Math.abs(netBalance))} treasury ${balanceWord}.`,
      `Average meal intake was ${avgMealPerMember.toFixed(1)} meals per member. ${topExpenseNote}`,
      settlementNote,
    ],
    recommendation:
      netBalance < 0
        ? 'Collect pending member dues early next month to eliminate the treasury deficit.'
        : 'Maintain steady deposit collection before the 10th to keep the mess surplus healthy.',
    source: 'deterministic',
  }
}

/**
 * Fetches an AI Executive Summary for the monthly report PDF,
 * falling back cleanly to deterministic highlights if offline or timed out.
 */
export async function fetchPdfExecutiveSummary(params: {
  messId: string
  reportId?: string
  reportData: ReportData
  accessToken?: string | null
}): Promise<PdfAiSummary> {
  const { messId, reportId, reportData, accessToken } = params
  if (!messId || !accessToken) {
    return buildDeterministicPdfSummary(reportData)
  }

  const categoryMap = new Map<string, number>()
  for (const exp of reportData.dailyExpenses || []) {
    const key = sanitizePdfText(exp.category || 'bazaar') || 'bazaar'
    categoryMap.set(key, (categoryMap.get(key) || 0) + (Number(exp.amount) || 0))
  }
  const topExpenseCategories = Array.from(categoryMap.entries())
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 4)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8500)

  try {
    const res = await callMarketAssistant<PdfSummaryResponse>(
      {
        mess_id: messId,
        action: 'generate_pdf_summary',
        month: reportData.month,
        ...(reportId ? { report_id: reportId } : {}),
        snapshot: {
          month: reportData.month,
          messName: reportData.messName,
          totalExpenses: reportData.totalExpenses,
          totalDeposits: reportData.totalDeposits,
          totalFixed: reportData.totalFixed,
          mealRate: reportData.mealRate,
          totalMeals: reportData.totalMeals,
          memberCount: reportData.financeMembersCount,
          settlementCount: reportData.settlements.length,
          topExpenseCategories,
        },
      },
      accessToken,
      controller.signal
    )

    if (res?.summary?.headline && Array.isArray(res.summary.bullets)) {
      return res.summary
    }
  } catch {
    // Graceful fallback so PDF downloads never fail due to AI latency/quota
  } finally {
    clearTimeout(timer)
  }

  return buildDeterministicPdfSummary(reportData)
}
