import { describe, expect, it } from 'vitest'
import {
  compileMonthSnapshotText,
  detectRequestedMonths,
  formatArchivedReportSummary,
  formatReadableDate,
  formatWeeklyRoutineText,
  getMonthBounds,
} from '../../../supabase/functions/market-assistant/messContext.ts'

describe('messContext helpers', () => {
  it('formats readable UTC dates and exact month bounds including leap years', () => {
    expect(formatReadableDate('2026-11-30')).toBe('Monday, Nov 30, 2026')
    expect(getMonthBounds('2026-06')).toEqual({ monthStart: '2026-06-01', monthEnd: '2026-06-30' })
    expect(getMonthBounds('2024-02')).toEqual({ monthStart: '2024-02-01', monthEnd: '2024-02-29' })
    expect(getMonthBounds('2026-02')).toEqual({ monthStart: '2026-02-01', monthEnd: '2026-02-28' })
  })

  it('detects historical months across English, Banglish, Bengali, and YYYY-MM formats', () => {
    expect(detectRequestedMonths('june mase amr meal koyta hoysilo?', '2026-11-30')).toEqual([
      '2026-06',
    ])
    expect(detectRequestedMonths('Show last month report', '2026-11-30')).toEqual(['2026-10'])
    expect(detectRequestedMonths('গত মাসের হিসাব দাও', '2026-01-15')).toEqual(['2025-12'])
    expect(detectRequestedMonths('Compare 2026-07 and আগস্ট', '2026-11-30')).toEqual([
      '2026-07',
      '2026-08',
    ])

    // Resolves future-named month backward by 1 year
    expect(detectRequestedMonths('How was december?', '2026-02-15')).toEqual(['2025-12'])

    // Guards against false positive on auxiliary verb "may"
    expect(detectRequestedMonths('Prices may increase tomorrow', '2026-11-30')).toEqual([])
    expect(detectRequestedMonths('What happened in may month?', '2026-11-30')).toEqual(['2026-05'])
  })

  it('compiles accurate per-member balances and tags the asking user with [YOU]', () => {
    const text = compileMonthSnapshotText({
      month: '2026-11',
      members: [
        { user_id: 'u1', username: 'Siam', role: 'manager', status: 'approved' },
        { user_id: 'u2', username: 'Rahim', role: 'member', status: 'approved' },
      ],
      meals: [
        { user_id: 'u1', lunch: true, dinner: true, guest_lunch: 1, guest_dinner: 0 },
        { user_id: 'u2', lunch: true, dinner: false, guest_lunch: 0, guest_dinner: 0 },
      ],
      expenses: [
        { amount: 400, date: '2026-11-10', expense_type: 'bazaar' },
        { amount: 100, date: '2026-11-11', expense_type: 'other' },
      ],
      deposits: [
        { user_id: 'u1', amount: 1000, verified: true },
        { user_id: 'u2', amount: 200, verified: false },
      ],
      fixedCosts: [{ category: 'gas', label: 'Gas Bill', amount: 200, is_paid: true }],
      askingUserId: 'u1',
      includeFixedItems: true,
    })

    // Total meals = 4 (Siam: 3, Rahim: 1), BazaarSpend = 400 => MealRate = 100
    // Fixed = 200 / 2 = 100 each
    // Siam: MealCost = 300, FixedShare = 100, Deposited = 1000 => NetBalance = +600
    // Rahim: MealCost = 100, FixedShare = 100, Deposited = 0 (pending: 200) => NetBalance = -200
    expect(text).toContain('Month 2026-11: TotalMeals=4 | BazaarSpend=400 | OtherSpend=100 | MealRate=100 | FixedCosts=200 | VerifiedDeposits=1000 | PendingDeposits=200')
    expect(text).toContain('Fixed Cost Items: Gas Bill=200 (paid)')
    expect(text).toContain(
      '- Siam [YOU] (manager): Meals=3 (1L+1D+1G) | MealCost=300 | FixedShare=100 | Deposited=1000 | NetBalance=+600'
    )
    expect(text).toContain(
      '- Rahim (member): Meals=1 (1L+0D+0G) | MealCost=100 | FixedShare=100 | Deposited=0 (pending: 200) | NetBalance=-200'
    )
  })

  it('formats weekly routine and archived report lines cleanly', () => {
    const routineText = formatWeeklyRoutineText([
      { day_of_week: 0, lunch: 'Chicken Curry', dinner: 'Egg Dal' },
      { day_of_week: 1, lunch: 'Fish', dinner: null },
    ])
    expect(routineText).toContain('- Saturday: Lunch=Chicken Curry | Dinner=Egg Dal')
    expect(routineText).toContain('- Sunday: Lunch=Fish | Dinner=TBD')
    expect(routineText).toContain('- Friday: Not set')

    const archived = formatArchivedReportSummary(
      {
        month: '2026-06',
        summary: {
          totalMeals: 200,
          mealRate: 62.5,
          totalExpenses: 12500,
          totalFixed: 4000,
          totalDeposits: 16000,
          balances: [
            { user_id: 'u1', username: 'Siam', personal_meals: 42, individual_cost: 2625, total_deposits: 3500 },
          ],
        },
      },
      'u1'
    )
    expect(archived).toContain('- 2026-06: Meals=200 | MealRate=62.5')
    expect(archived).toContain('YourMeals=42, YourMealCost=2625, YourDeposits=3500')
  })
})
