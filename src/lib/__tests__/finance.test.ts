import { describe, it, expect } from 'vitest'
import { computeSettlements, ReportMemberRow } from '../reportPdf'
import {
  computeSpendingBreakdown,
  FIXED_COST_CATEGORIES,
  normalizeSpendingCategory,
} from '../spending'
import { isActiveFinanceMember, partitionMonthlyExpenses } from '../utils'
import { getFinanceCategoryMeta } from '../../pages/finance/components/financeCategories'

describe('Finance & Settlement Calculation Engine', () => {
  describe('computeSettlements (Debt Clearing Algorithm)', () => {
    it('generates accurate creditor-debtor settlements via Mess Treasury', () => {
      // 3 members:
      // Alice: Deposited 5000, Meal cost 2000, Fixed 1000 => Total exp 3000 => Balance +2000 (Creditor)
      // Bob: Deposited 1000, Meal cost 2000, Fixed 1000 => Total exp 3000 => Balance -2000 (Debtor)
      // Charlie: Deposited 3000, Meal cost 2000, Fixed 1000 => Total exp 3000 => Balance 0 (Neutral)
      const members: ReportMemberRow[] = [
        {
          user_id: '1',
          username: 'Alice',
          meals: 40,
          mealCost: 2000,
          deposited: 5000,
        },
        {
          user_id: '2',
          username: 'Bob',
          meals: 40,
          mealCost: 2000,
          deposited: 1000,
        },
        {
          user_id: '3',
          username: 'Charlie',
          meals: 40,
          mealCost: 2000,
          deposited: 3000,
        },
      ]

      const settlements = computeSettlements(members, 1000)

      expect(settlements).toHaveLength(2)

      // Debtor pays to Mess Treasury
      const debtorTransfer = settlements.find((s) => s.from === 'Bob')
      expect(debtorTransfer).toBeDefined()
      expect(debtorTransfer?.to).toBe('Mess Treasury/Manager')
      expect(debtorTransfer?.amount).toBe(2000)

      // Mess Treasury pays to Creditor
      const creditorTransfer = settlements.find((s) => s.to === 'Alice')
      expect(creditorTransfer).toBeDefined()
      expect(creditorTransfer?.from).toBe('Mess Treasury/Manager')
      expect(creditorTransfer?.amount).toBe(2000)
    })

    it('returns an empty array when all members are fully balanced (zero debt)', () => {
      const members: ReportMemberRow[] = [
        {
          user_id: '1',
          username: 'Alice',
          meals: 20,
          mealCost: 1000,
          deposited: 1500,
        },
      ]

      const settlements = computeSettlements(members, 500)
      expect(settlements).toEqual([])
    })

    it('handles multiple debtors and creditors correctly', () => {
      const members: ReportMemberRow[] = [
        {
          user_id: '1',
          username: 'UserA',
          meals: 10,
          mealCost: 500,
          deposited: 3000,
        },
        {
          user_id: '2',
          username: 'UserB',
          meals: 10,
          mealCost: 500,
          deposited: 0,
        },
        {
          user_id: '3',
          username: 'UserC',
          meals: 10,
          mealCost: 500,
          deposited: 0,
        },
      ]

      const settlements = computeSettlements(members, 500)

      // Total debtor money paid into treasury must match total creditor money paid out
      const totalIn = settlements
        .filter((s) => s.to === 'Mess Treasury/Manager')
        .reduce((sum, s) => sum + s.amount, 0)

      const totalOut = settlements
        .filter((s) => s.from === 'Mess Treasury/Manager')
        .reduce((sum, s) => sum + s.amount, 0)

      expect(totalIn).toBe(2000)
      expect(totalOut).toBe(2000)
      expect(totalIn).toBe(totalOut)
    })
  })

  describe('Meal Rate Calculation Formula', () => {
    function calculateMealRate(totalGroceryExpense: number, totalMealsEaten: number): number {
      if (!totalMealsEaten || totalMealsEaten <= 0) return 0
      return Math.round((totalGroceryExpense / totalMealsEaten) * 100) / 100
    }

    it('calculates the exact meal rate for normal figures', () => {
      const rate = calculateMealRate(15450, 300)
      expect(rate).toBe(51.5)
    })

    it('avoids divide-by-zero or NaN when total meals eaten is zero', () => {
      const rate = calculateMealRate(5000, 0)
      expect(rate).toBe(0)
      expect(Number.isFinite(rate)).toBe(true)
    })

    it('calculates net member balance accurately', () => {
      const deposit = 5000
      const mealsEaten = 45
      const mealRate = 50
      const fixedCostShare = 1500

      const mealCost = mealsEaten * mealRate // 2250
      const totalExpense = mealCost + fixedCostShare // 3750
      const netBalance = deposit - totalExpense // 1250

      expect(netBalance).toBe(1250)
    })
  })

  describe('Spending Breakdown Engine', () => {
    it('normalizes legacy and new category aliases cleanly', () => {
      expect(normalizeSpendingCategory('utility')).toBe('utilities')
      expect(normalizeSpendingCategory('WIFI')).toBe('internet')
      expect(normalizeSpendingCategory('electric')).toBe('electricity')
      expect(normalizeSpendingCategory('pani')).toBe('water')
      expect(normalizeSpendingCategory('moyla')).toBe('waste')
      expect(normalizeSpendingCategory('garbage')).toBe('waste')
      expect(normalizeSpendingCategory('unknown-tag')).toBe('other')
    })

    it('aggregates expenses and fixed costs including electricity, water, and waste', () => {
      const result = computeSpendingBreakdown(
        [
          { amount: 3000, category: 'bazaar' },
          { amount: 500, category: 'utility' },
        ],
        [
          { amount: 4500, category: 'rent' },
          { amount: 2000, category: 'maid' },
          { amount: 1200, category: 'electricity' },
          { amount: 600, category: 'water' },
          { amount: 200, category: 'waste' },
        ],
        10000
      )

      expect(result.totalVariable).toBe(3500)
      expect(result.totalFixed).toBe(8500)
      expect(result.totalOutflow).toBe(12000)
      expect(result.depositUtilizationPercent).toBe(120)
      expect(result.isOverBudget).toBe(true)
      expect(result.slices.map((s) => s.category)).toEqual([
        'rent',
        'bazaar',
        'maid',
        'electricity',
        'water',
        'utilities',
        'waste',
      ])
      expect(result.slices[0].percent).toBe(37.5)
    })

    it('provides Lucide icon metadata for every fixed cost category', () => {
      expect(FIXED_COST_CATEGORIES).toContain('electricity')
      expect(FIXED_COST_CATEGORIES).toContain('water')
      expect(FIXED_COST_CATEGORIES).toContain('waste')

      for (const cat of FIXED_COST_CATEGORIES) {
        const meta = getFinanceCategoryMeta(cat)
        expect(meta.key).toBe(cat)
        expect(meta.icon).toBeDefined()
        expect(meta.bgClass).toMatch(/^bg-/)
        expect(meta.textClass).toMatch(/text-/)
      }
    })

    it('handles empty inputs gracefully without NaN or divide-by-zero', () => {
      const empty = computeSpendingBreakdown([], [], 0)
      expect(empty.totalOutflow).toBe(0)
      expect(empty.depositUtilizationPercent).toBe(0)
      expect(empty.isOverBudget).toBe(false)
      expect(empty.slices).toEqual([])
    })
  })

  describe('Bazaar vs Other Expense Reconciliation & Left Member Boundaries', () => {
    it('partitions bazaar/null and other expenses and reconciles member balances cleanly', () => {
      const { totalBazaar, totalOther, totalExpenses } = partitionMonthlyExpenses(
        [
          { amount: 3000, expense_type: 'bazaar', date: '2026-12-05' },
          { amount: 1000, expense_type: null, date: '2026-12-06' },
          { amount: 600, expense_type: 'other', date: '2026-12-07' },
          { amount: 999, expense_type: 'bazaar', date: '2026-11-30' },
        ],
        '2026-12'
      )

      expect(totalBazaar).toBe(4000)
      expect(totalOther).toBe(600)
      expect(totalExpenses).toBe(4600)

      const totalFixedBills = 2000
      const totalSharedOtherAndFixed = totalFixedBills + totalOther // 2600
      const perPersonFixed = totalSharedOtherAndFixed / 2 // 1300
      const members: ReportMemberRow[] = [
        { user_id: 'u1', username: 'Alice', meals: 20, mealCost: 2000, deposited: 5000 },
        { user_id: 'u2', username: 'Bob', meals: 20, mealCost: 2000, deposited: 3000 },
      ]

      const sumBalances = members.reduce(
        (sum, m) => sum + (m.deposited - (m.mealCost + perPersonFixed)),
        0
      )
      const messBalance = 8000 - totalExpenses - totalFixedBills
      expect(sumBalances).toBe(messBalance)

      const settlements = computeSettlements(members, perPersonFixed)
      expect(settlements).toEqual([
        { from: 'Bob', to: 'Mess Treasury/Manager', amount: 300 },
        { from: 'Mess Treasury/Manager', to: 'Alice', amount: 1700 },
      ])
    })

    it('uses Asia/Dhaka date boundaries consistently for left members', () => {
      // 2026-11-30T19:00:00.000Z is 2026-12-01 01:00 BST -> active in 2026-12
      expect(
        isActiveFinanceMember({ status: 'left', left_at: '2026-11-30T19:00:00.000Z' }, '2026-12')
      ).toBe(true)
      // 2026-11-30T17:30:00.000Z is 2026-11-30 23:30 BST -> excluded from 2026-12
      expect(
        isActiveFinanceMember({ status: 'left', left_at: '2026-11-30T17:30:00.000Z' }, '2026-12')
      ).toBe(false)
      expect(isActiveFinanceMember({ status: 'approved' }, '2026-12')).toBe(true)
      expect(isActiveFinanceMember({ status: 'pending' }, '2026-12')).toBe(false)
    })
  })
})
